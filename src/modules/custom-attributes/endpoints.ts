import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  createAttribute,
  deleteAttribute,
  getAttribute,
  listAttributes,
  updateAttribute,
} from "./service";
import type { CrmAttributeDefinition } from "./types";
import {
  createAttributeInputSchema,
  deleteAttributeInputSchema,
  getAttributeInputSchema,
  listAttributesInputSchema,
  updateAttributeInputSchema,
} from "./validation";

/**
 * Custom attribute **definition** endpoints (ADR 0033) — HTTP (session +
 * server-resolved CRM scope + `authorize` policy), also callable from server
 * code through `auth.api.*` with the caller's `headers`. Registered only with
 * `customAttributes: true`. Values are written and read through the contact,
 * company and deal endpoints (`attributes`).
 */
export function createAttributeEndpoints(options: ResolvedCrmOptions) {
  return {
    crmCreateAttribute: createAuthEndpoint(
      crmPath("/attribute/create"),
      { method: "POST", body: createAttributeInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmAttributeDefinition> =>
        createAttribute(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmGetAttribute: createAuthEndpoint(
      crmPath("/attribute/get"),
      { method: "GET", query: getAttributeInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmAttributeDefinition> =>
        getAttribute(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListAttributes: createAuthEndpoint(
      crmPath("/attribute/list"),
      { method: "GET", query: listAttributesInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmAttributeDefinition>> =>
        listAttributes(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmUpdateAttribute: createAuthEndpoint(
      crmPath("/attribute/update"),
      { method: "POST", body: updateAttributeInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmAttributeDefinition> =>
        updateAttribute(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmDeleteAttribute: createAuthEndpoint(
      crmPath("/attribute/delete"),
      { method: "POST", body: deleteAttributeInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteAttribute(await crmSessionAccess(ctx, options), ctx.body),
    ),
  };
}

export type CrmAttributeEndpoints = ReturnType<typeof createAttributeEndpoints>;
