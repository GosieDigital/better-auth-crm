import * as z from "zod";
import { idSchema, paginationSchema } from "../../validation/primitives";
import { CRM_TAGGABLE_TYPES } from "./types";

/** Longest tag name, counted after normalization. */
export const CRM_TAG_NAME_MAX_LENGTH = 64;

/**
 * Invisible format characters (Unicode `Cf`: zero-width space, soft hyphen,
 * byte order mark, bidirectional overrides, …). They would let two names
 * that render identically ("VIP" and "VIP\u200B") be different tags, or a
 * name be entirely invisible. Kept: the zero-width non-joiner and joiner
 * (U+200C/D, needed by several scripts and emoji sequences) and emoji tag
 * characters (U+E0020–E007F, subdivision flags).
 */
const INVISIBLE_FORMAT = /(?!\u200C|\u200D|[\u{E0020}-\u{E007F}])\p{Cf}/gu;

/**
 * Display form of a tag name: Unicode NFC, invisible format characters
 * removed, trimmed, every whitespace run (spaces, tabs, line breaks)
 * collapsed to one space. Case is preserved.
 */
export function normalizeCrmTagName(name: string): string {
  return name.normalize("NFC").replace(INVISIBLE_FORMAT, "").trim().replace(/\s+/g, " ");
}

/**
 * Identity key of a tag within its scope (stored as `slug`): the name in
 * Unicode NFKC, lowercased (locale-independent), whitespace runs → `-`.
 * `"VIP Customer"`, `" vip  customer "` and `"vip-customer"` share the slug
 * `vip-customer`, so they are the same tag. Computed in application code so
 * uniqueness never depends on database collations or functional indexes.
 */
export function crmTagSlug(name: string): string {
  return normalizeCrmTagName(name).normalize("NFKC").toLowerCase().replace(/\s+/g, "-");
}

/** Normalized tag name: 1–64 characters, no control characters. */
export const tagNameSchema = z
  .string()
  .transform(normalizeCrmTagName)
  .pipe(
    z
      .string()
      .min(1)
      .max(CRM_TAG_NAME_MAX_LENGTH)
      .regex(/^\P{Cc}*$/u, "Tag names must not contain control characters"),
  );

/** `#rgb` or `#rrggbb`. Presentation hint only; the plugin never renders it. */
export const tagColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, "Invalid color");

export const tagDescriptionSchema = z.string().max(500);

export const taggableTypeSchema = z.enum(CRM_TAGGABLE_TYPES);

/**
 * Input schemas of the tag endpoints. Fields are explicit (no mass
 * assignment): `z.object` strips unknown keys, so `scopeId`, `slug`, `id` and
 * timestamps can never be set by a client.
 */
export const createTagInputSchema = z.object({
  name: tagNameSchema,
  color: tagColorSchema.optional(),
  description: tagDescriptionSchema.optional(),
});

export const updateTagInputSchema = z.object({
  tagId: idSchema,
  name: tagNameSchema.optional(),
  color: tagColorSchema.nullable().optional(),
  description: tagDescriptionSchema.nullable().optional(),
});

export const getTagInputSchema = z.object({ tagId: idSchema });

export const deleteTagInputSchema = z.object({ tagId: idSchema });

export const listTagsInputSchema = paginationSchema.extend({
  name: z.string().min(1).max(200).optional(),
});

export const tagAssignmentInputSchema = z.object({
  tagId: idSchema,
  entityType: taggableTypeSchema,
  entityId: idSchema,
});

export const listRecordTagsInputSchema = paginationSchema.extend({
  entityType: taggableTypeSchema,
  entityId: idSchema,
});

export const listTaggedRecordsInputSchema = paginationSchema.extend({
  tagId: idSchema,
  entityType: taggableTypeSchema,
});
