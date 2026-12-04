import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import { CRM_ACTIVITY_TYPES, CRM_ERROR_CODES, CRM_MODELS, type CrmAuthorize, crm } from "../../src";
import { createCrmTestInstance, getTestKinds } from "../helpers/test-instance";

/**
 * Contact and company lifecycle stages are compare-and-set (audit F3), like
 * deal stages: a stage change applies only while the record is still in the
 * stage the transition was validated against.
 *
 * Deterministic interleaving: the policy runs after an update has loaded the
 * record and before it writes, so `race.during` executes a competing write
 * exactly in that window — the stale-read situation of two concurrent
 * requests. Neither SQLite (in-process, serialized) nor the memory adapter
 * runs requests truly in parallel; this exercises the conditional update
 * itself, not database-level isolation. No timers or sleeps are involved.
 */

const lifecycle = {
  models: {
    contact: {
      stages: ["lead", "trial", "customer", { id: "churned", final: true }],
      transitions: { lead: ["trial"], trial: ["customer", "churned"], customer: ["churned"] },
    },
    company: {
      stages: ["prospect", "client", { id: "lost", final: true }],
      transitions: { prospect: ["client", "lost"], client: ["lost"] },
    },
  },
} as const;

interface EntityCase {
  entity: "contact" | "company";
  model: string;
  idKey: "contactId" | "companyId";
  endpoints: { create: string; update: string; remove: string };
  createBody: Record<string, unknown>;
  /** A non-lifecycle field an update may change. */
  field: "jobTitle" | "industry";
  notFound: { code: string };
  updatedActivity: string;
  createdActivity: string;
  /** Stage the record starts the race in, and the two competing targets. */
  from: string;
  final: string;
  other: string;
  /** Stage before `from` (a legitimate path leads from it into `from`). */
  initial: string;
}

const CASES: EntityCase[] = [
  {
    entity: "contact",
    model: CRM_MODELS.contact,
    idKey: "contactId",
    endpoints: {
      create: "crmCreateContact",
      update: "crmUpdateContact",
      remove: "crmDeleteContact",
    },
    createBody: { firstName: "Raced" },
    field: "jobTitle",
    notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
    updatedActivity: CRM_ACTIVITY_TYPES.contactUpdated,
    createdActivity: CRM_ACTIVITY_TYPES.contactCreated,
    initial: "lead",
    from: "trial",
    final: "churned",
    other: "customer",
  },
  {
    entity: "company",
    model: CRM_MODELS.company,
    idKey: "companyId",
    endpoints: {
      create: "crmCreateCompany",
      update: "crmUpdateCompany",
      remove: "crmDeleteCompany",
    },
    createBody: { name: "Raced" },
    field: "industry",
    notFound: CRM_ERROR_CODES.COMPANY_NOT_FOUND,
    updatedActivity: CRM_ACTIVITY_TYPES.companyUpdated,
    createdActivity: CRM_ACTIVITY_TYPES.companyCreated,
    initial: "prospect",
    from: "prospect",
    final: "lost",
    other: "client",
  },
];

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status: unknown; body: { code: string; message: string } },
  );
  return { status: error.status, code: error.body.code, message: error.body.message };
}

type Row = { id: string; lifecycleStage?: string | null } & Record<string, unknown>;
type Call = (input: unknown) => Promise<unknown>;

describe.each(getTestKinds())("lifecycle compare-and-set on %s", (kind) => {
  describe.each(CASES)("$entity", (c) => {
    async function racing() {
      const race: { during?: (() => Promise<unknown>) | undefined; verdict?: boolean } = {};
      const authorize: CrmAuthorize = async ({ action }) => {
        if (action === `${c.entity}:update` && race.during) {
          const during = race.during;
          race.during = undefined; // the competing request is authorized normally
          await during();
        }
        return race.verdict ?? true;
      };
      const events = {
        [`${c.entity}.updated`]: vi.fn(),
        "lifecycle.stageChanged": vi.fn(),
      };
      const config = {
        contacts: true,
        companies: true,
        activities: true,
        lifecycle,
        authorize,
        events,
      } as const;

      let auth: { api: Record<string, Call> };
      let db: DBAdapter;
      let headers: Headers;
      let tables: Record<string, Record<string, unknown>[]> | undefined;
      if (kind !== "memory") {
        const instance = await createCrmTestInstance(kind, { plugins: [crm(config)] });
        auth = instance.auth as unknown as typeof auth;
        db = instance.db as unknown as DBAdapter;
        headers = (await instance.signInWithTestUser()).headers;
      } else {
        tables = { user: [], session: [], account: [], verification: [] };
        for (const table of Object.keys(crm(config).schema)) tables[table] = [];
        const memory = betterAuth({
          database: memoryAdapter(tables),
          emailAndPassword: { enabled: true },
          plugins: [crm(config)],
        });
        const response = await memory.api.signUpEmail({
          body: { email: "ops@example.com", password: "password1234", name: "Ops" },
          asResponse: true,
        });
        headers = new Headers({
          cookie: response.headers
            .getSetCookie()
            .map((cookie) => cookie.split(";")[0])
            .join("; "),
        });
        auth = memory as unknown as typeof auth;
        db = (await memory.$context).adapter as unknown as DBAdapter;
      }

      const call = (name: string, body: Record<string, unknown>) =>
        (auth.api[name] as Call)({ body, headers }) as Promise<Row>;
      const api = {
        create: (body: Record<string, unknown> = {}) =>
          call(c.endpoints.create, { ...c.createBody, ...body }),
        update: (id: string, body: Record<string, unknown>) =>
          call(c.endpoints.update, { [c.idKey]: id, ...body }),
        stage: (id: string, lifecycleStage: string) =>
          call(c.endpoints.update, { [c.idKey]: id, lifecycleStage }),
        remove: (id: string) => call(c.endpoints.remove, { [c.idKey]: id }),
      };
      const stored = (id: string) =>
        db.findOne<Row>({ model: c.model, where: [{ field: "id", value: id }] });
      const activityTypes = async (id: string) =>
        (
          await db.findMany<{ type: string }>({
            model: CRM_MODELS.activity,
            where: [{ field: c.idKey, value: id }],
          })
        )
          .map((a) => a.type)
          .sort();
      /** A record in `c.from`, reached through legitimate transitions. */
      const inFrom = async () => {
        const record = await api.create({ lifecycleStage: c.initial });
        if (c.from !== c.initial) await api.stage(record.id, c.from);
        events["lifecycle.stageChanged"]?.mockClear();
        events[`${c.entity}.updated`]?.mockClear();
        return record;
      };
      return { race, events, api, stored, activityTypes, inFrom, tables };
    }

    it("rejects the losing transition with 409 STAGE_CONFLICT; a final stage cannot be left", async () => {
      const { race, events, api, stored, activityTypes, inFrom } = await racing();
      const record = await inFrom();
      const before = await activityTypes(record.id);

      // Both requests validated `from → final` / `from → other`; `final` commits first.
      race.during = () => api.stage(record.id, c.final);
      await expect(rejection(api.stage(record.id, c.other))).resolves.toEqual({
        status: "CONFLICT",
        code: CRM_ERROR_CODES.STAGE_CONFLICT.code,
        message: CRM_ERROR_CODES.STAGE_CONFLICT.message,
      });

      await expect(stored(record.id)).resolves.toMatchObject({ lifecycleStage: c.final });
      // Only the winner recorded and emitted anything.
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledTimes(1);
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ from: c.from, to: c.final }),
        expect.objectContaining({ event: "lifecycle.stageChanged" }),
      );
      expect(events[`${c.entity}.updated`]).toHaveBeenCalledTimes(1);
      await expect(activityTypes(record.id)).resolves.toEqual(
        [...before, CRM_ACTIVITY_TYPES.lifecycleStageChanged].sort(),
      );

      // Retrying against the fresh state applies the normal rules: the stage is final.
      await expect(rejection(api.stage(record.id, c.other))).resolves.toMatchObject({
        status: "BAD_REQUEST",
        code: CRM_ERROR_CODES.INVALID_TRANSITION.code,
      });
      await expect(stored(record.id)).resolves.toMatchObject({ lifecycleStage: c.final });
    });

    it("does not overwrite a stage that changed, even when the move would be valid from it", async () => {
      const { race, api, stored, inFrom } = await racing();
      const record = await inFrom();
      // `from → other` commits first; `other → final` is allowed, but the
      // losing request was decided on the stale `from` stage.
      race.during = () => api.stage(record.id, c.other);
      await expect(rejection(api.stage(record.id, c.final))).resolves.toMatchObject({
        status: "CONFLICT",
        code: CRM_ERROR_CODES.STAGE_CONFLICT.code,
      });
      await expect(stored(record.id)).resolves.toMatchObject({ lifecycleStage: c.other });
      // Against the fresh state the same move is legitimate.
      await expect(api.stage(record.id, c.final)).resolves.toMatchObject({
        lifecycleStage: c.final,
      });
    });

    it("writes nothing of a combined update whose stage change conflicts", async () => {
      const { race, api, stored, inFrom } = await racing();
      const record = await inFrom();
      race.during = () => api.stage(record.id, c.final);
      await expect(
        rejection(api.update(record.id, { lifecycleStage: c.other, [c.field]: "Stale" })),
      ).resolves.toMatchObject({ status: "CONFLICT", code: CRM_ERROR_CODES.STAGE_CONFLICT.code });
      const row = await stored(record.id);
      expect(row).toMatchObject({ lifecycleStage: c.final });
      expect(row?.[c.field] ?? null).toBeNull();
    });

    it("answers 404 when the record was deleted before the write", async () => {
      const { race, events, api, stored, inFrom } = await racing();
      const record = await inFrom();
      race.during = () => api.remove(record.id);
      await expect(rejection(api.stage(record.id, c.other))).resolves.toMatchObject({
        status: "NOT_FOUND",
        code: c.notFound.code,
      });
      await expect(stored(record.id)).resolves.toBeNull();
      expect(events["lifecycle.stageChanged"]).not.toHaveBeenCalled();
    });

    it("checks authorization before the conflict: a denied caller only ever sees 404", async () => {
      const { race, api, stored, inFrom } = await racing();
      const record = await inFrom();
      race.during = async () => {
        await api.stage(record.id, c.final);
        race.verdict = false; // the racing caller is not allowed to update
      };
      await expect(rejection(api.stage(record.id, c.other))).resolves.toMatchObject({
        status: "NOT_FOUND",
        code: c.notFound.code,
      });
      await expect(stored(record.id)).resolves.toMatchObject({ lifecycleStage: c.final });
    });

    it("lets a stage change succeed over a concurrent non-lifecycle update", async () => {
      const { race, api, stored, inFrom } = await racing();
      const record = await inFrom();
      race.during = () => api.update(record.id, { [c.field]: "Concurrent" });
      await expect(api.stage(record.id, c.final)).resolves.toMatchObject({
        lifecycleStage: c.final,
        [c.field]: "Concurrent",
      });
      await expect(stored(record.id)).resolves.toMatchObject({
        lifecycleStage: c.final,
        [c.field]: "Concurrent",
      });
    });

    it("lets a non-lifecycle update succeed over a concurrent stage change without reverting it", async () => {
      const { race, api, stored, inFrom } = await racing();
      const record = await inFrom();
      race.during = () => api.stage(record.id, c.final);
      await expect(api.update(record.id, { [c.field]: "Later" })).resolves.toMatchObject({
        lifecycleStage: c.final,
        [c.field]: "Later",
      });
      await expect(stored(record.id)).resolves.toMatchObject({
        lifecycleStage: c.final,
        [c.field]: "Later",
      });
    });

    it("keeps legitimate transitions, no-ops and rule rejections unchanged", async () => {
      const { events, api, stored, activityTypes, inFrom } = await racing();
      const record = await inFrom();
      // Same stage: idempotent no-op, nothing written or emitted.
      await expect(api.stage(record.id, c.from)).resolves.toMatchObject({
        lifecycleStage: c.from,
      });
      expect(events["lifecycle.stageChanged"]).not.toHaveBeenCalled();
      // Unknown stages (input validation) and disallowed moves are rejections
      // (400), not conflicts.
      await expect(rejection(api.stage(record.id, "unknown"))).resolves.toMatchObject({
        code: "VALIDATION_ERROR",
      });
      const fresh = await api.create({ lifecycleStage: c.final });
      await expect(rejection(api.stage(fresh.id, c.from))).resolves.toMatchObject({
        status: "BAD_REQUEST",
        code: CRM_ERROR_CODES.INVALID_TRANSITION.code,
      });
      // A legitimate path to the final stage, combined with a field change.
      await api.stage(record.id, c.other);
      await expect(
        api.update(record.id, { lifecycleStage: c.final, [c.field]: "Done" }),
      ).resolves.toMatchObject({ lifecycleStage: c.final, [c.field]: "Done" });
      await expect(stored(record.id)).resolves.toMatchObject({
        lifecycleStage: c.final,
        [c.field]: "Done",
      });
      const types = await activityTypes(record.id);
      expect(types).toContain(c.updatedActivity);
      expect(types.filter((t) => t === CRM_ACTIVITY_TYPES.lifecycleStageChanged)).toHaveLength(
        c.from === c.initial ? 2 : 3,
      );
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledTimes(3); // + creation of `fresh`
    });

    it.runIf(kind === "memory")(
      "guards the initial placement of a record that predates the lifecycle",
      async () => {
        const { race, api, stored, tables } = await racing();
        // The column is required, so a stage-less row only exists in data
        // written before the lifecycle was configured; inserted directly.
        const id = `legacy-${c.entity}`;
        const now = new Date();
        tables?.[c.model]?.push({
          id,
          scopeId: "default",
          ...c.createBody,
          lifecycleStage: null,
          // As a database column reads for a row from before 0.1.4. (A missing
          // key does not match `version = null` on Better Auth 1.6's memory
          // adapter, which compares with `===`; memory data never predates
          // the column.)
          version: null,
          createdAt: now,
          updatedAt: now,
        });
        race.during = () => api.stage(id, c.final);
        await expect(rejection(api.stage(id, c.other))).resolves.toMatchObject({
          status: "CONFLICT",
          code: CRM_ERROR_CODES.STAGE_CONFLICT.code,
        });
        await expect(stored(id)).resolves.toMatchObject({ lifecycleStage: c.final });
      },
    );
  });
});
