import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import * as z from "zod";
import {
  assertCrmReference,
  assertCrmRelationshipAbsent,
  authorizeCrmAction,
  crmSessionAccess,
  crmTrustedAccess,
  findCrmRecord,
  findCrmSubjectRecord,
} from "../../src/core/access";
import { SERVER_ONLY_METADATA } from "../../src/core/compat";
import { crmListWhere, findCrmPage } from "../../src/core/listing";
import type { CrmOptions } from "../../src/core/options";
import { resolveCrmOptions } from "../../src/core/options";
import { CRM_MODELS } from "../../src/core/schema";
import { idSchema, paginationSchema } from "../../src/validation/primitives";

/**
 * Test-only plugin with endpoints shaped exactly like future CRM endpoints,
 * built on the access / listing foundation. It lets the foundation be tested
 * through real Better Auth routing, sessions and adapters without shipping
 * any CRUD endpoint.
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
          const access = crmSessionAccess(ctx, options);
          return findCrmRecord(access, { type: "deal", id: ctx.query.dealId, action: "deal:read" });
        },
      ),
      probeGetContact: createAuthEndpoint(
        "/probe/contact/get",
        { method: "GET", query: z.object({ userId: idSchema }), use: [sessionMiddleware] },
        async (ctx) => {
          const access = crmSessionAccess(ctx, options);
          return findCrmSubjectRecord(access, {
            subject: { userId: ctx.query.userId },
            action: "contact:read",
          });
        },
      ),
      probeListDeals: createAuthEndpoint(
        "/probe/deal/list",
        {
          method: "GET",
          query: paginationSchema.extend({
            organizationId: idSchema.optional(),
            stage: z.string().min(1).max(100).optional(),
          }),
          use: [sessionMiddleware],
        },
        async (ctx) => {
          const access = crmSessionAccess(ctx, options);
          const { organizationId, stage, limit, cursor } = ctx.query;
          await authorizeCrmAction(access, {
            action: "deal:list",
            subject: organizationId ? { organizationId } : undefined,
          });
          let scope: { field: string; value: string }[] = [];
          if (organizationId) {
            const account = await ctx.context.adapter.findOne<{ id: string }>({
              model: CRM_MODELS.account,
              where: [{ field: "organizationId", value: organizationId }],
            });
            if (!account) return { items: [], nextCursor: null };
            scope = [{ field: "accountId", value: account.id }];
          }
          return findCrmPage(ctx.context.adapter, {
            model: CRM_MODELS.deal,
            where: crmListWhere(scope, { stage }),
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
          const access = crmSessionAccess(ctx, options);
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
          crmSessionAccess(ctx, options);
          return { reached: true };
        },
      ),
      probeTrustedGetDeal: createAuthEndpoint(
        { method: "POST", body: z.object({ dealId: idSchema }), metadata: SERVER_ONLY_METADATA },
        async (ctx) => {
          const access = crmTrustedAccess(ctx, options);
          return findCrmRecord(access, { type: "deal", id: ctx.body.dealId, action: "deal:read" });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
