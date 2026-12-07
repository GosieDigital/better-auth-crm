import { betterAuth } from "better-auth";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmWebhookRequest, type CrmWebhookResponse, crm } from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { decodeOutboxPayload, encodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Independent audit probes for the IMP-02+03 unit (50-audit-report.md §R5).
 * Cases the DX suite does not cover, written by the Auditor. Each asserts
 * the behaviour observed at audit time; a passing test is the evidence for
 * the verdict recorded in §R5 (verified behaviour, or a documented
 * residual).
 */

const PII = { firstName: "Erika", lastName: "Mustermann", email: "erika@example.com" };
const hasPii = (body: string) => Object.values(PII).some((value) => body.includes(value));
const LEASE_MS = 30_000;
const typed = () => betterAuth({ plugins: [crm({ webhooks: true })] });
type Auth = ReturnType<typeof typed>;
type Mode = "transactional" | "best-effort";

interface OutboxRow {
  id: string;
  scopeId: string;
  eventId: string;
  event: string;
  payload: unknown;
  status: string;
  createdAt: Date;
}
interface DeliveryRow {
  id: string;
  outboxId: string;
  status: string;
}

async function setup(kind: Parameters<typeof createCrmWorld>[0], mode: Mode, maxAttempts = 5) {
  const requests: CrmWebhookRequest[] = [];
  let up = false;
  const options = {
    authorize: () => true,
    webhooks: {
      outbox: mode,
      leaseMs: LEASE_MS,
      retry: { maxAttempts },
      transport: async (request: CrmWebhookRequest): Promise<CrmWebhookResponse> => {
        requests.push(request);
        return { status: up ? 200 : 503 };
      },
    },
  };
  const world = await createCrmWorld<Auth>(kind, crm(options as never));
  const me = await world.signUp("ops@example.com");
  const context = await (world.auth as unknown as { $context: Promise<{ secret: string }> })
    .$context;
  const resolved = resolveCrmOptions(options as never);
  const api = world.auth.api;
  const headers = me.headers;
  const dispatch = (atMs = 0, adapter: DBAdapter = world.db) =>
    dispatchCrmWebhooks(
      {
        adapter,
        options: resolved,
        authSecret: context.secret,
        now: () => new Date(Date.now() + atMs),
      },
      {},
    );
  const erase = (contactId: string) =>
    (
      api as unknown as {
        crmEraseContact: (input: {
          body: { contactId: string };
        }) => Promise<{ success: true; contactDeleted: boolean; [key: string]: unknown }>;
      }
    ).crmEraseContact({ body: { contactId } });
  const outbox = () => world.db.findMany<OutboxRow>({ model: CRM_MODELS.outbox });
  const deliveries = () => world.db.findMany<DeliveryRow>({ model: CRM_MODELS.webhookDelivery });
  const { webhook } = await api.crmCreateWebhook({
    body: { url: "https://hooks.example.com/crm", events: ["*"] },
    headers,
  });
  return {
    world,
    api,
    headers,
    requests,
    dispatch,
    erase,
    outbox,
    deliveries,
    webhook,
    receiverUp: () => {
      up = true;
    },
  };
}

async function atomic(kind: Parameters<typeof createCrmWorld>[0]): Promise<boolean> {
  const probe = await createCrmWorld<Auth>(kind, crm({ authorize: () => true }));
  return probe.db.transaction(async (trx) => (trx as unknown) !== probe.db);
}

describe.each(getTestKinds())("IMP-02+03 audit probes on %s", (kind) => {
  let isAtomic: boolean | undefined;
  const runnable = async (mode: Mode) => {
    isAtomic ??= await atomic(kind);
    return mode === "best-effort" || isAtomic;
  };

  describe.each(["transactional", "best-effort"] as const)("%s outbox", (mode) => {
    it("pagination: 250 in-scope rows sharing one createdAt are all erased", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
      const [seed] = (await t.outbox()).filter((row) => row.event === "contact.created");
      if (!seed) throw new Error("no contact.created row");
      const at = new Date(Date.now() - 1000);
      for (let i = 0; i < 250; i++) {
        await t.world.db.create({
          model: CRM_MODELS.outbox,
          data: {
            scopeId: seed.scopeId,
            eventId: `evt_tie_${i}`,
            event: "contact.updated",
            payload: encodeOutboxPayload({
              contact: JSON.parse(decodeOutboxPayload(seed.payload)).contact,
              changes: ["email"],
            }),
            status: "processed",
            attempts: 1,
            availableAt: at,
            lockToken: null,
            lastError: null,
            createdAt: at,
            updatedAt: at,
          },
        });
      }
      await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });
      const leaking = (await t.outbox()).filter((row) => hasPii(decodeOutboxPayload(row.payload)));
      expect(leaking).toEqual([]);
    });

    it("legacy residue: a dead letter of a contact deleted before 0.1.5 is never re-sent by retry", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode, 1);
      const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
      await t.dispatch(); // fan-out
      await t.dispatch(); // one attempt, receiver down -> failed
      const [failed] = (await t.deliveries()).filter((row) => row.status === "failed");
      if (!failed) throw new Error("no failed delivery");
      // A deletion without erasure, as v0.1.4 did it: only the contact row goes.
      await t.world.db.delete({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      });
      t.receiverUp();
      t.requests.length = 0;
      await t.api.crmRetryWebhookDelivery({
        body: { webhookId: t.webhook.id, deliveryId: failed.id },
        headers: t.headers,
      } as never);
      await t.dispatch(LEASE_MS * 2);
      expect(t.requests.filter((request) => hasPii(request.body))).toEqual([]);
      const row = (await t.outbox()).find((r) => r.id === failed.outboxId);
      expect(hasPii(decodeOutboxPayload(row?.payload))).toBe(false);
    });

    it("recovery (Q2): a pending PII row written after crmEraseContact returned is redacted by the dispatcher, never sent", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      t.receiverUp();
      const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
      const [seed] = (await t.outbox()).filter((row) => row.event === "contact.created");
      await t.dispatch(); // fan-out
      await t.dispatch(); // delivered
      await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });
      await t.erase(contact.id);
      // A late writer's row (e.g. a long transaction that began before the erasure).
      await t.world.db.create({
        model: CRM_MODELS.outbox,
        data: {
          scopeId: seed?.scopeId ?? "default",
          eventId: "evt_late",
          event: "contact.updated",
          payload: seed?.payload,
          status: "pending",
          attempts: 0,
          availableAt: new Date(Date.now() - 1000),
          lockToken: null,
          lastError: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      t.requests.length = 0;
      await t.dispatch(LEASE_MS * 2);
      await t.dispatch(LEASE_MS * 4);
      expect(t.requests.filter((request) => hasPii(request.body))).toEqual([]);
      const late = (await t.outbox()).find((row) => row.eventId === "evt_late");
      expect(hasPii(decodeOutboxPayload(late?.payload))).toBe(false);
    });

    it("recovery (Q1): an id that never existed in the scope yields success and a contact.deleted that is delivered", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      t.receiverUp();
      await expect(t.erase("no-such-contact")).resolves.toMatchObject({
        success: true,
        contactDeleted: false,
      });
      const deleted = (await t.outbox()).filter((row) => row.event === "contact.deleted");
      expect(deleted).toHaveLength(1);
      await t.dispatch();
      await t.dispatch();
      expect(t.requests.map((request) => request.body).join("\n")).toContain("no-such-contact");
    });
  });
});

// Inverted by DX for IMP-02-F1: the reproduction asserted the A03 defect;
// it now asserts the fix (A04 itself stays open: IMP-02-F2 / A04-S1).
describe.each(getTestKinds())("AUD-015-A03 on %s (fixed by IMP-02-F1)", (kind) => {
  it("crmEraseContact reports deletedEventRecorded only when the outbox stored contact.deleted, and notifies handlers once", async () => {
    const handled: string[] = [];
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        authorize: () => true,
        webhooks: { outbox: "best-effort", transport: async () => ({ status: 200 }) },
        events: {
          "contact.deleted": (payload: { contactId: string }) => {
            handled.push(payload.contactId);
          },
        },
      } as never),
    );
    const me = await world.signUp("ops@example.com");
    // A receiver of the contact's data that is not subscribed to contact.deleted (A04).
    await world.auth.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers: me.headers,
    });
    const contact = await world.auth.api.crmCreateContact({ body: PII, headers: me.headers });
    const erase = () =>
      (
        world.auth.api as unknown as {
          crmEraseContact: (input: {
            body: { contactId: string };
          }) => Promise<Record<string, unknown>>;
        }
      ).crmEraseContact({ body: { contactId: contact.id } });
    expect(await erase()).toMatchObject({
      success: true,
      contactDeleted: true,
      deletedEventRecorded: false,
    });
    for (let i = 0; i < 2; i++) {
      expect(await erase()).toMatchObject({
        success: true,
        contactDeleted: false,
        deletedEventRecorded: false,
      });
    }
    const rows = await world.db.findMany<OutboxRow>({ model: CRM_MODELS.outbox });
    expect(rows.map((row) => row.event)).toEqual(["contact.created"]); // nothing stored, and none reported
    expect(handled).toEqual([contact.id]); // by the delete only, never by a recovery
  });
});
