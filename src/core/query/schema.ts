import * as z from "zod";
import { CRM_PAGINATION, paginationLimitSchema } from "../../validation/primitives";
import {
  CRM_QUERY_LIMITS,
  CRM_QUERY_OPERATORS,
  type CrmQueryFilter,
  type CrmQueryInput,
} from "./types";

/**
 * Input schema of the `crmQuery*` endpoints: the **shape** of a query. Which
 * fields, operators and values are allowed depends on the configuration and
 * the scope's custom attributes, and is checked by `engine.ts`.
 *
 * Groups are strict objects (`{ and }` / `{ or }` only), so an unsupported
 * key such as `not` is rejected instead of being stripped (which would
 * silently widen the filter). Nesting is bounded by construction: the schema
 * is built `maxDepth` levels deep, so no input can make validation recurse
 * further.
 */

const valueSchema = z.union([
  z.string().max(CRM_QUERY_LIMITS.maxStringLength),
  z.number(),
  z.boolean(),
  z.date(),
]);

const conditionSchema = z.strictObject({
  field: z.string().min(1).max(100),
  op: z.enum(CRM_QUERY_OPERATORS),
  value: z.union([valueSchema, z.array(valueSchema).max(CRM_QUERY_LIMITS.maxValues)]).optional(),
});

function filterSchemaOfDepth(depth: number): z.ZodType<CrmQueryFilter> {
  if (depth <= 1) return conditionSchema as z.ZodType<CrmQueryFilter>;
  const child = filterSchemaOfDepth(depth - 1);
  const members = z.array(child).min(1).max(CRM_QUERY_LIMITS.maxConditions);
  return z.union([
    conditionSchema,
    z.strictObject({ and: members }),
    z.strictObject({ or: members }),
  ]) as z.ZodType<CrmQueryFilter>;
}

export const queryFilterSchema = filterSchemaOfDepth(CRM_QUERY_LIMITS.maxDepth);

/** `sortBy` of a query; which fields can sort is checked by the engine. */
export const querySortSchema = z.object({
  field: z.string().min(1).max(100),
  direction: z.enum(["asc", "desc"]).optional(),
});

export const queryInputSchema = z.object({
  filter: queryFilterSchema.optional(),
  sortBy: querySortSchema.optional(),
  limit: paginationLimitSchema.optional(),
  cursor: z.string().min(1).max(CRM_PAGINATION.maxCursorLength).optional(),
}) as unknown as z.ZodType<CrmQueryInput, CrmQueryInput>;
