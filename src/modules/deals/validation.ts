import * as z from "zod";
import type { ResolvedLifecycle } from "../../core/lifecycle/configuration";
import { stageSchema } from "../../core/lifecycle/validation";
import {
  dateInputSchema,
  idSchema,
  paginationSchema,
  storedDate,
} from "../../validation/primitives";
import { attributesInputSchema } from "../custom-attributes/validation";

export const dealNameSchema = z.string().trim().min(1).max(200);
/**
 * Largest storable deal `amount` (integer minor units): 2,147,483,647, e.g.
 * 21,474,836.47 in a two-decimal currency. Better Auth creates `number`
 * fields as 32-bit `integer` columns on PostgreSQL and MySQL, which reject
 * larger values with a database error (a 500); SQLite would accept them, so
 * the bound is enforced here for every adapter (a 400), like
 * `CRM_STORED_DATE_RANGE` (ADR 0004).
 */
export const CRM_DEAL_AMOUNT_MAX = 2_147_483_647;

/** Integer minor units; avoids floating-point money across adapters. */
export const dealAmountSchema = z.number().int().min(0).max(CRM_DEAL_AMOUNT_MAX);
export const currencySchema = z.string().regex(/^[A-Z]{3}$/, "Expected an ISO 4217 code");

export const dealDescriptionSchema = z.string().max(10_000);
/**
 * `Date` (server calls) or an ISO 8601 date (`2027-03-31`) / date-time string
 * (JSON bodies carry dates as strings). No coercion: `null`, numbers and
 * booleans are rejected rather than turned into 1970-01-01. Limited to
 * `CRM_STORED_DATE_RANGE`.
 */
export const dealDateSchema = storedDate(
  z.union([
    z.date(),
    z.iso.date().transform((value) => new Date(value)),
    z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  ]),
);
export const dealContactRoleSchema = z.string().trim().min(1).max(100);
export const dealStatusSchema = z.enum(["open", "won", "lost"]);

/**
 * Explicit fields only (no mass assignment): `z.object` strips unknown keys,
 * so `scopeId`, `id`, `status`, `closedAt` and timestamps can never be set.
 */
const dealFields = {
  name: dealNameSchema,
  amount: dealAmountSchema.optional(),
  currency: currencySchema.optional(),
  expectedCloseDate: dealDateSchema.optional(),
  description: dealDescriptionSchema.optional(),
  ownerUserId: idSchema.optional(),
  companyId: idSchema.optional(),
  attributes: attributesInputSchema.optional(),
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
    dealId: idSchema,
    pipeline: z.enum(pipelines).optional(),
    stage: z.enum(allStages),
  });
}

/** Every field except pipeline/stage (stage changes go through `crmMoveDealStage`). */
export const updateDealInputSchema = z.object({
  dealId: idSchema,
  name: dealNameSchema.optional(),
  amount: dealAmountSchema.nullable().optional(),
  currency: currencySchema.nullable().optional(),
  expectedCloseDate: dealDateSchema.nullable().optional(),
  description: dealDescriptionSchema.nullable().optional(),
  ownerUserId: idSchema.nullable().optional(),
  companyId: idSchema.nullable().optional(),
  attributes: attributesInputSchema.optional(),
});

export const getDealInputSchema = z.object({ dealId: idSchema });

export const deleteDealInputSchema = z.object({ dealId: idSchema });

export function listDealsInputSchema(lifecycle: ResolvedLifecycle) {
  const pipelines = requirePipelines(lifecycle);
  const allStages = [
    ...new Set(pipelines.flatMap((key) => lifecycle.models[key]?.stageIds ?? [])),
  ] as [string, ...string[]];
  return paginationSchema.extend({
    pipeline: z.enum(pipelines).optional(),
    stage: z.enum(allStages).optional(),
    status: dealStatusSchema.optional(),
    ownerUserId: idSchema.optional(),
    companyId: idSchema.optional(),
    createdAfter: dateInputSchema.optional(),
    createdBefore: dateInputSchema.optional(),
  });
}

export const linkDealContactInputSchema = z.object({
  dealId: idSchema,
  contactId: idSchema,
  role: dealContactRoleSchema.optional(),
});

export const unlinkDealContactInputSchema = z.object({
  dealId: idSchema,
  contactId: idSchema,
});

export const listDealContactsInputSchema = paginationSchema.extend({ dealId: idSchema });

export const listContactDealsInputSchema = paginationSchema.extend({ contactId: idSchema });
