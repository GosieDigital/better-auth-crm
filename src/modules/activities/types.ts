/**
 * An immutable entry on a contact's or account's timeline.
 * Exactly one of `contactId` / `accountId` is set.
 */
export interface CrmActivity<Properties extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  contactId?: string | null;
  accountId?: string | null;
  /** Event name, e.g. `"feature_used"`. */
  type: string;
  properties?: Properties | null;
  /** When the event happened (may differ from `createdAt` for imports). */
  occurredAt: Date;
  /** Better Auth user who caused the activity, when known. */
  actorUserId?: string | null;
  createdAt: Date;
}
