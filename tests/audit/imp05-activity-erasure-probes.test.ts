import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";
import { runsTransactions } from "./outbox-mode";

/**
 * Independent audit probes for IMP-05 (50-audit-report.md §R13).
 * Each asserts the behaviour observed at audit time. The 230-record probes
 * carry an explicit 60 s timeout: their setup writes ~460 rows, which can
 * exceed the 5 s default on a loaded MySQL (IMP-14 run 9).
 */

const SECRET = "Probe-Secret-Diagnosis";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const typed = () =>
  betterAuth({
    plugins: [crm({ deals: true, lifecycle, activities: true, tags: true, webhooks: true })],
  });
type Auth = ReturnType<typeof typed>;
type Mode = "transactional" | "best-effort";
type Kind = Parameters<typeof createCrmWorld>[0];
interface Row {
  id: string;
  title: string;
  description: string | null;
  contactId: string | null;
  dealId: string | null;
}

async function setup(kind: Kind, mode: Mode, hooks?: unknown) {
  const world = await createCrmWorld<Auth>(
    kind,
    crm({
      authorize: () => true,
      deals: true,
      lifecycle,
      activities: true,
      tags: true,
      webhooks: { outbox: mode, transport: async () => ({ status: 200 }) },
      ...(hooks ? { hooks } : {}),
    } as never),
  );
  const me = await world.signUp("ops@example.com");
  const api = world.auth.api;
  const headers = me.headers;
  await api.crmCreateWebhook({ body: { url: "https://h.example.com/x", events: ["*"] }, headers });
  const deal = await api.crmCreateDeal({ body: { name: "Renewal" }, headers });
  const contact = await api.crmCreateContact({
    body: { email: "probe@example.com", firstName: "Probe" },
    headers,
  });
  const activity = (i: number, extra: Record<string, unknown> = {}) =>
    api.crmCreateActivity({
      body: {
        type: "call",
        title: `#${i} ${SECRET}`,
        description: SECRET,
        contactId: contact.id,
        ...extra,
      },
      headers,
    } as never) as unknown as Promise<Row>;
  const erase = () =>
    (
      api as unknown as {
        crmEraseContact: (input: {
          body: { contactId: string };
        }) => Promise<Record<string, unknown>>;
      }
    ).crmEraseContact({ body: { contactId: contact.id } });
  const records = () => world.db.findMany<Row>({ model: CRM_MODELS.activityRecord });
  const outbox = () =>
    world.db.findMany<{ event: string; payload: unknown }>({ model: CRM_MODELS.outbox });
  const outboxText = async () =>
    (await outbox()).map((r) => decodeOutboxPayload(r.payload)).join("\n");
  return { world, api, headers, deal, contact, activity, erase, records, outbox, outboxText };
}

/** Adapters without real transactions (Better Auth 1.6 SQLite) refuse the transactional outbox. */
const ATOMIC = new Map(
  await Promise.all(
    getTestKinds().map(async (kind) => [kind, await runsTransactions(kind)] as const),
  ),
);

describe.each(getTestKinds())("IMP-05 audit probes on %s", (kind) => {
  describe.each(
    (["transactional", "best-effort"] as const).filter(
      (mode) => mode === "best-effort" || ATOMIC.get(kind),
    ),
  )("%s outbox", (mode) => {
    it("230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere", {
      timeout: 60_000,
    }, async () => {
      const t = await setup(kind, mode);
      const tag = await t.api.crmCreateTag({ body: { name: "vip" }, headers: t.headers } as never);
      for (let i = 0; i < 230; i++) {
        const r = await t.activity(i, i < 130 ? {} : { dealId: t.deal.id });
        if (i < 3)
          await t.api.crmAssignTag({
            body: {
              tagId: (tag as unknown as { id: string }).id,
              entityType: "activity",
              entityId: r.id,
            },
            headers: t.headers,
          } as never);
      }
      expect(await t.erase()).toMatchObject({
        success: true,
        contactDeleted: true,
        activityRecordsDeleted: 130,
        activityRecordsRedacted: 100,
        activityRecords: "erase",
      });
      const left = await t.records();
      expect(left).toHaveLength(100);
      expect(left.every((r) => r.contactId === null && r.dealId === t.deal.id)).toBe(true);
      expect(JSON.stringify(left)).not.toContain(SECRET);
      expect(await t.outboxText()).not.toContain(SECRET);
      expect(await t.world.db.findMany({ model: CRM_MODELS.activityRecordTag })).toEqual([]);
    });

    it("a veto on the 150th of 230 records fails the call and nothing is written, outbox included", {
      timeout: 60_000,
    }, async () => {
      const veto = ({ activity }: { activity: Row }) => {
        if (activity.title.startsWith("#149 ") || activity.title.startsWith("#199 "))
          throw APIError.from("FORBIDDEN", { code: "VETOED", message: "No" });
      };
      const t = await setup(kind, mode, {
        activity: { beforeDelete: veto, beforeUpdate: veto },
      });
      for (let i = 0; i < 230; i++) await t.activity(i, i < 180 ? {} : { dealId: t.deal.id });
      const before = { records: await t.records(), outbox: await t.outbox() };
      expect((await rejection(t.erase())).code).toBe("VETOED");
      expect(await t.records()).toEqual(before.records);
      expect(await t.outbox()).toEqual(before.outbox);
      expect(
        await t.api.crmGetContact({ query: { contactId: t.contact.id }, headers: t.headers }),
      ).toMatchObject({ id: t.contact.id });
    });

    it("a 409 RECORD_CONFLICT leaves the contact; a repeated call completes the erasure", async () => {
      let once = true;
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup(kind, mode, {
        activity: {
          beforeDelete: async ({ activity }: { activity: Row }) => {
            if (!once) return;
            once = false;
            await t?.world.db.update({
              model: CRM_MODELS.activityRecord,
              where: [{ field: "id", value: activity.id }],
              update: { version: 99 },
            });
          },
        },
      });
      await t.activity(0);
      expect((await rejection(t.erase())).code).toBe("RECORD_CONFLICT");
      const created = (await t.outbox()).find((r) => r.event === "contact.created");
      const createdErased = decodeOutboxPayload(created?.payload).includes('"erased":true');
      // Observed: best-effort redacts the outbox before the delete transaction.
      expect(createdErased).toBe(mode === "best-effort");
      expect(await t.erase()).toMatchObject({ contactDeleted: true, activityRecordsDeleted: 1 });
      expect(await t.records()).toEqual([]);
      expect(await t.outboxText()).not.toContain(SECRET);
    });
  });
});
