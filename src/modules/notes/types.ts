/** A free-form note attached to exactly one contact, account or deal. */
export interface CrmNote {
  id: string;
  /** CRM scope; always the scope of the record it is attached to. */
  scopeId: string;
  contactId?: string | null;
  accountId?: string | null;
  dealId?: string | null;
  /** Better Auth user who wrote the note, when known. */
  authorUserId?: string | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}
