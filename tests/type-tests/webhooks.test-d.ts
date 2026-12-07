import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import type {
  CrmEventEnvelope,
  CrmEventHandler,
  CrmEventMetadata,
  CrmPage,
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWebhookDeliveryStatus,
  CrmWebhookDispatchResult,
  CrmWebhookTestResult,
  CrmWebhookWithSecret,
} from "../../src";
import { crm } from "../../src";
import { crmClient } from "../../src/client";

const headers = new Headers();

describe("webhook endpoint types", () => {
  it("exist with `webhooks: true` or an options object", async () => {
    const auth = betterAuth({ plugins: [crm({ tags: true, webhooks: true })] });
    const created = await auth.api.crmCreateWebhook({
      body: { url: "https://x.example.com", events: ["tag.created"] },
      headers,
    });
    expectTypeOf(created).toEqualTypeOf<CrmWebhookWithSecret>();
    expectTypeOf(created.webhook).toEqualTypeOf<CrmWebhook>();
    expectTypeOf<"secret" extends keyof CrmWebhook ? true : false>().toEqualTypeOf<false>();
    expectTypeOf(await auth.api.crmListWebhooks({ query: {}, headers })).toEqualTypeOf<
      CrmPage<CrmWebhook>
    >();
    expectTypeOf(
      await auth.api.crmListWebhookDeliveries({ query: { webhookId: "w" }, headers }),
    ).toEqualTypeOf<CrmPage<CrmWebhookDelivery>>();
    expectTypeOf(
      await auth.api.crmTestWebhook({ body: { webhookId: "w" }, headers }),
    ).toEqualTypeOf<CrmWebhookTestResult>();
    expectTypeOf(
      await auth.api.crmDispatchWebhooks({ body: { limit: 10 } }),
    ).toEqualTypeOf<CrmWebhookDispatchResult>();
    expectTypeOf<CrmWebhookDelivery["status"]>().toEqualTypeOf<CrmWebhookDeliveryStatus>();

    // @ts-expect-error unknown event
    auth.api.crmCreateWebhook({ body: { url: "https://x", events: ["nope.created"] }, headers });

    const withOptions = betterAuth({
      plugins: [crm({ webhooks: { outbox: "best-effort", timeoutMs: 5000 } })],
    });
    expectTypeOf(withOptions.api.crmCreateWebhook).toBeFunction();
    expectTypeOf(auth.$Infer.CrmWebhook).toEqualTypeOf<CrmWebhook>();
  });

  it("are absent without webhooks", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateWebhook" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    const off = betterAuth({ plugins: [crm({ webhooks: false })] });
    expectTypeOf<
      "crmDispatchWebhooks" extends keyof typeof off.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmPruneWebhookEvents" | "crmGetWebhookStats" extends keyof typeof off.api ? true : false
    >().toEqualTypeOf<false>();
  });

  it("are exposed on the client with { webhooks: true }, without the dispatcher", () => {
    const client = createAuthClient({
      plugins: [crmClient<Record<never, never>, { webhooks: true }>()],
    });
    expectTypeOf(client.crm.webhook.create).toBeFunction();
    expectTypeOf(client.crm.webhook.deliveries).toBeFunction();
    expectTypeOf(client.crm.webhook.delivery.retry).toBeFunction();
    expectTypeOf(client.crm.webhook.rotateSecret).toBeFunction();
    expectTypeOf<
      "dispatch" extends keyof typeof client.crm.webhook ? true : false
    >().toEqualTypeOf<false>();
    // Server-only maintenance has no client method under any name.
    expectTypeOf<
      Extract<keyof typeof client.crm.webhook, "prune" | "stats" | "pruneEvents" | "getStats">
    >().toEqualTypeOf<never>();
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<
      "webhook" extends keyof typeof defaults.crm ? true : false
    >().toEqualTypeOf<false>();
  });
});

describe("event metadata types", () => {
  it("passes metadata as an optional second handler argument", () => {
    crm({
      tags: true,
      events: {
        "tag.created": (payload) => {
          expectTypeOf(payload.tag.name).toBeString();
        },
        "tag.deleted": (payload, meta) => {
          expectTypeOf(payload.tagId).toBeString();
          expectTypeOf(meta).toEqualTypeOf<CrmEventMetadata<"tag.deleted">>();
          expectTypeOf(meta.id).toBeString();
          expectTypeOf(meta.createdAt).toEqualTypeOf<Date>();
        },
      },
    });
    expectTypeOf<CrmEventHandler<Record<never, never>, "tag.created">>().toBeFunction();
  });

  it("types the serialized envelope per event", () => {
    const envelope = {} as CrmEventEnvelope;
    if (envelope.type === "tag.created") {
      expectTypeOf(envelope.data.tag.createdAt).toEqualTypeOf<string>();
      expectTypeOf(envelope.createdAt).toEqualTypeOf<string>();
    }
  });
});

describe("contact.deleted reason (IMP-04, Q-03 D)", () => {
  it('is an optional literal "erasure" in the payload and the envelope', () => {
    type Deleted = Extract<CrmEventEnvelope, { type: "contact.deleted" }>["data"];
    expectTypeOf<Deleted>().toEqualTypeOf<{
      contactId: string;
      scopeId: string;
      reason?: "erasure";
    }>();
    // A 0.1.4-shaped payload (no reason) is still valid.
    expectTypeOf({ contactId: "c", scopeId: "s" }).toExtend<Deleted>();
    // @ts-expect-error: no other reason value exists.
    const other: Deleted = { contactId: "c", scopeId: "s", reason: "delete" };
    void other;
  });
});
