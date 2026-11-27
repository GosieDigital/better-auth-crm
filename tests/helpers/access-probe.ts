import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import * as z from "zod";
import {
  assertCrmReference,
  assertCrmRelationshipAbsent,
  authorizeCrmAction,
  crmScopeWhere,
  crmSessionAccess,
  crmTrustedAccess,
  findCrmRecord,
} from "../../src/core/access";
import { SERVER_ONLY_METADATA } from "../../src/core/compat";
import { crmListWhere, findCrmPage } from "../../src/core/listing";
import type { CrmOptions } from "../../src/core/options";
import { resolveCrmOptions } from "../../src/core/options";
import { CRM_MODELS } from "../../src/core/schema";
import { idSchema, paginationSchema } from "../../src/validation/primitives";

/**
 * Test-only plugin with endpoints shaped exactly like future CRM endpoints
 * (deals, accounts), built on the scoped access / listing foundation. It lets
 * the foundation be tested through real Better Auth routing, sessions and
 * adapters without shipping those endpoints.
 */
export function crmAccessProbe(crmOptions: CrmOptions) {
  const options = resolveCrmOptions(crmOptions);
  return {
    id: "crm-access-probe",
    endpoints: {
      probeGetDeal: createAuthEndpoint(
        "/probe/deal/get",
        { method: "GET", query: z.object({ dealId: idSchema }), use: [sessionMiddleware] },
        async (ctx) => {
          const access = await crmSessionAccess(ctx, options);
          return findCrmRecord(access, { type: "deal", id: ctx.query.dealId, action: "deal:read" });
        },
      ),
      probeGetContact: createAuthEndpoint(
        "/probe/contact/get",
        { method: "GET", query: z.object({ contactId: idSchema }), use: [sessionMiddleware] },
        async (ctx) => {
          const access = await crmSessionAccess(ctx, options);
          return findCrmRecord(access, {
            type: "contact",
            id: ctx.query.contactId,
            action: "contact:read",
          });
        },
      ),
      probeListDeals: createAuthEndpoint(
        "/probe/deal/list",
        {
          method: "GET",
          query: paginationSchema.extend({
            accountId: idSchema.optional(),
            stage: z.string().min(1).max(100).optional(),
          }),
          use: [sessionMiddleware],
        },
        async (ctx) => {
          const access = await crmSessionAccess(ctx, options);
          const { accountId, stage, limit, cursor } = ctx.query;
          await authorizeCrmAction(access, { action: "deal:list" });
          return findCrmPage(ctx.context.adapter, {
            model: CRM_MODELS.deal,
            where: crmListWhere(crmScopeWhere(access), { accountId, stage }),
            sortBy: { field: "createdAt", direction: "asc" },
            limit,
            cursor,
          });
        },
      ),
      probeLinkDealContact: createAuthEndpoint(
        "/probe/deal/link-contact",
        {
          method: "POST",
          body: z.object({ dealId: idSchema, contactId: idSchema }),
          use: [sessionMiddleware],
        },
        async (ctx) => {
          const access = await crmSessionAccess(ctx, options);
          const deal = await findCrmRecord(access, {
            type: "deal",
            id: ctx.body.dealId,
            action: "deal:update",
          });
          const contact = await assertCrmReference(access, {
            type: "contact",
            id: ctx.body.contactId,
            action: "contact:read",
          });
          const relation = {
            model: CRM_MODELS.dealContact,
            where: [
              { field: "dealId", value: deal.id },
              { field: "contactId", value: contact.id },
            ],
          };
          await assertCrmRelationshipAbsent(ctx.context.adapter, relation);
          return ctx.context.adapter.create({
            model: CRM_MODELS.dealContact,
            data: { dealId: deal.id, contactId: contact.id },
          });
        },
      ),
      /** Deliberately missing `sessionMiddleware`: the access layer must still refuse. */
      probeNoSessionMiddleware: createAuthEndpoint(
        "/probe/no-session",
        { method: "GET" },
        async (ctx) => {
          await crmSessionAccess(ctx, options);
          return { reached: true };
        },
      ),
      probeTrustedGetDeal: createAuthEndpoint(
        {
          method: "POST",
          body: z.object({ dealId: idSchema, scopeId: idSchema.optional() }),
          metadata: SERVER_ONLY_METADATA,
        },
        async (ctx) => {
          const access = crmTrustedAccess(ctx, options, ctx.body.scopeId);
          return findCrmRecord(access, { type: "deal", id: ctx.body.dealId, action: "deal:read" });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
