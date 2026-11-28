import { APIError } from "better-auth/api";
import type { DBTransactionAdapter } from "better-auth/types";
import {
  assertCrmRecordInScope,
  assertCrmReference,
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmScopeWhere,
  findCrmRecord,
  findCrmScopedPage,
} from "../../core/access";
import { CRM_ERROR_CODES } from "../../core/errors";
import { emitCrmEvent } from "../../core/events";
import type { CrmPage } from "../../core/listing";
import type { CrmModuleId } from "../../core/module";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import type { CrmNote } from "./types";
import { NOTE_SUBJECT_FIELDS } from "./validation";

/**
 * Notes business logic (ADR 0030). Every function takes a `CrmAccess`
 * (session + server-resolved scope), so authorization and scope isolation go
 * through `core/access.ts`.
 *
 * Rules:
 * - A note has **exactly one** subject (contact, company or deal) of the
 *   note's scope. The subject is set at creation and never changes.
 * - Adding a note needs `note:create` and `<entity>:read` on the subject;
 *   a missing, other-scope, unreadable or module-disabled subject is
 *   `400 INVALID_REFERENCE`, re-checked inside the write transaction.
 * - `authorUserId` is the calling user, never client input.
 * - `note:read` / `note:update` / `note:delete` are checked against the
 *   stored note (`entity.authorUserId`); hidden notes are `404 NOTE_NOT_FOUND`.
 * - Listing needs `note:list` (with the policy's list constraint) and
 *   `<entity>:read` on the subject, and every listed note passes `note:read`
 *   (ADR 0025).
 * - Notes are removed with their subject (`cascade`, applied by every
 *   contact, company and deal delete); deleting the author's user clears
 *   `authorUserId`. Note writes add no timeline entries (roadmap D9).
 */

type SubjectField = (typeof NOTE_SUBJECT_FIELDS)[number];

/** Each subject field: the entity it addresses, the read action it needs, its module. */
const SUBJECTS: {
  [F in SubjectField]: {
    type: "contact" | "company" | "deal";
    action: "contact:read" | "company:read" | "deal:read";
    module: CrmModuleId;
  };
} = {
  contactId: { type: "contact", action: "contact:read", module: "contacts" },
  companyId: { type: "company", action: "company:read", module: "companies" },
  dealId: { type: "deal", action: "deal:read", module: "deals" },
};

type SubjectInput = Partial<Record<SubjectField, string | undefined>>;

/**
 * The one subject of `data`. The input schemas guarantee exactly one;
 * re-checked so a call that bypassed them can never create an orphan note or
 * read an unconstrained list.
 */
function subjectOf(data: SubjectInput, operation: string): { field: SubjectField; id: string } {
  const given = NOTE_SUBJECT_FIELDS.filter((field) => data[field] !== undefined);
  const field = given[0];
  const id = field ? data[field] : undefined;
  if (given.length !== 1 || !field || id === undefined) {
    throw new Error(`${operation}: exactly one subject is required`);
  }
  return { field, id };
}

/** The Better Auth user behind the access; `null` for trusted callers. */
function authorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

export interface CreateNoteData extends SubjectInput {
  content: string;
}

/**
 * Adds a note to one contact, company or deal of the access's scope. Needs
 * `note:create` (authorized before any read) and `<entity>:read` on the
 * subject.
 */
export async function createNote(access: CrmAccess, data: CreateNoteData): Promise<CrmNote> {
  await authorizeCrmAction(access, { action: "note:create" });
  const { field, id } = subjectOf(data, "createNote");
  const subject = SUBJECTS[field];
  await assertCrmReference(access, { type: subject.type, id, action: subject.action });

  const note = await access.adapter.transaction(async (trx) => {
    // Re-check the subject inside the write (concurrent deletes).
    await assertCrmRecordInScope(trx, access, { type: subject.type, id });
    return trx.create<Record<string, unknown>, CrmNote>({
      model: CRM_MODELS.note,
      data: {
        scopeId: access.scopeId,
        // Every subject column of an enabled module is written, `null` when
        // unset, so notes look the same on every adapter.
        ...Object.fromEntries(
          NOTE_SUBJECT_FIELDS.filter((f) => access.options.modules[SUBJECTS[f].module]).map((f) => [
            f,
            f === field ? id : null,
          ]),
        ),
        authorUserId: authorOf(access),
        content: data.content,
      },
    });
  });

  await emitCrmEvent(access.options.events, "note.created", { note });
  return note;
}

/** By id within the scope. Missing, out-of-scope and denied → `NOTE_NOT_FOUND`. */
export async function getNote(access: CrmAccess, data: { noteId: string }): Promise<CrmNote> {
  return findCrmRecord(access, { type: "note", id: data.noteId, action: "note:read" });
}

export interface ListNotesData extends SubjectInput {
  limit?: number | undefined;
  cursor?: string | undefined;
}

/**
 * One record's notes, newest first (`createdAt` descending, ties by id).
 * Needs `note:list` (authorized before any read; its list constraint
 * applies) and `<entity>:read` on the subject: a missing, other-scope,
 * denied or module-disabled subject is `404 <ENTITY>_NOT_FOUND`, as for
 * `crmGet<Entity>`. Every listed note must pass `note:read` (ADR 0025).
 */
export async function listNotes(access: CrmAccess, data: ListNotesData): Promise<CrmPage<CrmNote>> {
  const grant = await authorizeCrmList(access, "note");
  const { field, id } = subjectOf(data, "listNotes");
  const subject = SUBJECTS[field];
  const record = await findCrmRecord(access, { type: subject.type, id, action: subject.action });
  const page = await findCrmScopedPage<"note">(access, grant, {
    filters: { [field]: record.id },
    sortBy: { field: "createdAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  // Defense in depth: never return a note of another record, even if an
  // adapter ignored a clause (the scope is re-checked by findCrmScopedPage).
  if (page.items.some((note) => note[field] !== record.id)) {
    throw new Error("listNotes: adapter returned a note outside the subject");
  }
  return page;
}

/**
 * Replaces a note's content. Needs `note:update` on the stored note. The
 * subject, author and scope never change. An unchanged content is a no-op
 * (no write, no event).
 */
export async function updateNote(
  access: CrmAccess,
  data: { noteId: string; content: string },
): Promise<CrmNote> {
  const current = await findCrmRecord(access, {
    type: "note",
    id: data.noteId,
    action: "note:update",
  });
  if (current.content === data.content) return current;
  const updated = await access.adapter.update<CrmNote>({
    model: CRM_MODELS.note,
    where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
    update: { content: data.content },
  });
  // Deleted between the read and the write (alone or with its subject).
  if (!updated) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.NOTE_NOT_FOUND);
  await emitCrmEvent(access.options.events, "note.updated", {
    note: updated,
    changes: ["content"],
  });
  return updated;
}

/**
 * Hard delete of one note. Needs `note:delete` on the stored note. Its
 * subject is untouched. The note's own declared delete actions run first —
 * none today; the call keeps future references to notes correct
 * automatically.
 */
export async function deleteNote(
  access: CrmAccess,
  data: { noteId: string },
): Promise<{ success: true }> {
  const note = await findCrmRecord(access, {
    type: "note",
    id: data.noteId,
    action: "note:delete",
  });
  await access.adapter.transaction(async (trx: DBTransactionAdapter) => {
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.note,
      id: note.id,
      scopeId: note.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.note,
      where: [{ field: "id", value: note.id }, ...crmScopeWhere(access)],
    });
  });
  await emitCrmEvent(access.options.events, "note.deleted", {
    noteId: note.id,
    scopeId: note.scopeId,
  });
  return { success: true };
}
