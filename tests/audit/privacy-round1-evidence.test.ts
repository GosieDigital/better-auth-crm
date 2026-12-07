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
import { createCrmWorld } from "../helpers/world";

/**
 * Independent audit evidence, round 1 (Mission 001). Same convention as
 * round 0: each test asserts the CURRENT v0.1.4 behaviour behind a finding,
 * so a passing test is the reproduction. Invert a test when its finding is
 * remediated.
 */

const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const typed = () =>
  betterAuth({ plugins: [crm({ activities: true, deals: true, lifecycle, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

const PII = { firstName: "Erika", lastName: "Mustermann", email: "erika@example.com" };

async function setup(maxAttempts = 5) {
  const requests: CrmWebhookRequest[] = [];
  let respond: () => CrmWebhookResponse = () => ({ status: 503 });
  const pluginOptions = {
    activities: true,
    deals: true,
    lifecycle,
    scope,
    authorize: () => true,
    webhooks: {
      outbox: "best-effort" as const,
      retry: { maxAttempts, initialDelayMs: 1000, maxDelayMs: 1000 },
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
  const dispatch = (atMs = 0) =>
    dispatchCrmWebhooks(
      {
        adapter: world.db,
        options: resolved,
        authSecret: context.secret,
        now: () => new Date(Date.now() + atMs),
      },
      {},
    );
  return {
    world,
    owner,
    api: world.auth.api,
    headers: owner.headers,
    requests,
    setRespond: (fn: () => CrmWebhookResponse) => {
      respond = fn;
    },
    dispatch,
  };
}

// Inverted by IMP-02 (R-01): the tests now assert the corrected behaviour.
describe("AUD-015-P01 (extended, inverted, IMP-02): erased PII is never re-sent automatically", () => {
  it("an automatic retry no longer delivers the contact.created payload after the contact was deleted", async () => {
    const t = await setup(5);
    await t.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
    await t.dispatch(); // receiver down: delivery is "retrying", not failed
    await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });

    t.setRespond(() => ({ status: 200 }));
    await t.dispatch(60_000); // the next scheduled run, no manual retry
    expect(t.requests).toHaveLength(1);
    const [delivery] = await t.world.db.findMany<{ status: string; lastError: string }>({
      model: CRM_MODELS.webhookDelivery,
    });
    expect(delivery).toMatchObject({ status: "canceled", lastError: "subject erased" });
  });

  it("an event still queued at deletion time is not delivered after the deletion", async () => {
    const t = await setup(5);
    t.setRespond(() => ({ status: 200 }));
    await t.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
    await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });
    await t.dispatch();
    expect(t.requests).toHaveLength(0);
    expect(await t.world.db.findMany({ model: CRM_MODELS.webhookDelivery })).toHaveLength(0);
  });
});

describe("AUD-015-P05: deal timeline entries keep a deleted contact's id", () => {
  it("crm.deal.contact_linked still references the contact after crmDeleteContact", async () => {
    const t = await setup();
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
    const deal = await t.api.crmCreateDeal({
      body: { pipeline: "deal", name: "Rollout" },
      headers: t.headers,
    });
    await t.api.crmLinkDealContact({
      body: { dealId: deal.id, contactId: contact.id },
      headers: t.headers,
    });
    await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });
    const entries = await t.world.db.findMany<{ type: string; properties: unknown }>({
      model: CRM_MODELS.activity,
      where: [{ field: "dealId", value: deal.id }],
    });
    expect(JSON.stringify(entries)).toContain(contact.id);
  });
});

describe("AUD-015-P06: timeline entries keep a deleted Better Auth user's id (H-4)", () => {
  it("crm.contact.owner_changed keeps the user id in properties after user deletion", async () => {
    const t = await setup();
    const operator = await t.world.signUp("operator@example.com");
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
    await t.api.crmUpdateContact({
      body: { contactId: contact.id, ownerUserId: operator.id },
      headers: t.headers,
    } as never);
    await t.world.deleteUser(operator.id);
    const [row] = await t.world.db.findMany<{ ownerUserId: string | null }>({
      model: CRM_MODELS.contact,
      where: [{ field: "id", value: contact.id }],
    });
    expect(row?.ownerUserId).toBeNull(); // the declared FK is cleared ...
    const entries = await t.world.db.findMany({
      model: CRM_MODELS.activity,
      where: [{ field: "contactId", value: contact.id }],
    });
    expect(JSON.stringify(entries)).toContain(operator.id); // ... the JSON copy is not
  });
});

describe("Verified (no finding): a deleted webhook's payloads are removed by a default prune", () => {
  it("outbox rows outlive crmDeleteWebhook, but a default prune deletes them (no delivery references them)", async () => {
    const t = await setup(1);
    const { webhook } = await t.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers: t.headers,
    });
    await t.api.crmCreateContact({ body: PII, headers: t.headers });
    await t.dispatch(); // fails -> dead letter
    await t.api.crmDeleteWebhook({ body: { webhookId: webhook.id }, headers: t.headers });
    expect(await t.world.db.findMany({ model: CRM_MODELS.webhookDelivery })).toHaveLength(0);
    expect(JSON.stringify(await t.world.db.findMany({ model: CRM_MODELS.outbox }))).toContain(
      "erika@example.com",
    );
    await pruneCrmWebhookEvents({ adapter: t.world.db }, { olderThanSeconds: 0 });
    expect(await t.world.db.findMany({ model: CRM_MODELS.outbox })).toHaveLength(0);
  });
});

// Inverted by IMP-02 (R-01): crmDeleteContact itself removes the payload.
describe("AUD-015-P08 (inverted, IMP-02): deleting the contact removes a retrying event's payload", () => {
  it("after crmDeleteContact no outbox row holds the PII of a retrying delivery, before or after prune", async () => {
    const t = await setup(5);
    await t.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({ body: PII, headers: t.headers });
    await t.dispatch(); // receiver down: delivery "pending" with a retry scheduled
    await t.api.crmDeleteContact({ body: { contactId: contact.id }, headers: t.headers });
    expect(JSON.stringify(await t.world.db.findMany({ model: CRM_MODELS.outbox }))).not.toContain(
      "erika@example.com",
    );
    // The retrying delivery was canceled, so prune with includeFailed now
    // removes the (redacted) row and its delivery entirely.
    await pruneCrmWebhookEvents(
      { adapter: t.world.db },
      { olderThanSeconds: 0, includeFailed: true },
    );
    expect(await t.world.db.findMany({ model: CRM_MODELS.outbox })).toHaveLength(0);
  });
});
