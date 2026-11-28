import * as z from "zod";
import { idSchema, paginationSchema } from "../../validation/primitives";

/** Upper bound keeps notes portable across adapters with TEXT limits. */
export const NOTE_MAX_LENGTH = 10_000;

/** Trimmed, 1–`NOTE_MAX_LENGTH` characters. */
export const noteContentSchema = z.string().trim().min(1).max(NOTE_MAX_LENGTH);

/** The subject fields of a note; exactly one is set. */
export const NOTE_SUBJECT_FIELDS = ["contactId", "companyId", "dealId"] as const;

const EXACTLY_ONE_SUBJECT = "Exactly one of contactId, companyId or dealId is required";

function hasExactlyOneSubject(
  input: Partial<Record<(typeof NOTE_SUBJECT_FIELDS)[number], unknown>>,
) {
  return NOTE_SUBJECT_FIELDS.filter((field) => input[field] !== undefined).length === 1;
}

/**
 * Input schemas of the note endpoints. Fields are explicit (no mass
 * assignment): `z.object` strips unknown keys, so `scopeId`, `authorUserId`,
 * `id` and timestamps can never be set by a client, and the subject cannot
 * change after creation (the update schema has no subject fields).
 */
export const createNoteInputSchema = z
  .object({
    contactId: idSchema.optional(),
    companyId: idSchema.optional(),
    dealId: idSchema.optional(),
    content: noteContentSchema,
  })
  .refine(hasExactlyOneSubject, { message: EXACTLY_ONE_SUBJECT, path: ["contactId"] });

export const updateNoteInputSchema = z.object({
  noteId: idSchema,
  content: noteContentSchema,
});

export const getNoteInputSchema = z.object({ noteId: idSchema });

export const deleteNoteInputSchema = z.object({ noteId: idSchema });

/**
 * Query of `crmListNotes`: exactly one subject plus the shared pagination
 * fields. The schema does not depend on configuration; a subject of a
 * disabled module is answered like a missing record by the service.
 */
export const listNotesInputSchema = paginationSchema
  .extend({
    contactId: idSchema.optional(),
    companyId: idSchema.optional(),
    dealId: idSchema.optional(),
  })
  .refine(hasExactlyOneSubject, { message: EXACTLY_ONE_SUBJECT });
