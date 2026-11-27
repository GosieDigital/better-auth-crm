import * as z from "zod";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { stageSchema } from "../../core/lifecycle/validation";
import {
  dateInputSchema,
  idSchema,
  paginationSchema,
  phoneSchema,
} from "../../validation/primitives";

/**
 * Input schemas for the account endpoints. Each schema lists its fields
 * explicitly (no mass assignment); `z.object` strips unknown keys, so
 * `scopeId`, `id` and timestamps can never be set through these endpoints.
 */
export const accountNameSchema = z.string().trim().min(1).max(200);
export const accountDescriptionSchema = z.string().max(10_000);
export const accountIndustrySchema = z.string().trim().min(1).max(100);
/**
 * Host name only (`acme.com`, `eu.acme.co.uk`): trimmed and lower-cased, no
 * scheme, path or port. Use `website` for a full URL.
 */
export const accountDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    "Invalid domain",
  );
/** Absolute `http` / `https` URL. */
export const accountWebsiteSchema = z
  .string()
  .trim()
  .max(2048)
  .pipe(z.url({ protocol: /^https?$/ }));

function stageField(lifecycle: ResolvedLifecycleModel | undefined) {
  return lifecycle ? { lifecycleStage: stageSchema(lifecycle).optional() } : {};
}

export function createAccountInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    name: accountNameSchema,
    description: accountDescriptionSchema.optional(),
    domain: accountDomainSchema.optional(),
    industry: accountIndustrySchema.optional(),
    website: accountWebsiteSchema.optional(),
    phone: phoneSchema.optional(),
    ownerUserId: idSchema.optional(),
    ...stageField(lifecycle),
  });
}

export function updateAccountInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    accountId: idSchema,
    name: accountNameSchema.optional(),
    description: accountDescriptionSchema.nullable().optional(),
    domain: accountDomainSchema.nullable().optional(),
    industry: accountIndustrySchema.nullable().optional(),
    website: accountWebsiteSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    ownerUserId: idSchema.nullable().optional(),
    ...stageField(lifecycle),
  });
}

export const getAccountInputSchema = z.object({ accountId: idSchema });

export const deleteAccountInputSchema = z.object({ accountId: idSchema });

export function listAccountsInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return paginationSchema.extend({
    ownerUserId: idSchema.optional(),
    domain: accountDomainSchema.optional(),
    industry: accountIndustrySchema.optional(),
    createdAfter: dateInputSchema.optional(),
    createdBefore: dateInputSchema.optional(),
    ...stageField(lifecycle),
  });
}
