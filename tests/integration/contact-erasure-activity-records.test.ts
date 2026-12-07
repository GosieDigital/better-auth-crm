import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { CRM_ERASED_ACTIVITY_TITLE } from "../../src/modules/activities/erasure";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { runsTransactions } from "../helpers/transactions";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * IMP-05 (R-06, LEG-003; legal §15 Q-L-01, AQ-04, F-3): what
 * `crmEraseContact` does with the contact's activity records.
 * `"erase"` (default): a record whose only subject is the contact is
 * deleted; a record also linked to a company or deal keeps those links with
 * its free text replaced and its contact link cleared. `"keep"`: kept and
 * detached, as by `crmDeleteContact`. The outbox copies are erased either way.
 */

const SECRET = "Erika-Mustermann-diagnosis";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const typed = () =>
  betterAuth({
    plugins: [
      crm({
        companies: true,
        deals: true,
        lifecycle,
        activities: true,
        tags: true,
        webhooks: true,
      }),
    ],
  });
type Auth = ReturnType<typeof typed>;
type Mode = "transactional" | "best-effort";
type Kind = Parameters<typeof createCrmWorld>[0];

interface ActivityRow {
  id: string;
  scopeId: string;
  title: string;
  description: string | null;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
}
interface OutboxRow {
  event: string;
  payload: unknown;
}

const veto = () => {
  throw APIError.from("FORBIDDEN", { code: "VETOED", message: "No" });
};

async function setup(
  kind: Kind,
  mode: Mode,
  extra: { hooks?: unknown; events?: unknown; activities?: boolean } = {},
) {
  // Better Auth 1.6 test databases run no transactions, and crm() refuses
  // the transactional outbox there: the world is built best-effort, and every
  // transactional test skips on `!t.atomic` before it uses it.
  const atomic = await runsTransactions(kind);
  const world = await createCrmWorld<Auth>(
    kind,
    crm({
      authorize: () => true,
      companies: true,
      deals: true,
      lifecycle,
      activities: extra.activities ?? true,
      tags: true,
      webhooks: { outbox: atomic ? mode : "best-effort", transport: async () => ({ status: 200 }) },
      ...(extra.hooks ? { hooks: extra.hooks } : {}),
      ...(extra.events ? { events: extra.events } : {}),
    } as never),
  );
  const me = await world.signUp("ops@example.com");
  const api = world.auth.api;
  const headers = me.headers;
  await api.crmCreateWebhook({ body: { url: "https://h.example.com/x", events: ["*"] }, headers });
  const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers });
  const deal = await api.crmCreateDeal({ body: { name: "Renewal" }, headers });
  const contact = (email = "erika@example.com") =>
    api.crmCreateContact({ body: { email, firstName: "Erika" }, headers });
  const activity = (body: Record<string, unknown>) =>
    api.crmCreateActivity({
      body: { type: "call", title: `Call: ${SECRET}`, description: SECRET, ...body },
      headers,
    } as never) as unknown as Promise<ActivityRow>;
  const erase = (body: { contactId: string; activityRecords?: string }) =>
    (
      api as unknown as {
        crmEraseContact: (input: { body: typeof body }) => Promise<Record<string, unknown>>;
      }
    ).crmEraseContact({ body });
  const activities = () => world.db.findMany<ActivityRow>({ model: CRM_MODELS.activityRecord });
  const row = async (id: string) => (await activities()).find((r) => r.id === id);
  const outbox = () => world.db.findMany<OutboxRow>({ model: CRM_MODELS.outbox });
  const outboxText = async () =>
    (await outbox()).map((r) => decodeOutboxPayload(r.payload)).join("\n");
  return {
    world,
    api,
    headers,
    atomic,
    company,
    deal,
    contact,
    activity,
    erase,
    activities,
    row,
    outbox,
    outboxText,
  };
}

describe.each(getTestKinds())("IMP-05 crmEraseContact activity records on %s", (kind) => {
  describe.each(["transactional", "best-effort"] as const)("%s outbox", (mode) => {
    const make = async (extra?: Parameters<typeof setup>[2]) => {
      const t = await setup(kind, mode, extra);
      return t;
    };
    const runnable = async (ctx: { skip: () => void }) => {
      const t = await make();
      if (mode === "transactional" && !t.atomic) {
        ctx.skip();
        return undefined;
      }
      return t;
    };

    it("default (erase): deletes sole-subject records, redacts and detaches shared ones", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      const only = await t.activity({ contactId: c.id });
      const withCompany = await t.activity({ contactId: c.id, companyId: t.company.id });
      const withDeal = await t.activity({ contactId: c.id, dealId: t.deal.id });
      const createdCopyOf = async (id: string) =>
        (await t.outbox())
          .filter((r) => r.event === "activity.created")
          .map((r) => decodeOutboxPayload(r.payload))
          .find((text) => text.includes(id));
      expect(await createdCopyOf(withCompany.id)).toContain(SECRET);
      const result = await t.erase({ contactId: c.id });
      expect(result).toMatchObject({
        success: true,
        contactDeleted: true,
        activityRecordsDeleted: 1,
        activityRecordsRedacted: 2,
        activityRecords: "erase",
      });
      // Legal §23 Q5: the earlier `activity.created` copy of a redacted
      // record is erased by the contact-scope outbox erasure.
      const earlier = (await t.outbox()).filter((r) => r.event === "activity.created");
      expect(earlier.length).toBeGreaterThanOrEqual(3);
      for (const r of earlier) {
        expect(JSON.parse(decodeOutboxPayload(r.payload))).toEqual({
          erased: true,
          subject: { type: "contact", id: c.id },
        });
      }
      expect(await t.row(only.id)).toBeUndefined();
      expect(await t.row(withCompany.id)).toMatchObject({
        title: CRM_ERASED_ACTIVITY_TITLE,
        description: null,
        contactId: null,
        companyId: t.company.id,
      });
      expect(await t.row(withDeal.id)).toMatchObject({
        title: CRM_ERASED_ACTIVITY_TITLE,
        description: null,
        contactId: null,
        dealId: t.deal.id,
      });
      // No stored text and no outbox copy holds the old text (F-3 / R-01).
      expect(JSON.stringify(await t.activities())).not.toContain(SECRET);
      expect(await t.outboxText()).not.toContain(SECRET);
    });

    it("explicit erase equals the default", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      await t.activity({ contactId: c.id });
      await expect(t.erase({ contactId: c.id, activityRecords: "erase" })).resolves.toMatchObject({
        activityRecordsDeleted: 1,
        activityRecordsRedacted: 0,
      });
    });

    it("isolation: another contact's records and the same id in another scope are untouched", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      const other = await t.contact("other@example.com");
      const otherRecord = await t.activity({ contactId: other.id });
      const unlinked = await t.activity({});
      const foreign = await t.world.db.create<Record<string, unknown>, ActivityRow>({
        model: CRM_MODELS.activityRecord,
        data: {
          scopeId: "other-scope",
          type: "call",
          title: `Call: ${SECRET}`,
          description: SECRET,
          contactId: c.id,
          occurredAt: new Date(),
          version: 0,
        },
      });
      await t.activity({ contactId: c.id });
      await t.erase({ contactId: c.id });
      expect(await t.row(otherRecord.id)).toMatchObject({
        contactId: other.id,
        description: SECRET,
      });
      expect(await t.row(unlinked.id)).toMatchObject({ description: SECRET });
      // Not deleted and not redacted. Where the database enforces the foreign
      // key (SQLite, PostgreSQL, MySQL), deleting the contact row itself
      // clears `contactId` on any row that references it (`set null`, as
      // for every contact delete); such a cross-scope row cannot arise from
      // the API.
      expect(await t.row(foreign.id)).toMatchObject({
        scopeId: "other-scope",
        title: `Call: ${SECRET}`,
        description: SECRET,
      });
    });

    it("a deleted record's tag assignments go with it", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      const record = await t.activity({ contactId: c.id });
      const tag = await t.api.crmCreateTag({ body: { name: "VIP" }, headers: t.headers });
      await t.api.crmAssignTag({
        body: { tagId: tag.id, entityType: "activity", entityId: record.id },
        headers: t.headers,
      } as never);
      expect(await t.world.db.findMany({ model: CRM_MODELS.activityRecordTag })).toHaveLength(1);
      await t.erase({ contactId: c.id });
      expect(await t.world.db.findMany({ model: CRM_MODELS.activityRecordTag })).toEqual([]);
    });

    it("keep: records stay with their text, detached; their outbox copies are still erased (F-3)", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      const only = await t.activity({ contactId: c.id });
      const shared = await t.activity({ contactId: c.id, companyId: t.company.id });
      expect(await t.outboxText()).toContain(SECRET);
      const result = await t.erase({ contactId: c.id, activityRecords: "keep" });
      expect(result).toMatchObject({
        contactDeleted: true,
        activityRecordsDeleted: 0,
        activityRecordsRedacted: 0,
        activityRecords: "keep",
      });
      expect(await t.row(only.id)).toMatchObject({ contactId: null, description: SECRET });
      expect(await t.row(shared.id)).toMatchObject({
        contactId: null,
        companyId: t.company.id,
        description: SECRET,
      });
      expect(await t.outboxText()).not.toContain(SECRET);
    });

    it("events: activity.deleted carries ids only; activity.updated carries the new values and field names, never the old text", async (ctx) => {
      const handled: unknown[] = [];
      const t = await make({
        events: {
          "activity.updated": (payload: unknown) => void handled.push(payload),
          "activity.deleted": (payload: unknown) => void handled.push(payload),
        },
      });
      if (mode === "transactional" && !t.atomic) return ctx.skip();
      const c = await t.contact();
      const only = await t.activity({ contactId: c.id });
      const shared = await t.activity({ contactId: c.id, companyId: t.company.id });
      await t.erase({ contactId: c.id });
      const rows = await t.outbox();
      const deleted = rows.filter((r) => r.event === "activity.deleted");
      const updated = rows.filter((r) => r.event === "activity.updated");
      expect(deleted.map((r) => JSON.parse(decodeOutboxPayload(r.payload)))).toEqual([
        { activityId: only.id, scopeId: "default" },
      ]);
      expect(updated).toHaveLength(1);
      const payload = JSON.parse(decodeOutboxPayload(updated[0]?.payload)) as {
        activity: ActivityRow;
        changes: string[];
      };
      expect(payload.activity).toMatchObject({
        id: shared.id,
        title: CRM_ERASED_ACTIVITY_TITLE,
        description: null,
        contactId: null,
      });
      expect([...payload.changes].sort()).toEqual(["contactId", "description", "title"]);
      expect(decodeOutboxPayload(updated[0]?.payload)).not.toContain(SECRET);
      expect(JSON.stringify(handled)).not.toContain(SECRET);
      expect(handled).toHaveLength(2);
    });

    it("idempotent: a second call changes nothing more", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      await t.activity({ contactId: c.id });
      const shared = await t.activity({ contactId: c.id, companyId: t.company.id });
      await t.erase({ contactId: c.id });
      const after = await t.activities();
      const outboxAfter = (await t.outbox()).length;
      await expect(t.erase({ contactId: c.id })).resolves.toMatchObject({
        contactDeleted: false,
        activityRecordsDeleted: 0,
        activityRecordsRedacted: 0,
      });
      expect(await t.activities()).toEqual(after);
      expect((await t.outbox()).length).toBe(outboxAfter);
      expect(await t.row(shared.id)).toMatchObject({ title: CRM_ERASED_ACTIVITY_TITLE });
    });

    it("recovery after crmDeleteContact: records already detached are not found (documented gap, Q2)", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      const record = await t.activity({ contactId: c.id });
      await t.api.crmDeleteContact({ body: { contactId: c.id }, headers: t.headers });
      await expect(t.erase({ contactId: c.id })).resolves.toMatchObject({
        contactDeleted: false,
        activityRecordsDeleted: 0,
        activityRecordsRedacted: 0,
      });
      expect(await t.row(record.id)).toMatchObject({ contactId: null, description: SECRET });
    });

    it("more records than one batch are all handled", async (ctx) => {
      const t = await runnable(ctx);
      if (!t) return;
      const c = await t.contact();
      for (let i = 0; i < 130; i++) {
        await t.world.db.create({
          model: CRM_MODELS.activityRecord,
          data: {
            scopeId: "default",
            type: "call",
            title: `Call ${i}: ${SECRET}`,
            description: SECRET,
            contactId: c.id,
            ...(i % 2 ? { companyId: t.company.id } : {}),
            occurredAt: new Date(),
            version: 0,
          },
        });
      }
      await expect(t.erase({ contactId: c.id })).resolves.toMatchObject({
        activityRecordsDeleted: 65,
        activityRecordsRedacted: 65,
      });
      expect(JSON.stringify(await t.activities())).not.toContain(SECRET);
    });

    describe("hooks (AQ-04)", () => {
      it.for(["beforeDelete", "beforeUpdate"] as const)(
        "a %s veto fails the whole call before anything is written",
        async (hook, ctx) => {
          const t = await make({ hooks: { activity: { [hook]: veto } } });
          if (mode === "transactional" && !t.atomic) return ctx.skip();
          const c = await t.contact();
          await t.activity({ contactId: c.id });
          await t.activity({ contactId: c.id, companyId: t.company.id });
          const records = await t.activities();
          const outbox = await t.outbox();
          expect((await rejection(t.erase({ contactId: c.id }))).code).toBe("VETOED");
          expect(
            await t.api.crmGetContact({ query: { contactId: c.id }, headers: t.headers }),
          ).toMatchObject({ id: c.id });
          expect(await t.activities()).toEqual(records);
          // Not even the outbox redaction ran.
          expect(await t.outbox()).toEqual(outbox);
        },
      );

      it("before-hooks see each affected record once; after-hooks run after commit; a returned input does not change the erasure", async (ctx) => {
        const seen: string[] = [];
        const after: string[] = [];
        const t = await make({
          hooks: {
            activity: {
              beforeDelete: ({ activity }: { activity: ActivityRow }) =>
                void seen.push(`d:${activity.id}`),
              beforeUpdate: ({ input }: { input: Record<string, unknown> }) => ({
                ...input,
                title: "hook-chosen title",
              }),
              afterDelete: ({ activity }: { activity: ActivityRow }) =>
                void after.push(`d:${activity.id}`),
              afterUpdate: ({ activity }: { activity: ActivityRow }) =>
                void after.push(`u:${activity.id}`),
            },
          },
        });
        if (mode === "transactional" && !t.atomic) return ctx.skip();
        const c = await t.contact();
        const only = await t.activity({ contactId: c.id });
        const shared = await t.activity({ contactId: c.id, companyId: t.company.id });
        await t.erase({ contactId: c.id });
        expect(seen).toEqual([`d:${only.id}`]);
        expect(after.sort()).toEqual([`d:${only.id}`, `u:${shared.id}`].sort());
        expect(await t.row(shared.id)).toMatchObject({ title: CRM_ERASED_ACTIVITY_TITLE });
      });

      it("a record created after the pre-check is erased too, without a before-hook", async (ctx) => {
        const seen: string[] = [];
        let late: ActivityRow | undefined;
        let t: Awaited<ReturnType<typeof make>> | undefined;
        let contactId = "";
        t = await make({
          hooks: {
            activity: {
              beforeDelete: async ({ activity }: { activity: ActivityRow }) => {
                seen.push(activity.id);
                if (!late && t) {
                  late = await t.world.db.create<Record<string, unknown>, ActivityRow>({
                    model: CRM_MODELS.activityRecord,
                    data: {
                      scopeId: "default",
                      type: "call",
                      title: SECRET,
                      contactId,
                      occurredAt: new Date(),
                      version: 0,
                    },
                  });
                }
              },
            },
          },
        });
        if (mode === "transactional" && !t.atomic) return ctx.skip();
        const c = await t.contact();
        contactId = c.id;
        const first = await t.activity({ contactId: c.id });
        await expect(t.erase({ contactId: c.id })).resolves.toMatchObject({
          activityRecordsDeleted: 2,
        });
        expect(seen).toEqual([first.id]);
        expect(await t.row(late?.id ?? "")).toBeUndefined();
      });

      it("a shared record changed after its beforeUpdate hook saw it fails with 409 RECORD_CONFLICT; its text stays", async (ctx) => {
        let t: Awaited<ReturnType<typeof make>> | undefined;
        t = await make({
          hooks: {
            activity: {
              beforeUpdate: async ({ activity }: { activity: ActivityRow }) => {
                await t?.world.db.update({
                  model: CRM_MODELS.activityRecord,
                  where: [{ field: "id", value: activity.id }],
                  update: { version: 99 },
                });
              },
            },
          },
        });
        if (mode === "transactional" && !t.atomic) return ctx.skip();
        const c = await t.contact();
        const shared = await t.activity({ contactId: c.id, companyId: t.company.id });
        expect((await rejection(t.erase({ contactId: c.id }))).code).toBe("RECORD_CONFLICT");
        expect(await t.row(shared.id)).toMatchObject({ contactId: c.id, description: SECRET });
      });

      it("a record changed after its hook saw it fails with 409 RECORD_CONFLICT; the contact stays", async (ctx) => {
        let t: Awaited<ReturnType<typeof make>> | undefined;
        t = await make({
          hooks: {
            activity: {
              beforeDelete: async ({ activity }: { activity: ActivityRow }) => {
                await t?.world.db.update({
                  model: CRM_MODELS.activityRecord,
                  where: [{ field: "id", value: activity.id }],
                  update: { version: 99 },
                });
              },
            },
          },
        });
        if (mode === "transactional" && !t.atomic) return ctx.skip();
        const c = await t.contact();
        const record = await t.activity({ contactId: c.id });
        expect((await rejection(t.erase({ contactId: c.id }))).code).toBe("RECORD_CONFLICT");
        expect(
          await t.api.crmGetContact({ query: { contactId: c.id }, headers: t.headers }),
        ).toMatchObject({ id: c.id });
        expect(await t.row(record.id)).toMatchObject({ contactId: c.id });
      });
    });
  });

  it("without the activities module the option is accepted and nothing else changes", async () => {
    const t = await setup(kind, "best-effort", { activities: false });
    const c = await t.contact();
    await expect(t.erase({ contactId: c.id })).resolves.toMatchObject({
      contactDeleted: true,
      activityRecordsDeleted: 0,
      activityRecordsRedacted: 0,
    });
  });

  it("validation: an unknown activityRecords value is refused; nothing is deleted", async () => {
    const t = await setup(kind, "best-effort");
    const c = await t.contact();
    await expect(
      rejection(t.erase({ contactId: c.id, activityRecords: "purge" })),
    ).resolves.toMatchObject({ status: "BAD_REQUEST" });
    expect(
      await t.api.crmGetContact({ query: { contactId: c.id }, headers: t.headers }),
    ).toMatchObject({ id: c.id });
  });

  it("server-only: no HTTP route for crmEraseContact", async () => {
    const t = await setup(kind, "best-effort");
    const response = await t.world.auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/erase", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contactId: "x", activityRecords: "erase" }),
      }),
    );
    expect(response.status).toBe(404);
  });
});

void vi;
