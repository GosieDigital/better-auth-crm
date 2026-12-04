import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { crmSessionAccess } from "../../core/access";
import { SERVER_ONLY_METADATA } from "../../core/compat";
import { crmPath } from "../../core/endpoints";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { dispatchCrmWebhooks } from "./dispatcher";
import {
  createWebhook,
  deleteWebhook,
  getWebhook,
  listWebhookDeliveries,
  listWebhooks,
  retryWebhookDelivery,
  rotateWebhookSecret,
  testWebhook,
  updateWebhook,
} from "./service";
import type {
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWebhookDispatchResult,
  CrmWebhookTestResult,
  CrmWebhookWithSecret,
} from "./types";
import {
  createWebhookInputSchema,
  deleteWebhookInputSchema,
  dispatchWebhooksInputSchema,
  getWebhookInputSchema,
  listWebhookDeliveriesInputSchema,
  listWebhooksInputSchema,
  retryWebhookDeliveryInputSchema,
  rotateWebhookSecretInputSchema,
  testWebhookInputSchema,
  updateWebhookInputSchema,
} from "./validation";

/**
 * Webhook endpoints (docs/api/webhooks.md). The management endpoints are
 * HTTP (session + server-resolved CRM scope + `authorize` policy, like every
 * CRM endpoint) and callable from server code through `auth.api.*`.
 * `crmDispatchWebhooks` is server-only: it works across scopes, so it has no
 * HTTP route and is called by the application's background jobs.
 * Registered only with `webhooks` enabled.
 */
export function createWebhookEndpoints(options: ResolvedCrmOptions) {
  return {
    crmCreateWebhook: createAuthEndpoint(
      crmPath("/webhook/create"),
      { method: "POST", body: createWebhookInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmWebhookWithSecret> =>
        createWebhook(await crmSessionAccess(ctx, options), ctx.context.secret, ctx.body),
    ),
    crmGetWebhook: createAuthEndpoint(
      crmPath("/webhook/get"),
      { method: "GET", query: getWebhookInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmWebhook> =>
        getWebhook(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListWebhooks: createAuthEndpoint(
      crmPath("/webhook/list"),
      { method: "GET", query: listWebhooksInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmWebhook>> =>
        listWebhooks(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmUpdateWebhook: createAuthEndpoint(
      crmPath("/webhook/update"),
      { method: "POST", body: updateWebhookInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmWebhook> =>
        updateWebhook(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmDeleteWebhook: createAuthEndpoint(
      crmPath("/webhook/delete"),
      { method: "POST", body: deleteWebhookInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteWebhook(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmRotateWebhookSecret: createAuthEndpoint(
      crmPath("/webhook/rotate-secret"),
      { method: "POST", body: rotateWebhookSecretInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmWebhookWithSecret> =>
        rotateWebhookSecret(await crmSessionAccess(ctx, options), ctx.context.secret, ctx.body),
    ),
    crmTestWebhook: createAuthEndpoint(
      crmPath("/webhook/test"),
      { method: "POST", body: testWebhookInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmWebhookTestResult> =>
        testWebhook(await crmSessionAccess(ctx, options), ctx.context.secret, ctx.body),
    ),
    crmListWebhookDeliveries: createAuthEndpoint(
      crmPath("/webhook/deliveries"),
      { method: "GET", query: listWebhookDeliveriesInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmWebhookDelivery>> =>
        listWebhookDeliveries(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmRetryWebhookDelivery: createAuthEndpoint(
      crmPath("/webhook/delivery/retry"),
      { method: "POST", body: retryWebhookDeliveryInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmWebhookDelivery> =>
        retryWebhookDelivery(await crmSessionAccess(ctx, options), ctx.body),
    ),
    /**
     * Server-only: one dispatcher run over every scope (or `scopeId`).
     * Call it from a scheduler; overlapping runs are safe.
     */
    crmDispatchWebhooks: createAuthEndpoint(
      { method: "POST", body: dispatchWebhooksInputSchema, metadata: SERVER_ONLY_METADATA },
      async (ctx): Promise<CrmWebhookDispatchResult> =>
        dispatchCrmWebhooks(
          {
            adapter: ctx.context.adapter,
            options,
            authSecret: ctx.context.secret,
            logger: ctx.context.logger,
          },
          ctx.body,
        ),
    ),
  };
}

export type CrmWebhookEndpoints = ReturnType<typeof createWebhookEndpoints>;
