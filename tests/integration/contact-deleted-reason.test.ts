import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmWebhookRequest, crm } from "../../src";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { outboxFor } from "../helpers/transactions";
import { createCrmWorld } from "../helpers/world";

/**
 * IMP-04 (maintainer Q-03 D, D-100; Legal §31 R-31-M1/M2): `contact.deleted`
 * carries `reason: "erasure"` only when `crmEraseContact` recorded it. A
 * plain `crmDeleteContact` never sets it, and the key is then absent (not
 * `null`), so receivers built for 0.1.4 see the same payload as before.
 */

const typed = () => betterAuth({ plugins: [crm({ activities: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

type Data = { contactId: string; scopeId: string; reason?: string };

describe.each(getTestKinds())("contact.deleted reason on %s", (kind) => {
  async function setup(activities = true) {
    const requests: CrmWebhookRequest[] = [];
    const handled: Data[] = [];
    /** While `up` is false the receiver answers 503 and nothing is recorded. */
    const receiver = { up: true };
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        activities,
        authorize: () => true,
        webhooks: {
          // Better Auth 1.6 test databases run no transactions: best-effort there.
          outbox: await outboxFor(kind),
          transport: async (request: CrmWebhookRequest) => {
            if (!receiver.up) return { status: 503 };
            requests.push(request);
            return { status: 200 };
          },
        },
        events: { "contact.deleted": (data: Data) => void handled.push(data) },
      } as never),
    );
    const me = await world.signUp("ops@example.com");
    const api = world.auth.api;
    const headers = me.headers;
    await api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/in", events: ["*"] },
      headers,
    });
    const createContact = () =>
      api.crmCreateContact({ body: { email: "erika@example.com" }, headers });
    /** Stored `contact.deleted` payloads of the contact, decoded. */
    const stored = async (contactId: string): Promise<Data[]> =>
      (
        await world.db.findMany<{ event: string; payload: unknown }>({
          model: CRM_MODELS.outbox,
          where: [{ field: "event", value: "contact.deleted" }],
          limit: 1000,
        })
      )
        .map((row) => JSON.parse(decodeOutboxPayload(row.payload)) as Data)
        .filter((data) => data.contactId === contactId);
    /** `data` of every delivered `contact.deleted` request for the contact. */
    const delivered = async (contactId: string): Promise<Data[]> => {
      await api.crmDispatchWebhooks({ body: {} });
      await api.crmDispatchWebhooks({ body: {} });
      return requests
        .map((request) => JSON.parse(request.body) as { type: string; data: Data })
        .filter((body) => body.type === "contact.deleted" && body.data.contactId === contactId)
        .map((body) => body.data);
    };
    return { world, api, headers, handled, receiver, createContact, stored, delivered };
  }

  it("crmDeleteContact records contact.deleted without a reason key", async () => {
    const { api, headers, handled, createContact, stored, delivered } = await setup();
    const contact = await createContact();
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
    const expected = { contactId: contact.id, scopeId: "default" };
    expect(await stored(contact.id)).toEqual([expected]);
    for (const data of [...(await stored(contact.id)), ...handled]) {
      expect(Object.keys(data).sort()).toEqual(["contactId", "scopeId"]);
    }
    const sent = await delivered(contact.id);
    expect(sent).toEqual([expected]);
    expect("reason" in (sent[0] ?? {})).toBe(false);
    expect(handled).toEqual([expected]);
  });

  for (const activityRecords of ["erase", "keep"] as const) {
    it(`crmEraseContact (activityRecords: "${activityRecords}") records reason "erasure"`, async () => {
      const { api, handled, createContact, stored, delivered } = await setup();
      const contact = await createContact();
      const result = await api.crmEraseContact({
        body: { contactId: contact.id, activityRecords },
      });
      expect(result.deletedEventRecorded).toBe(true);
      const expected = { contactId: contact.id, scopeId: "default", reason: "erasure" };
      expect(await stored(contact.id)).toEqual([expected]);
      expect(await delivered(contact.id)).toEqual([expected]);
      // In-process handlers receive the same payload.
      expect(handled).toEqual([expected]);
    });
  }

  it('crmEraseContact without the activities module records reason "erasure"', async () => {
    const { api, createContact, stored } = await setup(false);
    const contact = await createContact();
    await api.crmEraseContact({ body: { contactId: contact.id } });
    expect((await stored(contact.id)).map((data) => data.reason)).toEqual(["erasure"]);
  });

  it('recovery for a contact deleted without a stored contact.deleted records reason "erasure"', async () => {
    const { world, api, handled, createContact, stored, delivered } = await setup();
    const contact = await createContact();
    // Deleted outside the CRM (e.g. before 0.1.5): no event is stored.
    await world.db.delete({
      model: CRM_MODELS.contact,
      where: [{ field: "id", value: contact.id }],
    });
    const result = await api.crmEraseContact({ body: { contactId: contact.id } });
    expect(result).toMatchObject({ contactDeleted: false, deletedEventRecorded: true });
    const expected = { contactId: contact.id, scopeId: "default", reason: "erasure" };
    expect(await stored(contact.id)).toEqual([expected]);
    expect(await delivered(contact.id)).toEqual([expected]);
    // A recovery never calls in-process handlers.
    expect(handled).toEqual([]);
  });

  it("crmEraseContact after crmDeleteContact: a stored event without reason → a second one with reason (D-105, R-31-S1)", async () => {
    const { api, headers, createContact, stored, delivered } = await setup();
    const contact = await createContact();
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
    const result = await api.crmEraseContact({ body: { contactId: contact.id } });
    expect(result).toMatchObject({ contactDeleted: false, deletedEventRecorded: true });
    const plain = { contactId: contact.id, scopeId: "default" };
    const erasure = { ...plain, reason: "erasure" };
    expect(await stored(contact.id)).toEqual(expect.arrayContaining([plain, erasure]));
    expect(await stored(contact.id)).toHaveLength(2);
    // Receivers get both, in no guaranteed order.
    const sent = await delivered(contact.id);
    expect(sent).toHaveLength(2);
    expect(sent).toEqual(expect.arrayContaining([plain, erasure]));
    // At most one extra event: a repeat records nothing more.
    const again = await api.crmEraseContact({ body: { contactId: contact.id } });
    expect(again.deletedEventRecorded).toBe(false);
    expect(await stored(contact.id)).toHaveLength(2);
  });

  it("case 2 in the other order: the event with reason arrives first, the one without it on a later retry (D-105)", async () => {
    const { world, api, headers, receiver, createContact, stored, delivered } = await setup();
    const contact = await createContact();
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
    // The receiver is down for the first event: its delivery fails and is
    // scheduled for a retry.
    receiver.up = false;
    expect(await delivered(contact.id)).toEqual([]);
    receiver.up = true;
    // Recovery: the stored event has no reason, so one with reason is added.
    const result = await api.crmEraseContact({ body: { contactId: contact.id } });
    expect(result.deletedEventRecorded).toBe(true);
    const plain = { contactId: contact.id, scopeId: "default" };
    const erasure = { ...plain, reason: "erasure" };
    expect(await delivered(contact.id)).toEqual([erasure]);
    // The retry of the first event becomes due: it arrives second.
    const deliveries = await world.db.findMany<{ id: string; status: string }>({
      model: CRM_MODELS.webhookDelivery,
      where: [{ field: "event", value: "contact.deleted" }],
    });
    for (const delivery of deliveries.filter((d) => d.status !== "delivered")) {
      await world.db.update({
        model: CRM_MODELS.webhookDelivery,
        where: [{ field: "id", value: delivery.id }],
        update: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
    }
    expect(await delivered(contact.id)).toEqual([erasure, plain]);
    expect(await stored(contact.id)).toHaveLength(2);
  });

  it("a repeated crmEraseContact records no second event", async () => {
    const { api, createContact, stored } = await setup();
    const contact = await createContact();
    await api.crmEraseContact({ body: { contactId: contact.id } });
    const again = await api.crmEraseContact({ body: { contactId: contact.id } });
    expect(again.deletedEventRecorded).toBe(false);
    expect(await stored(contact.id)).toHaveLength(1);
  });
});
