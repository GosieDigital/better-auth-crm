import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmWebhookRequest, crm } from "../../src";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";
import { supportedOutbox } from "./outbox-mode";

/**
 * Auditor probes for IMP-04 (R29): `reason: "erasure"` on contact.deleted.
 * Checks the raw stored and delivered strings (not a decoded `toEqual`, which
 * ignores keys whose value is undefined), the in-process handler object,
 * repeated recovery, and a repeat after the erasure event was pruned.
 */

const typed = () => betterAuth({ plugins: [crm({ activities: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("IMP-04 auditor probes on %s", (kind) => {
  async function setup() {
    const requests: CrmWebhookRequest[] = [];
    const handled: Record<string, unknown>[] = [];
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        activities: true,
        authorize: () => true,
        webhooks: {
          outbox: await supportedOutbox(kind),
          transport: async (r: CrmWebhookRequest) => {
            requests.push(r);
            return { status: 200 };
          },
        },
        events: { "contact.deleted": (d: Record<string, unknown>) => void handled.push(d) },
      } as never),
    );
    const me = await world.signUp("ops@example.com");
    const api = world.auth.api;
    const headers = me.headers;
    await api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/in", events: ["*"] },
      headers,
    });
    const rawStored = async (contactId: string) =>
      (
        await world.db.findMany<{ event: string; payload: unknown }>({
          model: CRM_MODELS.outbox,
          where: [{ field: "event", value: "contact.deleted" }],
          limit: 1000,
        })
      )
        .map((row) => decodeOutboxPayload(row.payload))
        .filter((text) => text.includes(contactId));
    const rawDelivered = async (contactId: string) => {
      await api.crmDispatchWebhooks({ body: {} });
      await api.crmDispatchWebhooks({ body: {} });
      return requests
        .map((r) => r.body)
        .filter((b) => b.includes('"contact.deleted"') && b.includes(contactId));
    };
    const contact = await api.crmCreateContact({ body: { email: "erika@example.com" }, headers });
    return { world, api, headers, handled, rawStored, rawDelivered, contact };
  }

  it("crmDeleteContact: no reason key in raw storage, raw delivery or the handler's object", async () => {
    const { api, headers, handled, rawStored, rawDelivered, contact } = await setup();
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
    const stored = await rawStored(contact.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).not.toContain("reason");
    const sent = await rawDelivered(contact.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain("reason");
    expect(handled).toHaveLength(1);
    expect(Object.keys(handled[0] as object).sort()).toEqual(["contactId", "scopeId"]);
  });

  it("crmEraseContact on a live contact: exactly one event, with reason, also for the handler", async () => {
    const { api, handled, rawStored, rawDelivered, contact } = await setup();
    await api.crmEraseContact({ body: { contactId: contact.id } });
    const stored = await rawStored(contact.id);
    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0] as string)).toStrictEqual({
      contactId: contact.id,
      scopeId: "default",
      reason: "erasure",
    });
    const sent = (await rawDelivered(contact.id)).map(
      (b) => (JSON.parse(b) as { data: unknown }).data,
    );
    expect(sent).toStrictEqual([{ contactId: contact.id, scopeId: "default", reason: "erasure" }]);
    expect(handled).toStrictEqual([
      { contactId: contact.id, scopeId: "default", reason: "erasure" },
    ]);
  });

  it("delete, then three recovery calls: exactly two stored, two delivered; handler called once", async () => {
    const { api, headers, handled, rawStored, rawDelivered, contact } = await setup();
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
    const results = [];
    for (let i = 0; i < 3; i++)
      results.push(
        (await api.crmEraseContact({ body: { contactId: contact.id } })).deletedEventRecorded,
      );
    expect(results).toEqual([true, false, false]);
    expect(await rawStored(contact.id)).toHaveLength(2);
    expect(await rawDelivered(contact.id)).toHaveLength(2);
    expect(handled).toHaveLength(1);
  });

  it("OBSERVED: a repeat after the erasure event was pruned records it again", async () => {
    const { world, api, headers, rawStored, rawDelivered, contact } = await setup();
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
    await api.crmEraseContact({ body: { contactId: contact.id } });
    expect(await rawDelivered(contact.id)).toHaveLength(2);
    // Age every outbox row, then prune processed events as a schedule would.
    const rows = await world.db.findMany<{ id: string }>({ model: CRM_MODELS.outbox, limit: 1000 });
    for (const row of rows)
      await world.db.update({
        model: CRM_MODELS.outbox,
        where: [{ field: "id", value: row.id }],
        update: {
          updatedAt: new Date(Date.now() - 86_400_000),
          createdAt: new Date(Date.now() - 86_400_000),
        },
      });
    const deliveries = await world.db.findMany<{ id: string }>({
      model: CRM_MODELS.webhookDelivery,
      limit: 1000,
    });
    for (const d of deliveries)
      await world.db.update({
        model: CRM_MODELS.webhookDelivery,
        where: [{ field: "id", value: d.id }],
        update: {
          updatedAt: new Date(Date.now() - 86_400_000),
          createdAt: new Date(Date.now() - 86_400_000),
        },
      });
    const pruned = await api.crmPruneWebhookEvents({ body: { olderThanSeconds: 3600 } } as never);
    console.log(
      `AUDIT imp04 ${kind} pruned=${JSON.stringify(pruned)} storedAfterPrune=${(await rawStored(contact.id)).length}`,
    );
    const again = await api.crmEraseContact({ body: { contactId: contact.id } });
    const total = (await rawDelivered(contact.id)).length;
    console.log(
      `AUDIT imp04 ${kind} repeatAfterPrune recorded=${again.deletedEventRecorded} deliveredTotal=${total}`,
    );
    expect(again.deletedEventRecorded).toBe(true);
    expect(total).toBe(3);
  });
});
