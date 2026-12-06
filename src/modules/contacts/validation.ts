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

export { dateInputSchema };

/**
 * Input schemas for the contact endpoints. Each schema lists its fields
 * explicitly (no mass assignment); `z.object` strips unknown keys, so
 * `scopeId`, `id`, timestamps — and, on update, `linkedUserId` — can never be
 * set through these endpoints.
 *
 * Schemas that depend on the contact lifecycle are built at runtime; the
 * endpoint factory attaches the static types (see `endpoints.ts`).
 */
export const contactNameSchema = z.string().trim().min(1).max(200);
/** Trimmed and lower-cased so equality filters and duplicate checks are predictable. */
export const contactEmailSchema = z.string().trim().toLowerCase().max(320).pipe(z.email());
export const contactJobTitleSchema = z.string().trim().min(1).max(200);
export const contactPhoneSchema = phoneSchema;
export const contactDescriptionSchema = z.string().max(10_000);

function stageField(lifecycle: ResolvedLifecycleModel | undefined) {
  return lifecycle ? { lifecycleStage: stageSchema(lifecycle).optional() } : {};
}

/** A contact must be identifiable by a name or an email. */
export function hasContactIdentifier(value: {
  firstName?: string | null | undefined;
  lastName?: string | null | undefined;
  email?: string | null | undefined;
}): boolean {
  return Boolean(value.firstName || value.lastName || value.email);
}

export function createContactInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z
    .object({
      firstName: contactNameSchema.optional(),
      lastName: contactNameSchema.optional(),
      email: contactEmailSchema.optional(),
      phone: contactPhoneSchema.optional(),
      jobTitle: contactJobTitleSchema.optional(),
      description: contactDescriptionSchema.optional(),
      ownerUserId: idSchema.optional(),
      linkedUserId: idSchema.optional(),
      companyId: idSchema.optional(),
      attributes: attributesInputSchema.optional(),
      ...stageField(lifecycle),
    })
    .refine(hasContactIdentifier, {
      message: "A contact needs a first name, last name or email",
    });
}

export function updateContactInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    contactId: idSchema,
    firstName: contactNameSchema.nullable().optional(),
    lastName: contactNameSchema.nullable().optional(),
    email: contactEmailSchema.nullable().optional(),
    phone: contactPhoneSchema.nullable().optional(),
    jobTitle: contactJobTitleSchema.nullable().optional(),
    description: contactDescriptionSchema.nullable().optional(),
    ownerUserId: idSchema.nullable().optional(),
    companyId: idSchema.nullable().optional(),
    attributes: attributesInputSchema.optional(),
    ...stageField(lifecycle),
  });
}

/** Exactly one of `contactId` (CRM id) or `linkedUserId` (linked Better Auth user). */
export const getContactInputSchema = z
  .object({ contactId: idSchema.optional(), linkedUserId: idSchema.optional() })
  .refine((value) => (value.contactId === undefined) !== (value.linkedUserId === undefined), {
    message: "Exactly one of contactId or linkedUserId must be provided",
  });

export const deleteContactInputSchema = z.object({ contactId: idSchema });

/**
 * Input of the server-only `crmEraseContact`. `scopeId` is trusted input,
 * validated by `crmTrustedAccess`. Unknown keys are stripped.
 */
export const eraseContactInputSchema = z.object({
  scopeId: idSchema.optional(),
  contactId: idSchema,
  /** R-06: what happens to the contact's activity records (default `"erase"`). */
  activityRecords: z.enum(["erase", "keep"]).optional(),
});

/**
 * Input of the server-only `crmExportContactData` (IMP-06). `scopeId` is
 * trusted input, validated by `crmTrustedAccess`. `maxRecords` limits each
 * list section (default 10,000, no upper cap; legal §24 Q1).
 */
export const exportContactDataInputSchema = z.object({
  scopeId: idSchema.optional(),
  contactId: idSchema,
  maxRecords: z.number().int().positive().optional(),
});

export const linkContactUserInputSchema = z.object({ contactId: idSchema, userId: idSchema });

export const unlinkContactUserInputSchema = z.object({ contactId: idSchema });

export function listContactsInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return paginationSchema.extend({
    ownerUserId: idSchema.optional(),
    linkedUserId: idSchema.optional(),
    email: contactEmailSchema.optional(),
    companyId: idSchema.optional(),
    createdAfter: dateInputSchema.optional(),
    createdBefore: dateInputSchema.optional(),
    ...stageField(lifecycle),
  });
}
