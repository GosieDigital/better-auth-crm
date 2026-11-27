import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import type * as z from "zod";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { AccountStageOf } from "../../core/lifecycle/types";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { createAccount, deleteAccount, getAccount, listAccounts, updateAccount } from "./service";
import type {
  CreateAccountInput,
  CrmAccount,
  ListAccountsInput,
  UpdateAccountInput,
} from "./types";
import {
  createAccountInputSchema,
  deleteAccountInputSchema,
  getAccountInputSchema,
  listAccountsInputSchema,
  updateAccountInputSchema,
} from "./validation";

/**
 * Account endpoints — **HTTP** (session + server-resolved CRM scope +
 * `authorize` policy), also callable from server code through `auth.api.*`
 * with the caller's `headers`. Registered only with `accounts: true`.
 * Handlers are thin: validated input → `crmSessionAccess` → service.
 *
 * Lifecycle-dependent schemas are built at runtime, so the static input
 * types are attached with one documented assertion per schema (as for
 * contacts); type tests guard that runtime and static types agree.
 */
export function createAccountEndpoints<M>(options: ResolvedCrmOptions) {
  type Stage = AccountStageOf<M>;
  type Account = CrmAccount<Stage>;
  const lifecycle = options.lifecycle.models.account;

  const createBody = createAccountInputSchema(lifecycle) as unknown as z.ZodType<
    CreateAccountInput<Stage>,
    CreateAccountInput<Stage>
  >;
  const updateBody = updateAccountInputSchema(lifecycle) as unknown as z.ZodType<
    UpdateAccountInput<Stage>,
    UpdateAccountInput<Stage>
  >;
  const listQuery = listAccountsInputSchema(lifecycle) as unknown as z.ZodType<
    Omit<ListAccountsInput<Stage>, "limit" | "createdAfter" | "createdBefore"> & {
      limit?: number;
      createdAfter?: Date;
      createdBefore?: Date;
    },
    ListAccountsInput<Stage>
  >;

  return {
    crmCreateAccount: createAuthEndpoint(
      crmPath("/account/create"),
      { method: "POST", body: createBody, use: [sessionMiddleware] },
      async (ctx): Promise<Account> => {
        const account = await createAccount(await crmSessionAccess(ctx, options), ctx.body);
        return account as Account;
      },
    ),
    crmGetAccount: createAuthEndpoint(
      crmPath("/account/get"),
      { method: "GET", query: getAccountInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Account> => {
        const account = await getAccount(await crmSessionAccess(ctx, options), ctx.query);
        return account as Account;
      },
    ),
    crmListAccounts: createAuthEndpoint(
      crmPath("/account/list"),
      { method: "GET", query: listQuery, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Account>> => {
        const page = await listAccounts(await crmSessionAccess(ctx, options), ctx.query);
        return page as CrmPage<Account>;
      },
    ),
    crmUpdateAccount: createAuthEndpoint(
      crmPath("/account/update"),
      { method: "POST", body: updateBody, use: [sessionMiddleware] },
      async (ctx): Promise<Account> => {
        const account = await updateAccount(await crmSessionAccess(ctx, options), ctx.body);
        return account as Account;
      },
    ),
    crmDeleteAccount: createAuthEndpoint(
      crmPath("/account/delete"),
      { method: "POST", body: deleteAccountInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteAccount(await crmSessionAccess(ctx, options), ctx.body),
    ),
  };
}

export type CrmAccountEndpoints<M> = ReturnType<typeof createAccountEndpoints<M>>;
