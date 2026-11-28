import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ACTIVITY_TYPES,
  CRM_DEFAULT_SCOPE_ID,
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmActivity,
  type CrmOptions,
  type CrmScopeOptions,
  crm,
  type TrackActivityInput,
} from "../../src";
import { createCrmTestInstance, getTestKinds, type TestKind } from "../helpers/test-instance";

/**
 * Server-only activity tracking (`crmTrackActivity`, ADR 0028). Tracked
 * entries are timeline entries (`crmActivity`), written through the same path
 * as the CRM's own entries. Every suite runs on SQLite (foreign keys,
 * transactions) and on the memory adapter (neither), and reads the stored
 * rows back from the database rather than trusting the endpoint's result.
 */

const PASSWORD = "password1234";
const TENANT_HEADER = "x-tenant-id";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;

const baseOptions = {
  companies: true,
  deals: true,
  activities: true,
  lifecycle,
} as const;

/** Type carrier only: the `auth` of a fully enabled configuration. */
function typedAuth() {
  return betterAuth({ plugins: [crm(baseOptions)] });
}
type Auth = ReturnType<typeof typedAuth>;

async function makeWorld(kind: TestKind, options: CrmOptions) {
  const plugin = crm(options as typeof baseOptions);
  if (kind !== "memory") {
    const instance = await createCrmTestInstance(kind, { plugins: [plugin] });
    const auth = instance.auth as unknown as Auth;
    return {
      auth,
      db: instance.db as unknown as DBAdapter,
      deleteUser: async (id: string) => (await auth.$context).internalAdapter.deleteUser(id),
      signUp: async (email: string) => {
        await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: email } });
        const { headers, res } = await instance.signInWithUser(email, PASSWORD);
        return { id: res.user.id, headers };
      },
    };
  }
  const tables: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  for (const table of Object.keys(plugin.schema)) tables[table] = [];
  const auth = betterAuth({
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    plugins: [plugin],
  }) as unknown as Auth;
  const ctx = await auth.$context;
  return {
    auth,
    db: ctx.adapter as unknown as DBAdapter,
    deleteUser: (id: string) => ctx.internalAdapter.deleteUser(id),
    signUp: async (email: string) => {
      const response = await auth.api.signUpEmail({
        body: { email, password: PASSWORD, name: email },
        asResponse: true,
      });
      const { user } = (await response.json()) as { user: { id: string } };
      const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      return { id: user.id, headers: new Headers({ cookie }) };
    },
  };
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status: unknown; body?: { code?: string } },
  );
  // Better Auth reports schema validation failures with a numeric status.
  const status = typeof error.status === "number" ? "BAD_REQUEST" : error.status;
  return { status, code: error.body?.code };
}

const invalidReference = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_REFERENCE.code };
const invalidScope = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_SCOPE.code };
const validationError = { status: "BAD_REQUEST", code: "VALIDATION_ERROR" };

/** Untyped call, for inputs the static types reject on purpose. */
type LooseTrack = (input: { body: Record<string, unknown> }) => Promise<CrmActivity>;

describe.each(getTestKinds())("crmTrackActivity on %s", (kind) => {
  /** Single-scope CRM with every subject module and an `activity.tracked` spy. */
  async function setup(options: Partial<CrmOptions> = {}) {
    const tracked = vi.fn();
    const world = await makeWorld(kind, {
      ...baseOptions,
      authorize: () => true,
      events: { "activity.tracked": tracked },
      ...options,
    } as CrmOptions);
    const user = await world.signUp("operator@example.com");
    const api = world.auth.api;
    const headers = user.headers;
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers });
    const deal = await api.crmCreateDeal({ body: { name: "Big deal" }, headers });
    const timeline = (where: { field: string; value: string }[] = []) =>
      world.db.findMany<CrmActivity>({ model: CRM_MODELS.activity, where });
    const trackedRows = async () =>
      (await timeline()).filter((row) => !row.type.startsWith("crm."));
    const track = api.crmTrackActivity as unknown as LooseTrack;
    return {
      ...world,
      api,
      headers,
      user,
      contact,
      company,
      deal,
      tracked,
      timeline,
      trackedRows,
      track,
    };
  }

  describe("tracking", () => {
    it("persists a timeline entry for a contact and returns the stored row", async () => {
      const { api, contact, timeline, tracked } = await setup();
      const before = Date.now();
      const entry = await api.crmTrackActivity({
        body: {
          contactId: contact.id,
          type: "feature_used",
          properties: { feature: "analytics", seats: 3, beta: true, tags: ["a", "b"], meta: null },
        },
      });

      expect(entry).toMatchObject({
        scopeId: CRM_DEFAULT_SCOPE_ID,
        contactId: contact.id,
        type: "feature_used",
        properties: { feature: "analytics", seats: 3, beta: true, tags: ["a", "b"], meta: null },
        actorUserId: null,
      });
      expect(entry.id).toEqual(expect.any(String));
      expect(new Date(entry.occurredAt).getTime()).toBeGreaterThanOrEqual(before - 1000);

      const rows = await timeline([{ field: "id", value: entry.id }]);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row).toMatchObject({
        scopeId: CRM_DEFAULT_SCOPE_ID,
        contactId: contact.id,
        type: "feature_used",
        actorUserId: null,
      });
      expect(row?.companyId ?? null).toBeNull();
      expect(row?.dealId ?? null).toBeNull();
      // JSON column round-trip: the stored properties equal the input.
      const stored =
        typeof row?.properties === "string" ? JSON.parse(row.properties) : row?.properties;
      expect(stored).toEqual({
        feature: "analytics",
        seats: 3,
        beta: true,
        tags: ["a", "b"],
        meta: null,
      });
      expect(tracked).toHaveBeenCalledTimes(1);
    });

    it("tracks company and deal activity on the subject's own column", async () => {
      const { api, company, deal, timeline } = await setup();
      const forCompany = await api.crmTrackActivity({
        body: { companyId: company.id, type: "billing.invoice_paid", properties: { amount: 99 } },
      });
      const forDeal = await api.crmTrackActivity({
        body: { dealId: deal.id, type: "proposal:sent" },
      });

      const companyRows = await timeline([{ field: "companyId", value: company.id }]);
      expect(companyRows.map((row) => row.type)).toContain("billing.invoice_paid");
      const companyRow = companyRows.find((row) => row.id === forCompany.id);
      expect(companyRow).toMatchObject({ companyId: company.id, scopeId: CRM_DEFAULT_SCOPE_ID });
      expect(companyRow?.contactId ?? null).toBeNull();
      expect(companyRow?.dealId ?? null).toBeNull();

      const dealRow = (await timeline([{ field: "id", value: forDeal.id }]))[0];
      expect(dealRow).toMatchObject({ dealId: deal.id, type: "proposal:sent" });
      expect(dealRow?.contactId ?? null).toBeNull();
      expect(dealRow?.companyId ?? null).toBeNull();
      // Without properties, an empty object is stored (never null).
      expect(forDeal.properties).toEqual({});
    });

    it("stores tracked entries next to the CRM's own entries of the same subject", async () => {
      const { api, contact, timeline } = await setup();
      await api.crmTrackActivity({ body: { contactId: contact.id, type: "signed_in" } });
      const rows = await timeline([{ field: "contactId", value: contact.id }]);
      expect(rows.map((row) => row.type).sort()).toEqual(
        [CRM_ACTIVITY_TYPES.contactCreated, "signed_in"].sort(),
      );
      // Same shape for both: one subject, scope, type, properties, occurredAt, createdAt.
      for (const row of rows) {
        expect(row).toMatchObject({ scopeId: CRM_DEFAULT_SCOPE_ID, contactId: contact.id });
        expect(row.occurredAt).toBeInstanceOf(Date);
        expect(row.createdAt).toBeInstanceOf(Date);
      }
    });

    it("accepts occurredAt as a Date or an ISO 8601 string", async () => {
      const { api, contact, timeline } = await setup();
      const asDate = await api.crmTrackActivity({
        body: {
          contactId: contact.id,
          type: "imported",
          occurredAt: new Date("2024-01-02T03:04:05Z"),
        },
      });
      const asString = await api.crmTrackActivity({
        body: { contactId: contact.id, type: "imported", occurredAt: "2024-05-06T07:08:09+02:00" },
      });
      const [dateRow] = await timeline([{ field: "id", value: asDate.id }]);
      const [stringRow] = await timeline([{ field: "id", value: asString.id }]);
      expect(dateRow?.occurredAt.toISOString()).toBe("2024-01-02T03:04:05.000Z");
      expect(stringRow?.occurredAt.toISOString()).toBe("2024-05-06T05:08:09.000Z");
    });

    it("creates one entry and one event per call (no deduplication)", async () => {
      const { api, contact, trackedRows, tracked } = await setup();
      const body = { contactId: contact.id, type: "page_viewed", properties: { page: "/pricing" } };
      const first = await api.crmTrackActivity({ body });
      const second = await api.crmTrackActivity({ body });
      expect(first.id).not.toBe(second.id);
      expect((await trackedRows()).map((row) => row.id).sort()).toEqual(
        [first.id, second.id].sort(),
      );
      expect(tracked).toHaveBeenCalledTimes(2);
    });

    it("does not consult the authorize policy and needs no session", async () => {
      const authorize = vi.fn(() => true);
      const { api, contact, trackedRows } = await setup({ authorize });
      authorize.mockClear();
      await api.crmTrackActivity({ body: { contactId: contact.id, type: "webhook_received" } });
      expect(authorize).not.toHaveBeenCalled();
      expect(await trackedRows()).toHaveLength(1);
    });

    it("is removed with its subject, like every timeline entry", async () => {
      const { api, headers, contact, deal, trackedRows } = await setup();
      await api.crmTrackActivity({ body: { contactId: contact.id, type: "a" } });
      const kept = await api.crmTrackActivity({ body: { dealId: deal.id, type: "b" } });
      await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
      expect((await trackedRows()).map((row) => row.id)).toEqual([kept.id]);
    });
  });

  describe("actor", () => {
    it("stores an existing user as the actor", async () => {
      const { api, user, contact, timeline } = await setup();
      const entry = await api.crmTrackActivity({
        body: { contactId: contact.id, type: "exported", actorUserId: user.id },
      });
      expect(entry.actorUserId).toBe(user.id);
      expect((await timeline([{ field: "id", value: entry.id }]))[0]?.actorUserId).toBe(user.id);
    });

    it("rejects an unknown actor and writes nothing", async () => {
      const { api, contact, trackedRows, tracked } = await setup();
      await expect(
        rejection(
          api.crmTrackActivity({
            body: { contactId: contact.id, type: "exported", actorUserId: "no-such-user" },
          }),
        ),
      ).resolves.toEqual(invalidReference);
      expect(await trackedRows()).toEqual([]);
      expect(tracked).not.toHaveBeenCalled();
    });

    it("keeps the entry and clears the actor when the user is deleted", async () => {
      const { api, contact, timeline, deleteUser, signUp } = await setup();
      const other = await signUp("actor@example.com");
      const entry = await api.crmTrackActivity({
        body: { contactId: contact.id, type: "exported", actorUserId: other.id },
      });
      await deleteUser(other.id);
      const [row] = await timeline([{ field: "id", value: entry.id }]);
      expect(row?.actorUserId ?? null).toBeNull();
    });
  });

  describe("references", () => {
    it("rejects missing subjects with INVALID_REFERENCE and writes nothing", async () => {
      const { api, trackedRows, tracked } = await setup();
      for (const body of [
        { contactId: "missing", type: "x" },
        { companyId: "missing", type: "x" },
        { dealId: "missing", type: "x" },
      ] as TrackActivityInput[]) {
        await expect(
          rejection(api.crmTrackActivity({ body })),
          JSON.stringify(body),
        ).resolves.toEqual(invalidReference);
      }
      expect(await trackedRows()).toEqual([]);
      expect(tracked).not.toHaveBeenCalled();
    });

    it("rejects an id of another subject type", async () => {
      const { api, contact, company } = await setup();
      await expect(
        rejection(api.crmTrackActivity({ body: { companyId: contact.id, type: "x" } })),
      ).resolves.toEqual(invalidReference);
      await expect(
        rejection(api.crmTrackActivity({ body: { dealId: company.id, type: "x" } })),
      ).resolves.toEqual(invalidReference);
    });

    it("rejects a subject whose module is disabled", async () => {
      // Companies and deals disabled: their ids can never be a subject.
      const tracked = vi.fn();
      const world = await makeWorld(kind, {
        activities: true,
        authorize: () => true,
        events: { "activity.tracked": tracked },
      });
      const track = world.auth.api.crmTrackActivity as unknown as LooseTrack;
      for (const body of [
        { companyId: "c1", type: "x" },
        { dealId: "d1", type: "x" },
      ]) {
        await expect(rejection(track({ body }))).resolves.toEqual(invalidReference);
      }
      expect(tracked).not.toHaveBeenCalled();
    });
  });

  describe("validation", () => {
    it("rejects invalid input with VALIDATION_ERROR and writes nothing", async () => {
      const { contact, company, track, trackedRows, tracked } = await setup();
      class Point {
        x = 1;
      }
      const deep: Record<string, unknown> = {};
      let cursor = deep;
      for (let i = 0; i < 12; i++) {
        const next: Record<string, unknown> = {};
        cursor.next = next;
        cursor = next;
      }
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      const subject = { contactId: contact.id };
      const bodies: Record<string, unknown>[] = [
        // type
        { ...subject },
        { ...subject, type: "" },
        { ...subject, type: "crm.contact.created" },
        { ...subject, type: "crm.custom" },
        { ...subject, type: "has space" },
        { ...subject, type: "_leading" },
        { ...subject, type: "x".repeat(101) },
        // subjects
        { type: "x" },
        { type: "x", contactId: contact.id, companyId: company.id },
        { type: "x", contactId: "" },
        // properties
        { ...subject, type: "x", properties: [] },
        { ...subject, type: "x", properties: "text" },
        { ...subject, type: "x", properties: null },
        { ...subject, type: "x", properties: new Point() },
        { ...subject, type: "x", properties: { at: new Date() } },
        { ...subject, type: "x", properties: { missing: undefined } },
        { ...subject, type: "x", properties: { n: Number.NaN } },
        { ...subject, type: "x", properties: { n: Number.POSITIVE_INFINITY } },
        { ...subject, type: "x", properties: { big: 1n } },
        { ...subject, type: "x", properties: { fn: () => 1 } },
        { ...subject, type: "x", properties: { nested: [new Point()] } },
        { ...subject, type: "x", properties: deep },
        { ...subject, type: "x", properties: cyclic },
        { ...subject, type: "x", properties: { blob: "x".repeat(16 * 1024) } },
        // dates and ids
        { ...subject, type: "x", occurredAt: "yesterday" },
        { ...subject, type: "x", occurredAt: 1_700_000_000_000 },
        { ...subject, type: "x", actorUserId: "" },
      ];
      for (const body of bodies) {
        await expect(rejection(track({ body })), String(Object.keys(body))).resolves.toEqual(
          validationError,
        );
      }
      expect(await trackedRows()).toEqual([]);
      expect(tracked).not.toHaveBeenCalled();
    });

    it("accepts properties at the size and depth limits", async () => {
      const { api, contact } = await setup();
      // {"blob":"…"} is 11 bytes of JSON around the string.
      const blob = "x".repeat(16 * 1024 - 11);
      await expect(
        api.crmTrackActivity({ body: { contactId: contact.id, type: "x", properties: { blob } } }),
      ).resolves.toMatchObject({ properties: { blob } });
      const deep: Record<string, unknown> = {};
      let cursor = deep;
      for (let i = 0; i < 9; i++) {
        const next: Record<string, unknown> = {};
        cursor.next = next;
        cursor = next;
      }
      await expect(
        api.crmTrackActivity({ body: { contactId: contact.id, type: "x", properties: deep } }),
      ).resolves.toMatchObject({ type: "x" });
      // Multi-byte characters count in UTF-8 bytes, not string length.
      await expect(
        rejection(
          api.crmTrackActivity({
            body: { contactId: contact.id, type: "x", properties: { blob: "é".repeat(8 * 1024) } },
          }),
        ),
      ).resolves.toEqual(validationError);
    });

    it("rejects __proto__ keys instead of dropping them (JSON bodies)", async () => {
      const { contact, track, trackedRows } = await setup();
      for (const properties of [
        JSON.parse('{"__proto__": {"admin": true}, "plan": "pro"}'),
        JSON.parse('{"nested": {"__proto__": {"admin": true}}}'),
      ]) {
        await expect(
          rejection(track({ body: { contactId: contact.id, type: "x", properties } })),
        ).resolves.toEqual(validationError);
      }
      expect(await trackedRows()).toEqual([]);
    });

    it("stores a copy: later changes to the caller's object do not reach the entry", async () => {
      const { api, contact, timeline } = await setup();
      const properties = { plan: "pro", seats: [1] };
      const entry = await api.crmTrackActivity({
        body: { contactId: contact.id, type: "x", properties },
      });
      properties.plan = "free";
      properties.seats.push(2);
      expect(entry.properties).toEqual({ plan: "pro", seats: [1] });
      const [row] = await timeline([{ field: "id", value: entry.id }]);
      const stored =
        typeof row?.properties === "string" ? JSON.parse(row.properties) : row?.properties;
      expect(stored).toEqual({ plan: "pro", seats: [1] });
    });

    it("ignores unknown keys instead of storing them", async () => {
      const { contact, track, timeline } = await setup();
      const entry = await track({
        body: { contactId: contact.id, type: "x", id: "chosen", createdAt: new Date(0) },
      });
      expect(entry.id).not.toBe("chosen");
      const [row] = await timeline([{ field: "id", value: entry.id }]);
      expect(row?.createdAt.getTime()).toBeGreaterThan(0);
    });
  });

  describe("scope", () => {
    it("single-scope mode accepts only the default scope", async () => {
      const { api, contact } = await setup();
      await expect(
        api.crmTrackActivity({
          body: { scopeId: CRM_DEFAULT_SCOPE_ID, contactId: contact.id, type: "x" },
        }),
      ).resolves.toMatchObject({ scopeId: CRM_DEFAULT_SCOPE_ID });
      await expect(
        rejection(
          api.crmTrackActivity({ body: { scopeId: "other", contactId: contact.id, type: "x" } }),
        ),
      ).resolves.toEqual(invalidScope);
    });

    it("with a scope resolver, requires scopeId and confines the subject to it", async () => {
      const scope: CrmScopeOptions = {
        resolve: ({ headers }) => headers?.get(TENANT_HEADER) ?? null,
      };
      const tracked = vi.fn();
      const world = await makeWorld(kind, {
        ...baseOptions,
        scope,
        authorize: () => true,
        events: { "activity.tracked": tracked },
      });
      const user = await world.signUp("tenant@example.com");
      const as = (tenant: string) => {
        const headers = new Headers(user.headers);
        headers.set(TENANT_HEADER, tenant);
        return headers;
      };
      const api = world.auth.api;
      const contactA = await api.crmCreateContact({ body: { firstName: "A" }, headers: as("a") });
      const dealB = await api.crmCreateDeal({ body: { name: "B" }, headers: as("b") });

      await expect(
        rejection(api.crmTrackActivity({ body: { contactId: contactA.id, type: "x" } })),
      ).resolves.toEqual(invalidScope);
      await expect(
        rejection(
          api.crmTrackActivity({ body: { scopeId: "b", contactId: contactA.id, type: "x" } }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(
        rejection(api.crmTrackActivity({ body: { scopeId: "a", dealId: dealB.id, type: "x" } })),
      ).resolves.toEqual(invalidReference);
      // Headers are not a scope source for server-only calls.
      await expect(
        rejection(
          api.crmTrackActivity({ body: { contactId: contactA.id, type: "x" }, headers: as("a") }),
        ),
      ).resolves.toEqual(invalidScope);

      const entry = await api.crmTrackActivity({
        body: { scopeId: "a", contactId: contactA.id, type: "x" },
      });
      expect(entry).toMatchObject({ scopeId: "a", contactId: contactA.id });
      const rows = await world.db.findMany<CrmActivity>({
        model: CRM_MODELS.activity,
        where: [{ field: "scopeId", value: "a" }],
      });
      expect(rows.map((row) => row.id)).toContain(entry.id);
      expect(tracked).toHaveBeenCalledTimes(1);
    });
  });

  describe("events", () => {
    it("emits activity.tracked once, after the entry is stored", async () => {
      let storedAtEmit: CrmActivity[] | undefined;
      const world = { db: undefined as DBAdapter | undefined };
      const tracked = vi.fn(async ({ activity }: { activity: CrmActivity }) => {
        storedAtEmit = await world.db?.findMany<CrmActivity>({
          model: CRM_MODELS.activity,
          where: [{ field: "id", value: activity.id }],
        });
      });
      const { api, db, contact } = await setup({ events: { "activity.tracked": tracked } });
      world.db = db;
      const entry = await api.crmTrackActivity({
        body: { contactId: contact.id, type: "x", properties: { a: 1 } },
      });
      expect(tracked).toHaveBeenCalledTimes(1);
      expect(tracked.mock.calls[0]?.[0]).toEqual({ activity: entry });
      expect(storedAtEmit?.map((row) => row.id)).toEqual([entry.id]);
    });

    it("is not emitted for the CRM's own timeline entries", async () => {
      const { api, headers, contact, tracked } = await setup();
      await api.crmUpdateContact({ body: { contactId: contact.id, firstName: "Grace" }, headers });
      expect(tracked).not.toHaveBeenCalled();
    });

    it("a failing handler does not fail or undo the tracked write", async () => {
      const { api, contact, trackedRows } = await setup({
        events: {
          "activity.tracked": () => {
            throw new Error("handler failed");
          },
        },
      });
      const entry = await api.crmTrackActivity({ body: { contactId: contact.id, type: "x" } });
      expect((await trackedRows()).map((row) => row.id)).toEqual([entry.id]);
    });
  });

  describe("server-only boundary", () => {
    it("has no HTTP route", async () => {
      const { auth, headers, contact, trackedRows } = await setup();
      const body = JSON.stringify({ contactId: contact.id, type: "x" });
      for (const path of ["activity/track", "activity/trackActivity", "track", "timeline/track"]) {
        for (const method of ["POST", "GET"]) {
          const response = await auth.handler(
            new Request(`http://localhost:3000/api/auth/crm/${path}`, {
              method,
              headers: new Headers([...headers, ["content-type", "application/json"]]),
              ...(method === "POST" ? { body } : {}),
            }),
          );
          expect(response.status, `${method} ${path}`).toBe(404);
        }
      }
      expect(await trackedRows()).toEqual([]);
    });

    it("is only registered with the activities module", async () => {
      const world = await makeWorld(kind, { companies: true, authorize: () => true });
      expect((world.auth.api as Record<string, unknown>).crmTrackActivity).toBeUndefined();
    });
  });
});
