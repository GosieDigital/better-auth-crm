import * as z from "zod";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { stageSchema } from "../../core/lifecycle/validation";
import { idSchema, paginationSchema } from "../../validation/primitives";

/**
 * Input schemas for the contact endpoints. Each schema lists its fields
 * explicitly (no mass assignment); `z.object` strips unknown keys, so
 * `userId`, `id` or timestamps can never be changed through an update.
 *
 * Schemas that depend on the contact lifecycle are built at runtime; the
 * endpoint factory attaches the static types (see `endpoints.ts`).
 */
export const contactJobTitleSchema = z.string().trim().min(1).max(200);
export const contactPhoneSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^\+?[0-9 ().-]+$/, "Invalid phone number");
export const contactDescriptionSchema = z.string().max(10_000);

/** `Date` (server calls) or an ISO 8601 date-time string (HTTP query values). */
export const dateInputSchema = z.union([
  z.date(),
  z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
]);

function stageField(lifecycle: ResolvedLifecycleModel | undefined) {
  return lifecycle ? { lifecycleStage: stageSchema(lifecycle).optional() } : {};
}

export function createContactInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    userId: idSchema,
    ownerUserId: idSchema.optional(),
    jobTitle: contactJobTitleSchema.optional(),
    phone: contactPhoneSchema.optional(),
    description: contactDescriptionSchema.optional(),
    ...stageField(lifecycle),
  });
}

export function updateContactInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    contactId: idSchema,
    ownerUserId: idSchema.nullable().optional(),
    jobTitle: contactJobTitleSchema.nullable().optional(),
    phone: contactPhoneSchema.nullable().optional(),
    description: contactDescriptionSchema.nullable().optional(),
    ...stageField(lifecycle),
  });
}

/** Exactly one of `contactId` (CRM id) or `userId` (Better Auth identity). */
export const getContactInputSchema = z
  .object({ contactId: idSchema.optional(), userId: idSchema.optional() })
  .refine((value) => (value.contactId === undefined) !== (value.userId === undefined), {
    message: "Exactly one of contactId or userId must be provided",
  });

export const deleteContactInputSchema = z.object({ contactId: idSchema });

export function listContactsInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return paginationSchema.extend({
    ownerUserId: idSchema.optional(),
    createdAfter: dateInputSchema.optional(),
    createdBefore: dateInputSchema.optional(),
    ...stageField(lifecycle),
  });
}
