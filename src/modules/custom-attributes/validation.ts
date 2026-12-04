import * as z from "zod";
import { idSchema, paginationSchema } from "../../validation/primitives";
import { CRM_ATTRIBUTE_ENTITIES, CRM_ATTRIBUTE_TYPES } from "./types";

/**
 * Limits of custom attributes (ADR 0033). Exported so applications can
 * mirror them in their UIs.
 */
export const CRM_ATTRIBUTE_LIMITS = {
  /** Definitions per record type per scope. */
  maxDefinitions: 50,
  /** Options of one `enum` / `multiEnum` attribute. */
  maxOptions: 100,
  /** Characters of one option. */
  maxOptionLength: 100,
  /** Characters of a `string` value (stored in an indexed `varchar(255)` on MySQL). */
  maxStringLength: 255,
  /** Attributes set or cleared in one write. */
  maxAttributesPerWrite: 50,
  /** Characters of a label. */
  maxLabelLength: 200,
} as const;

/** Machine key: starts with a letter; lower-case letters, digits and `_`; at most 63 characters. */
export const CRM_ATTRIBUTE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

export const attributeKeySchema = z
  .string()
  .regex(CRM_ATTRIBUTE_KEY_PATTERN, "Use a lower-case letter, then letters, digits or _");

const labelSchema = z.string().trim().min(1).max(CRM_ATTRIBUTE_LIMITS.maxLabelLength);

const optionsSchema = z
  .array(z.string().trim().min(1).max(CRM_ATTRIBUTE_LIMITS.maxOptionLength))
  .min(1)
  .max(CRM_ATTRIBUTE_LIMITS.maxOptions)
  .refine((options) => new Set(options).size === options.length, "Options must be unique");

export const attributeEntitySchema = z.enum(CRM_ATTRIBUTE_ENTITIES);

export const createAttributeInputSchema = z.object({
  entityType: attributeEntitySchema,
  key: attributeKeySchema,
  label: labelSchema,
  type: z.enum(CRM_ATTRIBUTE_TYPES),
  options: optionsSchema.optional(),
});

/** `key`, `entityType` and `type` are immutable: not accepted here. */
export const updateAttributeInputSchema = z.object({
  attributeId: idSchema,
  label: labelSchema.optional(),
  options: optionsSchema.optional(),
});

export const getAttributeInputSchema = z.object({ attributeId: idSchema });

export const deleteAttributeInputSchema = z.object({ attributeId: idSchema });

export const listAttributesInputSchema = paginationSchema.extend({
  entityType: attributeEntitySchema.optional(),
});

/**
 * One value in a write, before it is checked against the attribute's
 * definition (`service.ts › parseAttributeValue`). The shape is bounded here
 * so no payload can be pathological; the type is decided by the definition.
 */
const attributeValueInputSchema = z.union([
  z.string().max(CRM_ATTRIBUTE_LIMITS.maxStringLength),
  z.number(),
  z.boolean(),
  z.date(),
  z
    .array(z.string().max(CRM_ATTRIBUTE_LIMITS.maxOptionLength))
    .max(CRM_ATTRIBUTE_LIMITS.maxOptions),
  z.null(),
]);

/**
 * `attributes` of a contact, company or deal create or update: key → value,
 * `null` clears. Accepted by every such endpoint; the service rejects it with
 * `400 ATTRIBUTES_DISABLED` when the module is off, so a value is never
 * silently dropped.
 */
export const attributesInputSchema = z
  .record(attributeKeySchema, attributeValueInputSchema)
  .refine(
    (attributes) => Object.keys(attributes).length <= CRM_ATTRIBUTE_LIMITS.maxAttributesPerWrite,
    `At most ${CRM_ATTRIBUTE_LIMITS.maxAttributesPerWrite} attributes per write`,
  );
