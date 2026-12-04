import * as z from "zod";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { stageSchema } from "../../core/lifecycle/validation";
import {
  dateInputSchema,
  idSchema,
  paginationSchema,
  phoneSchema,
} from "../../validation/primitives";
import { attributesInputSchema } from "../custom-attributes/validation";

/**
 * Input schemas for the company endpoints. Each schema lists its fields
 * explicitly (no mass assignment); `z.object` strips unknown keys, so
 * `scopeId`, `id` and timestamps can never be set through these endpoints.
 */
export const companyNameSchema = z.string().trim().min(1).max(200);
export const companyDescriptionSchema = z.string().max(10_000);
export const companyIndustrySchema = z.string().trim().min(1).max(100);
/**
 * Host name only (`acme.com`, `eu.acme.co.uk`): trimmed and lower-cased, no
 * scheme, path or port. Use `website` for a full URL.
 */
export const companyDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    "Invalid domain",
  );
/** Absolute `http` / `https` URL. */
export const companyWebsiteSchema = z
  .string()
  .trim()
  .max(2048)
  .pipe(z.url({ protocol: /^https?$/ }));

function stageField(lifecycle: ResolvedLifecycleModel | undefined) {
  return lifecycle ? { lifecycleStage: stageSchema(lifecycle).optional() } : {};
}

export function createCompanyInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    name: companyNameSchema,
    description: companyDescriptionSchema.optional(),
    domain: companyDomainSchema.optional(),
    industry: companyIndustrySchema.optional(),
    website: companyWebsiteSchema.optional(),
    phone: phoneSchema.optional(),
    ownerUserId: idSchema.optional(),
    attributes: attributesInputSchema.optional(),
    ...stageField(lifecycle),
  });
}

export function updateCompanyInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    companyId: idSchema,
    name: companyNameSchema.optional(),
    description: companyDescriptionSchema.nullable().optional(),
    domain: companyDomainSchema.nullable().optional(),
    industry: companyIndustrySchema.nullable().optional(),
    website: companyWebsiteSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    ownerUserId: idSchema.nullable().optional(),
    attributes: attributesInputSchema.optional(),
    ...stageField(lifecycle),
  });
}

export const getCompanyInputSchema = z.object({ companyId: idSchema });

export const deleteCompanyInputSchema = z.object({ companyId: idSchema });

export function listCompaniesInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return paginationSchema.extend({
    ownerUserId: idSchema.optional(),
    domain: companyDomainSchema.optional(),
    industry: companyIndustrySchema.optional(),
    createdAfter: dateInputSchema.optional(),
    createdBefore: dateInputSchema.optional(),
    ...stageField(lifecycle),
  });
}
