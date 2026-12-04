import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import type * as z from "zod";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { PipelineStagePair } from "../../core/lifecycle/types";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { queryInputSchema } from "../../core/query/schema";
import {
  createDeal,
  deleteDeal,
  getDeal,
  linkDealContact,
  listContactDeals,
  listDealContacts,
  listDeals,
  moveDealStage,
  queryDeals,
  unlinkDealContact,
  updateDeal,
} from "./service";
import type {
  CreateDealInput,
  CrmDeal,
  CrmDealContact,
  ListDealsInput,
  MoveDealStageInput,
} from "./types";
import {
  createDealInputSchema,
  deleteDealInputSchema,
  getDealInputSchema,
  linkDealContactInputSchema,
  listContactDealsInputSchema,
  listDealContactsInputSchema,
  listDealsInputSchema,
  moveDealStageInputSchema,
  unlinkDealContactInputSchema,
  updateDealInputSchema,
} from "./validation";

/**
 * Deal endpoints — **HTTP** (session + server-resolved CRM scope +
 * `authorize` policy), also callable from server code through `auth.api.*`
 * with the caller's `headers`. Registered when deals are enabled (which
 * requires at least one pipeline). Handlers are thin: validated input →
 * `crmSessionAccess` → service.
 *
 * The Zod schemas are built at runtime from configuration, so TypeScript
 * cannot derive the literal stage unions from them. The static input types
 * are therefore attached with one documented assertion per schema; type
 * tests (tests/type-tests/deals.test-d.ts) and integration tests guard that
 * the runtime schema and the static type agree.
 */
export function createDealEndpoints<M>(options: ResolvedCrmOptions) {
  type Deal = CrmDeal<PipelineStagePair<M>>;
  // Zod v4: ZodType<Output, Input>. Input must be set too — Better Auth
  // derives the `body` parameter type from the schema's *input* type.
  const createBody = createDealInputSchema(options.lifecycle) as unknown as z.ZodType<
    Omit<CreateDealInput<M>, "expectedCloseDate"> & { expectedCloseDate?: Date },
    CreateDealInput<M>
  >;
  const moveBody = moveDealStageInputSchema(options.lifecycle) as unknown as z.ZodType<
    MoveDealStageInput<M>,
    MoveDealStageInput<M>
  >;
  const listQuery = listDealsInputSchema(options.lifecycle) as unknown as z.ZodType<
    Omit<ListDealsInput<M>, "limit" | "createdAfter" | "createdBefore"> & {
      limit?: number;
      createdAfter?: Date;
      createdBefore?: Date;
    },
    ListDealsInput<M>
  >;

  return {
    crmCreateDeal: createAuthEndpoint(
      crmPath("/deal/create"),
      { method: "POST", body: createBody, use: [sessionMiddleware] },
      async (ctx): Promise<Deal> => {
        const deal = await createDeal(await crmSessionAccess(ctx, options), ctx.body);
        return deal as Deal;
      },
    ),
    crmGetDeal: createAuthEndpoint(
      crmPath("/deal/get"),
      { method: "GET", query: getDealInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Deal> => {
        const deal = await getDeal(await crmSessionAccess(ctx, options), ctx.query);
        return deal as Deal;
      },
    ),
    crmListDeals: createAuthEndpoint(
      crmPath("/deal/list"),
      { method: "GET", query: listQuery, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Deal>> => {
        const page = await listDeals(await crmSessionAccess(ctx, options), ctx.query);
        return page as CrmPage<Deal>;
      },
    ),
    /** Query model (ADR 0033): a validated filter over fields and custom attributes. */
    crmQueryDeals: createAuthEndpoint(
      crmPath("/deal/query"),
      { method: "POST", body: queryInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Deal>> => {
        const page = await queryDeals(await crmSessionAccess(ctx, options), ctx.body);
        return page as CrmPage<Deal>;
      },
    ),
    crmUpdateDeal: createAuthEndpoint(
      crmPath("/deal/update"),
      { method: "POST", body: updateDealInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Deal> => {
        const deal = await updateDeal(await crmSessionAccess(ctx, options), ctx.body);
        return deal as Deal;
      },
    ),
    crmMoveDealStage: createAuthEndpoint(
      crmPath("/deal/move-stage"),
      { method: "POST", body: moveBody, use: [sessionMiddleware] },
      async (ctx): Promise<Deal> => {
        const deal = await moveDealStage(await crmSessionAccess(ctx, options), ctx.body);
        return deal as Deal;
      },
    ),
    crmDeleteDeal: createAuthEndpoint(
      crmPath("/deal/delete"),
      { method: "POST", body: deleteDealInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteDeal(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmLinkDealContact: createAuthEndpoint(
      crmPath("/deal/link-contact"),
      { method: "POST", body: linkDealContactInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmDealContact> =>
        linkDealContact(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmUnlinkDealContact: createAuthEndpoint(
      crmPath("/deal/unlink-contact"),
      { method: "POST", body: unlinkDealContactInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        unlinkDealContact(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmListDealContacts: createAuthEndpoint(
      crmPath("/deal/contacts"),
      { method: "GET", query: listDealContactsInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmDealContact>> =>
        listDealContacts(await crmSessionAccess(ctx, options), ctx.query),
    ),
  };
}

export type CrmDealEndpoints<M> = ReturnType<typeof createDealEndpoints<M>>;

/**
 * The reverse of `crmListDealContacts`: the deal links of one contact.
 * Registered only when **both** the contacts and the deals modules are
 * enabled (the plugin spreads it in, and `CrmEndpoints` encodes the same
 * rule). Its path lives under the contact resource, so the client exposes it
 * as `authClient.crm.contact.deals`.
 */
export function createContactDealEndpoints(options: ResolvedCrmOptions) {
  return {
    crmListContactDeals: createAuthEndpoint(
      crmPath("/contact/deals"),
      { method: "GET", query: listContactDealsInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmDealContact>> =>
        listContactDeals(await crmSessionAccess(ctx, options), ctx.query),
    ),
  };
}

export type CrmContactDealEndpoints = ReturnType<typeof createContactDealEndpoints>;
