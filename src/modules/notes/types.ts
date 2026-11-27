/** A free-form note attached to exactly one contact or account. */
export interface CrmNote {
  id: string;
  contactId?: string | null;
  accountId?: string | null;
  /** Better Auth user who wrote the note, when known. */
  authorUserId?: string | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}
