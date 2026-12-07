import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import {
  CRM_MODELS,
  type CrmScopeOptions,
  type CrmWebhookRequest,
  type CrmWebhookResponse,
  crm,
} from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { pruneCrmWebhookEvents } from "../../src/modules/webhooks/maintenance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Independent audit evidence (v0.1.5 baseline = v0.1.4).
 *
 * Each test asserts the CURRENT behaviour behind an audit finding, so a
 * passing test is the reproduction. When a finding is remediated, its test
 * must be inverted to assert the corrected behaviour.
 */

const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};
const typed = () =>
  betterAuth({ plugins: [crm({ activities: true, notes: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

const PII = {
  firstName: "Erika",
  lastName: "Mustermann",
  email: "erika@example.com",
  phone: "+49 30 1234567",
};

async function setup() {
  const requests: CrmWebhookRequest[] = [];
  let respond: () => CrmWebhookResponse = () => ({ status: 500 });
  const pluginOptions = {
    activities: true,
    notes: true,
    scope,
    authorize: () => true,
    webhooks: {
      outbox: "best-effort" as const,
      retry: { maxAttempts: 1 },
      transport: async (request: CrmWebhookRequest) => {
        requests.push(request);
        return respond();
      },
    },
  };
  const world = await createCrmWorld<Auth>("memory" as never, crm(pluginOptions as never));
  const owner = await world.signUp("owner@example.com");
  const context = await (world.auth as unknown as { $context: Promise<{ secret: string }> })
    .$context;
  const resolved = resolveCrmOptions(pluginOptions as never);
  const dispatch = () =>
    dispatchCrmWebhooks({ adapter: world.db, options: resolved, authSecret: context.secret }, {});
  return {
    world,
    api: world.auth.api,
    headers: owner.headers,
    requests,
    setRespond: (fn: () => CrmWebhookResponse) => {
      respond = fn;
    },
    dispatch,
  };
}

// Inverted by IMP-02 (R-01): the test now asserts the corrected behaviour.
describe("AUD-015-P01 (inverted, IMP-02): erased contact PII is removed from the outbox and never re-sent", () => {
  it("redacts a deleted contact's name/email/phone and refuses a retry", async () => {
    const t = await setup();
    const { webhook } = await t.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });

    // Receiver is down: the single attempt fails -> dead letter.
    await t.dispatch();
    expect(t.requests).toHaveLength(1);

    // Data subject requests erasure; the contact is deleted through the API.
    await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });
    expect(
      await t.world.db.findMany({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      }),
    ).toHaveLength(0);

    // The outbox no longer holds the PII, only the erasure marker.
    const outbox = await t.world.db.findMany<{ payload: unknown }>({ model: CRM_MODELS.outbox });
    for (const value of Object.values(PII)) expect(JSON.stringify(outbox)).not.toContain(value);
    expect(JSON.stringify(outbox)).toContain(`\\"erased\\":true`);

    // Default prune (failed rows are retained): still no PII.
    await pruneCrmWebhookEvents({ adapter: t.world.db }, { olderThanSeconds: 0 });
    const after = await t.world.db.findMany({ model: CRM_MODELS.outbox });
    for (const value of Object.values(PII)) expect(JSON.stringify(after)).not.toContain(value);

    // An operator retry of the failed delivery is refused; nothing is sent.
    const { items } = await t.api.crmListWebhookDeliveries({
      query: { webhookId: webhook.id, status: "failed" },
      headers: t.headers,
    });
    t.setRespond(() => ({ status: 200 }));
    expect(
      await rejection(
        t.api.crmRetryWebhookDelivery({
          body: { deliveryId: (items[0] as { id: string }).id },
          headers: t.headers,
        }),
      ),
    ).toEqual({ status: "CONFLICT", code: "WEBHOOK_EVENT_ERASED" });
    await t.dispatch();
    expect(t.requests).toHaveLength(1);
  });
});

// Renamed by DX for IMP-05-F1 (AUD-015-P02, D-43): documented behaviour of
// `crmDeleteContact`, not a gap; `crmEraseContact` handles the records
// (IMP-05). Assertions unchanged.
describe("crmDeleteContact documented behaviour (AUD-015-P02): activity records are detached and keep their text", () => {
  it("keeps title/description and clears contactId, so the record can no longer be found by subject", async () => {
    const t = await setup();
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
    const activity = await t.api.crmCreateActivity({
      body: {
        type: "call",
        title: "Call with Erika Mustermann",
        description: "Discussed her health insurance situation",
        contactId: contact.id,
      },
      headers: t.headers,
    });
    const note = await t.api.crmCreateNote({
      body: { content: "Erika prefers calls after 6pm", contactId: contact.id },
      headers: t.headers,
    });

    await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });

    // Notes cascade (deleted) ...
    expect(
      await t.world.db.findMany({
        model: CRM_MODELS.note,
        where: [{ field: "id", value: note.id }],
      }),
    ).toHaveLength(0);
    // ... but the activity record with free-text PII remains, with its link cleared.
    const [kept] = await t.world.db.findMany<{
      contactId: string | null;
      title: string;
      description: string;
    }>({
      model: CRM_MODELS.activityRecord,
      where: [{ field: "id", value: activity.id }],
    });
    expect(kept).toMatchObject({ contactId: null, title: "Call with Erika Mustermann" });
  });
});
