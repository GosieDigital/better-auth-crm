/**
 * A free-form note attached to exactly one contact, company or deal
 * (`crmNote`, ADR 0030). The subject never changes after creation; only
 * `content` is updatable. Removed together with its subject.
 */
export interface CrmNote {
  id: string;
  /** CRM scope; always the scope of the record it is attached to. */
  scopeId: string;
  contactId?: string | null;
  companyId?: string | null;
  dealId?: string | null;
  /**
   * Better Auth user who wrote the note: the caller of `crmCreateNote`, never
   * client input. `null` once that user is deleted.
   */
  authorUserId?: string | null;
  /** 1–10,000 characters, trimmed (`NOTE_MAX_LENGTH`). */
  content: string;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

/** The subject of a note or of a note list: exactly one of the three ids. */
type NoteSubject =
  | { contactId: string; companyId?: never; dealId?: never }
  | { companyId: string; contactId?: never; dealId?: never }
  | { dealId: string; contactId?: never; companyId?: never };

/**
 * Input of `crmCreateNote`: exactly one subject and the content. Adding a
 * note needs `note:create` and `<entity>:read` on the subject. The author is
 * the caller; `scopeId` comes from the server-resolved scope.
 */
export type CreateNoteInput = { content: string } & NoteSubject;

/** Input of `crmUpdateNote`. Only the content can change. */
export type UpdateNoteInput = { noteId: string; content: string };

/**
 * Query of `crmListNotes`: one record's notes, newest first (`createdAt`
 * descending), with the shared pagination fields.
 */
export type ListNotesInput = { limit?: number | string; cursor?: string } & NoteSubject;
