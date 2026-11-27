import * as z from "zod";
import type { ResolvedLifecycle } from "../../core/lifecycle/configuration";
import { stageSchema } from "../../core/lifecycle/validation";
import { idSchema } from "../../validation/primitives";

export const dealNameSchema = z.string().trim().min(1).max(200);
/** Integer minor units; avoids floating-point money across adapters. */
export const dealAmountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const currencySchema = z.string().regex(/^[A-Z]{3}$/, "Expected an ISO 4217 code");

const dealFields = {
  scopeId: idSchema.optional(),
  name: dealNameSchema,
  amount: dealAmountSchema.optional(),
  currency: currencySchema.optional(),
  expectedCloseDate: z.coerce.date().optional(),
  description: z.string().max(10_000).optional(),
  ownerUserId: idSchema.optional(),
};

function requirePipelines(lifecycle: ResolvedLifecycle): [string, ...string[]] {
  const [first, ...rest] = lifecycle.pipelines;
  if (!first) throw new Error("deal validation requires at least one pipeline");
  return [first, ...rest];
}

/**
 * Runtime schema for deal creation. One object per pipeline with that
 * pipeline's stages; `pipeline` is optional when only one exists. The static
 * type (`CreateDealInput<M>`) is attached by the endpoint factory.
 */
export function createDealInputSchema(lifecycle: ResolvedLifecycle) {
  const pipelines = requirePipelines(lifecycle);
  const variants = pipelines.map((key) => {
    const model = lifecycle.models[key];
    if (!model) throw new Error(`unknown pipeline ${key}`);
    const pipeline = pipelines.length === 1 ? z.literal(key).optional() : z.literal(key);
    return z.object({ ...dealFields, pipeline, stage: stageSchema(model).optional() });
  });
  const [first, ...rest] = variants;
  if (!first) throw new Error("unreachable");
  return rest.length === 0 ? first : z.union([first, ...rest]);
}

/** Runtime schema for stage moves; pipeline/stage pairing is checked by the service. */
export function moveDealStageInputSchema(lifecycle: ResolvedLifecycle) {
  const pipelines = requirePipelines(lifecycle);
  const allStages = [
    ...new Set(pipelines.flatMap((key) => lifecycle.models[key]?.stageIds ?? [])),
  ] as [string, ...string[]];
  return z.object({
    scopeId: idSchema.optional(),
    dealId: idSchema,
    pipeline: z.enum(pipelines).optional(),
    stage: z.enum(allStages),
  });
}
