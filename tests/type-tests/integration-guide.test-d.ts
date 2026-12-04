import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expectTypeOf, it } from "vitest";
import {
  CRM_WEBHOOK_HEADERS,
  type CrmWebhookPruneResult,
  type CrmWebhookStats,
  crm,
  verifyCrmWebhookSignature,
} from "../../src";

/**
 * The examples of docs/guides/integration.md, verbatim between the markers,
 * so the documentation cannot drift from the types.
 */

declare const analytics: { track: (event: string, data: object) => Promise<void> };
declare function notifySales(input: {
  dealId: string;
  from: string;
  to: string;
  scopeId: string;
}): Promise<void>;
declare function alreadyProcessed(eventId: string): Promise<boolean>;
declare function markProcessed(eventId: string): Promise<void>;
declare function handle(type: string, data: unknown): Promise<void>;

const auth = betterAuth({
  plugins: [crm({ tags: true, webhooks: true, authorize: () => true })],
});

describe("integration guide examples", () => {
  it("normalize an email address", () => {
    crm({
      hooks: {
        contact: {
          beforeCreate: ({ input }) => ({ ...input, email: input.email?.trim().toLowerCase() }),
          // `email` is `null` when the update clears it: only normalize strings.
          beforeUpdate: ({ input }) =>
            typeof input.email === "string"
              ? { ...input, email: input.email.trim().toLowerCase() }
              : undefined,
        },
      },
    });
  });

  it("prevent deleting a won deal", () => {
    crm({
      deals: true,
      lifecycle: {
        models: { deal: { stages: ["open", { id: "won", outcome: "won" }] } },
      },
      hooks: {
        deal: {
          beforeDelete: ({ deal }) => {
            if (deal.status === "won") {
              throw APIError.from("FORBIDDEN", {
                code: "DEAL_LOCKED",
                message: "Won deals cannot be deleted",
              });
            }
          },
        },
      },
    });
  });

  it("react to a stage transition", () => {
    crm({
      deals: true,
      lifecycle: {
        models: {
          deal: { stages: ["open", "proposal", { id: "won", outcome: "won" }] },
        },
      },
      hooks: {
        deal: {
          beforeMoveStage: ({ deal, to }) => {
            if (to === "won" && deal.amount === null) {
              throw APIError.from("BAD_REQUEST", {
                code: "AMOUNT_REQUIRED",
                message: "Set an amount before winning a deal",
              });
            }
          },
          afterMoveStage: async ({ deal, from, to, ctx }) => {
            await notifySales({ dealId: deal.id, from, to, scopeId: ctx.scopeId });
          },
        },
      },
    });
  });

  it("subscribe to an event", () => {
    crm({
      deals: true,
      lifecycle: {
        models: { deal: { stages: ["open", { id: "won", outcome: "won" }] } },
      },
      events: {
        "deal.won": async ({ deal }, meta) => {
          await analytics.track("deal_won", { dealId: deal.id, eventId: meta.id });
        },
      },
    });
  });

  it("verify a webhook signature", () => {
    // Read once at startup: a missing or empty secret is a configuration error.
    function requiredSecret(name: string): string {
      const value = process.env[name];
      if (!value) throw new Error(`${name} is missing or empty`);
      return value;
    }
    const webhookSecret = requiredSecret("CRM_WEBHOOK_SECRET");

    async function receive(request: Request): Promise<Response> {
      const body = await request.text();
      const valid = await verifyCrmWebhookSignature({
        secret: webhookSecret,
        body,
        timestamp: request.headers.get(CRM_WEBHOOK_HEADERS.timestamp),
        signature: request.headers.get(CRM_WEBHOOK_HEADERS.signature),
      });
      if (!valid) return new Response("invalid signature", { status: 401 });

      const eventId = request.headers.get(CRM_WEBHOOK_HEADERS.eventId) ?? "";
      if (await alreadyProcessed(eventId)) return new Response(null, { status: 204 });
      const envelope = JSON.parse(body) as { type: string; data: unknown };
      await handle(envelope.type, envelope.data);
      await markProcessed(eventId);
      return new Response(null, { status: 204 });
    }
    expectTypeOf(receive).returns.resolves.toEqualTypeOf<Response>();
  });

  it("dispatch pending deliveries and prune", () => {
    async function dispatchJob(): Promise<void> {
      const result = await auth.api.crmDispatchWebhooks({ body: { limit: 100, concurrency: 10 } });
      if (result.deliveries.failed > 0) {
        console.warn(`${result.deliveries.failed} webhook deliveries failed`);
      }
    }

    async function pruneJob(): Promise<void> {
      // Old succeeded deliveries and their events; never pending rows.
      let cursor: string | undefined;
      let more = true;
      while (more) {
        const pruned = await auth.api.crmPruneWebhookEvents({
          body: { olderThanSeconds: 30 * 86_400, limit: 500, cursor },
        });
        cursor = pruned.cursor ?? undefined;
        more = pruned.hasMore;
      }
    }
    expectTypeOf(dispatchJob).toBeFunction();
    expectTypeOf(pruneJob).toBeFunction();
  });

  it("handle failed deliveries", () => {
    async function reportFailures(): Promise<void> {
      const stats = await auth.api.crmGetWebhookStats({ body: {} });
      for (const failure of stats.recentFailures) {
        console.warn(
          `delivery ${failure.deliveryId} of ${failure.event} failed after ` +
            `${failure.attempts} attempts: ${failure.lastError ?? "unknown error"}`,
        );
      }
    }

    async function retryFailed(headers: Headers, webhookId: string): Promise<void> {
      const failed = await auth.api.crmListWebhookDeliveries({
        query: { webhookId, status: "failed" },
        headers,
      });
      for (const delivery of failed.items) {
        await auth.api.crmRetryWebhookDelivery({ body: { deliveryId: delivery.id }, headers });
      }
    }
    expectTypeOf(reportFailures).toBeFunction();
    expectTypeOf(retryFailed).toBeFunction();
  });

  it("README: lifecycle hooks", () => {
    crm({
      deals: true,
      lifecycle: { models: { deal: { stages: ["open", { id: "won", outcome: "won" }] } } },
      hooks: {
        contact: {
          beforeCreate: ({ input }) => ({ ...input, email: input.email?.toLowerCase() }),
          afterCreate: async ({ contact, ctx }) => {
            await analytics.track("contact_created", { id: contact.id, scope: ctx.scopeId });
          },
        },
        deal: {
          beforeDelete: ({ deal }) => {
            if (deal.status === "won") {
              throw APIError.from("FORBIDDEN", { code: "DEAL_LOCKED", message: "Won deals stay" });
            }
          },
          afterMoveStage: async ({ deal, from, to }) => {
            await analytics.track("deal_moved", { id: deal.id, from, to });
          },
        },
      },
    });
  });

  it("types the maintenance endpoints", async () => {
    expectTypeOf(
      await auth.api.crmPruneWebhookEvents({ body: {} }),
    ).toEqualTypeOf<CrmWebhookPruneResult>();
    expectTypeOf(await auth.api.crmGetWebhookStats({ body: {} })).toEqualTypeOf<CrmWebhookStats>();
  });
});
