import { createAuthEndpoint } from "better-auth/api";
import type * as z from "zod";
import { crmTrustedAccess } from "../../core/access";
import { SERVER_ONLY_METADATA } from "../../core/compat";
import type { PipelineStagePair } from "../../core/lifecycle/types";
import type { ResolvedCrmOptions } from "../../core/options";
import { createDeal, moveDealStage } from "./service";
import type { CreateDealInput, CrmDeal, MoveDealStageInput } from "./types";
import { createDealInputSchema, moveDealStageInputSchema } from "./validation";

/**
 * Deal endpoints — **server-only** in this phase (callable through `auth.api`
 * from trusted code; no HTTP route, no client action). HTTP variants with
 * session + `authorize` come with the deal read/list endpoints. Trusted
 * callers name the CRM scope with `scopeId` (see `crmTrustedAccess`).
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
    CreateDealInput<M>,
    CreateDealInput<M>
  >;
  const moveBody = moveDealStageInputSchema(options.lifecycle) as unknown as z.ZodType<
    MoveDealStageInput<M>,
    MoveDealStageInput<M>
  >;

  return {
    crmCreateDeal: createAuthEndpoint(
      { method: "POST", body: createBody, metadata: SERVER_ONLY_METADATA },
      async (ctx): Promise<Deal> => {
        const { scopeId, ...data } = ctx.body;
        const deal = await createDeal(crmTrustedAccess(ctx, options, scopeId), data);
        return deal as Deal;
      },
    ),
    crmMoveDealStage: createAuthEndpoint(
      { method: "POST", body: moveBody, metadata: SERVER_ONLY_METADATA },
      async (ctx): Promise<Deal> => {
        const { scopeId, ...data } = ctx.body;
        const deal = await moveDealStage(crmTrustedAccess(ctx, options, scopeId), data);
        return deal as Deal;
      },
    ),
  };
}

export type CrmDealEndpoints<M> = ReturnType<typeof createDealEndpoints<M>>;
