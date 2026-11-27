/**
 * An immutable entry on a contact's, account's or deal's timeline.
 * Exactly one of `contactId` / `accountId` / `dealId` is set.
 * Built-in types use the reserved `crm.` prefix (see `CRM_ACTIVITY_TYPES`).
 */
export interface CrmActivity<Properties extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  /** CRM scope; always the scope of the record it describes. */
  scopeId: string;
  contactId?: string | null;
  accountId?: string | null;
  dealId?: string | null;
  /** Event name, e.g. `"feature_used"`. */
  type: string;
  properties?: Properties | null;
  /** When the event happened (may differ from `createdAt` for imports). */
  occurredAt: Date;
  /**
   * Better Auth user (CRM operator) who caused the activity, when known.
   * `null` for trusted server calls and imports. Never the contact itself.
   */
  actorUserId?: string | null;
  createdAt: Date;
}
