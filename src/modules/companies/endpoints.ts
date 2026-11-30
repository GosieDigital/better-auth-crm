import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import type * as z from "zod";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { CompanyStageOf } from "../../core/lifecycle/types";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { queryInputSchema } from "../../core/query/schema";
import {
  createCompany,
  deleteCompany,
  getCompany,
  listCompanies,
  queryCompanies,
  updateCompany,
} from "./service";
import type {
  CreateCompanyInput,
  CrmCompany,
  ListCompaniesInput,
  UpdateCompanyInput,
} from "./types";
import {
  createCompanyInputSchema,
  deleteCompanyInputSchema,
  getCompanyInputSchema,
  listCompaniesInputSchema,
  updateCompanyInputSchema,
} from "./validation";

/**
 * Company endpoints — **HTTP** (session + server-resolved CRM scope +
 * `authorize` policy), also callable from server code through `auth.api.*`
 * with the caller's `headers`. Registered only with `companies: true`.
 * Handlers are thin: validated input → `crmSessionAccess` → service.
 *
 * Lifecycle-dependent schemas are built at runtime, so the static input
 * types are attached with one documented assertion per schema (as for
 * contacts); type tests guard that runtime and static types agree.
 */
export function createCompanyEndpoints<M>(options: ResolvedCrmOptions) {
  type Stage = CompanyStageOf<M>;
  type Company = CrmCompany<Stage>;
  const lifecycle = options.lifecycle.models.company;

  const createBody = createCompanyInputSchema(lifecycle) as unknown as z.ZodType<
    CreateCompanyInput<Stage>,
    CreateCompanyInput<Stage>
  >;
  const updateBody = updateCompanyInputSchema(lifecycle) as unknown as z.ZodType<
    UpdateCompanyInput<Stage>,
    UpdateCompanyInput<Stage>
  >;
  const listQuery = listCompaniesInputSchema(lifecycle) as unknown as z.ZodType<
    Omit<ListCompaniesInput<Stage>, "limit" | "createdAfter" | "createdBefore"> & {
      limit?: number;
      createdAfter?: Date;
      createdBefore?: Date;
    },
    ListCompaniesInput<Stage>
  >;

  return {
    crmCreateCompany: createAuthEndpoint(
      crmPath("/company/create"),
      { method: "POST", body: createBody, use: [sessionMiddleware] },
      async (ctx): Promise<Company> => {
        const company = await createCompany(await crmSessionAccess(ctx, options), ctx.body);
        return company as Company;
      },
    ),
    crmGetCompany: createAuthEndpoint(
      crmPath("/company/get"),
      { method: "GET", query: getCompanyInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Company> => {
        const company = await getCompany(await crmSessionAccess(ctx, options), ctx.query);
        return company as Company;
      },
    ),
    crmListCompanies: createAuthEndpoint(
      crmPath("/company/list"),
      { method: "GET", query: listQuery, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Company>> => {
        const page = await listCompanies(await crmSessionAccess(ctx, options), ctx.query);
        return page as CrmPage<Company>;
      },
    ),
    /** Query model (ADR 0033): a validated filter over fields and custom attributes. */
    crmQueryCompanies: createAuthEndpoint(
      crmPath("/company/query"),
      { method: "POST", body: queryInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Company>> => {
        const page = await queryCompanies(await crmSessionAccess(ctx, options), ctx.body);
        return page as CrmPage<Company>;
      },
    ),
    crmUpdateCompany: createAuthEndpoint(
      crmPath("/company/update"),
      { method: "POST", body: updateBody, use: [sessionMiddleware] },
      async (ctx): Promise<Company> => {
        const company = await updateCompany(await crmSessionAccess(ctx, options), ctx.body);
        return company as Company;
      },
    ),
    crmDeleteCompany: createAuthEndpoint(
      crmPath("/company/delete"),
      { method: "POST", body: deleteCompanyInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteCompany(await crmSessionAccess(ctx, options), ctx.body),
    ),
  };
}

export type CrmCompanyEndpoints<M> = ReturnType<typeof createCompanyEndpoints<M>>;
