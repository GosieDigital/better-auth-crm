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
import { assertCrmRecordUnchanged, updateCrmRecordIf } from "../../core/compare-and-set";
import { CRM_ERROR_CODES } from "../../core/errors";
import { crmEventWriter } from "../../core/event-writer";
import {
  crmBeforeCreate,
  crmBeforeDelete,
  crmBeforeUpdate,
  crmHookGuard,
  runCrmAfterHooks,
} from "../../core/hooks";
import type { CrmPage } from "../../core/listing";
import type { CrmModuleId } from "../../core/module";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import type { CrmNote } from "./types";
import { createNoteInputSchema, NOTE_SUBJECT_FIELDS, updateNoteInputSchema } from "./validation";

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
 *   stored note (`entity.authorUserId`), and the note's subject must be
 *   readable (`<entity>:read`): a note is visible only where its record is.
 *   Hidden notes — missing, other-scope, denied, or on a record the caller
 *   cannot read — are all `404 NOTE_NOT_FOUND`.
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
  data = await crmBeforeCreate(access, "note", data, createNoteInputSchema);
  const { field, id } = subjectOf(data, "createNote");
  const subject = SUBJECTS[field];
  await assertCrmReference(access, { type: subject.type, id, action: subject.action });

  const events = crmEventWriter(access);
  const note = await events.transaction(async (trx) => {
    // Re-check the subject inside the write (concurrent deletes).
    await assertCrmRecordInScope(trx, access, { type: subject.type, id });
    const note = await trx.create<Record<string, unknown>, CrmNote>({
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
    await events.record(trx, "note.created", { note });
    return note;
  });
  await runCrmAfterHooks(access, "note", "afterCreate", { note });
  await events.emit();
  return note;
}

/**
 * Loads a note by id within the access's scope for `action`, and requires
 * `<entity>:read` on its subject, as adding and listing notes do. A note
 * whose record the caller cannot read (or whose subject module is disabled)
 * is indistinguishable from a missing one: `404 NOTE_NOT_FOUND`. Without
 * this, a policy granting `note:*` broadly would expose notes about records
 * it hides, by id.
 */
async function findReadableNote(
  access: CrmAccess,
  noteId: string,
  action: "note:read" | "note:update" | "note:delete",
): Promise<CrmNote> {
  const note = await findCrmRecord(access, { type: "note", id: noteId, action });
  const field = NOTE_SUBJECT_FIELDS.find(
    (f) => access.options.modules[SUBJECTS[f].module] && note[f] != null,
  );
  const subjectId = field ? note[field] : null;
  if (!field || !subjectId) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.NOTE_NOT_FOUND);
  const subject = SUBJECTS[field];
  try {
    await findCrmRecord(access, { type: subject.type, id: subjectId, action: subject.action });
  } catch (error) {
    if (error instanceof APIError && error.status === "NOT_FOUND") {
      throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.NOTE_NOT_FOUND);
    }
    throw error;
  }
  return note;
}

/** By id: `note:read` and `<entity>:read` on its subject, else `NOTE_NOT_FOUND`. */
export async function getNote(access: CrmAccess, data: { noteId: string }): Promise<CrmNote> {
  return findReadableNote(access, data.noteId, "note:read");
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
 * Replaces a note's content. Needs `note:update` on the stored note and
 * `<entity>:read` on its subject. The
 * subject, author and scope never change. An unchanged content is a no-op
 * (no write, no event).
 */
export async function updateNote(
  access: CrmAccess,
  data: { noteId: string; content: string },
): Promise<CrmNote> {
  const current = await findReadableNote(access, data.noteId, "note:update");
  data = await crmBeforeUpdate(access, "note", current, data, "noteId", updateNoteInputSchema);
  if (current.content === data.content) return current;
  const unchangedSince = crmHookGuard(access, "note", "beforeUpdate", current);
  const events = crmEventWriter(access);
  const updated = await events.transaction(async (trx) => {
    // Deleted between the read and the write (alone or with its subject) → 404.
    const note = await updateCrmRecordIf<CrmNote>(trx, {
      model: CRM_MODELS.note,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
      update: { content: data.content },
      unchangedSince,
      notFound: CRM_ERROR_CODES.NOTE_NOT_FOUND,
    });
    await events.record(trx, "note.updated", { note, changes: ["content"] });
    return note;
  });
  await runCrmAfterHooks(access, "note", "afterUpdate", {
    note: updated,
    previous: current,
    changes: ["content"],
  });
  await events.emit();
  return updated;
}

/**
 * Hard delete of one note. Needs `note:delete` on the stored note and
 * `<entity>:read` on its subject. Its
 * subject is untouched. The note's own declared delete actions run first —
 * none today; the call keeps future references to notes correct
 * automatically.
 */
export async function deleteNote(
  access: CrmAccess,
  data: { noteId: string },
): Promise<{ success: true }> {
  const note = await findReadableNote(access, data.noteId, "note:delete");
  await crmBeforeDelete(access, "note", note);
  const unchangedSince = crmHookGuard(access, "note", "beforeDelete", note);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.note,
      where: [{ field: "id", value: note.id }, ...crmScopeWhere(access)],
      unchangedSince,
      notFound: CRM_ERROR_CODES.NOTE_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.note,
      id: note.id,
      scopeId: note.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.note,
      where: [{ field: "id", value: note.id }, ...crmScopeWhere(access)],
    });
    await events.record(trx, "note.deleted", { noteId: note.id, scopeId: note.scopeId });
  });
  await runCrmAfterHooks(access, "note", "afterDelete", { note });
  await events.emit();
  return { success: true };
}
