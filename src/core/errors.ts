/**
 * Error codes and error classes of the CRM plugin.
 *
 * This file must stay free of server-only imports: it is shared by the
 * server plugin and by `crmClient()`.
 */

/** Shape-compatible with Better Auth's `RawError` (`{ code, message }`). */
export interface CrmRawError<K extends string = string> {
  readonly code: K;
  message: string;
}

/**
 * Local equivalent of Better Auth's `defineErrorCodes`.
 *
 * Better Auth's helper lives in `@better-auth/core`, which is not a public
 * dependency of this package. The output shape is identical, so the result is
 * a valid `$ERROR_CODES` value for both server and client plugins.
 *
 * Keys are restricted to UPPER_SNAKE_CASE at the type level.
 */
export function defineCrmErrorCodes<const T extends Record<Uppercase<string>, string>>(
  codes: T,
): { [K in keyof T & string]: CrmRawError<K> } {
  const result: Record<string, CrmRawError> = {};
  for (const [code, message] of Object.entries(codes)) {
    result[code] = { code, message };
  }
  return result as { [K in keyof T & string]: CrmRawError<K> };
}

/**
 * Error codes returned by CRM endpoints.
 *
 * Only codes that are referenced by existing code are listed. New modules add
 * their codes here when they are implemented, so the client-visible error
 * contract never advertises behavior that does not exist.
 */
export const CRM_ERROR_CODES = defineCrmErrorCodes({
  UNAUTHORIZED: "You must be signed in to use the CRM",
  FORBIDDEN: "You are not allowed to perform this CRM action",
  INVALID_CURSOR: "The pagination cursor is invalid",
  SCOPE_NOT_RESOLVED: "No CRM scope could be resolved for this request",
  INVALID_SCOPE: "The CRM scope is missing or not allowed for this call",
  INVALID_STAGE: "The stage does not exist in this lifecycle model",
  INVALID_TRANSITION: "This lifecycle transition is not allowed",
  STAGE_CONFLICT: "The stage changed concurrently; reload the record and retry",
  STATUS_CONFLICT: "The status changed concurrently; reload the record and retry",
  RECORD_CONFLICT:
    "The record changed after a lifecycle hook checked it; reload the record and retry",
  CONTACT_NOT_FOUND: "Contact not found",
  CONTACT_NAME_OR_EMAIL_REQUIRED: "A contact needs a first name, last name or email",
  USER_ALREADY_LINKED: "This user is already linked to another contact in this scope",
  CONTACT_ALREADY_LINKED: "This contact is already linked to a user",
  LINK_CONFLICT: "The contact's linked user changed concurrently; reload the contact and retry",
  COMPANY_NOT_FOUND: "Company not found",
  DEAL_NOT_FOUND: "Deal not found",
  ACTIVITY_NOT_FOUND: "Activity not found",
  NOTE_NOT_FOUND: "Note not found",
  TAG_NOT_FOUND: "Tag not found",
  DUPLICATE_TAG: "A tag with this name already exists in this scope",
  TASK_ONLY_FIELD: "Status and due date apply to task activities only",
  INVALID_REFERENCE: "A referenced CRM record does not exist or is not accessible",
  INVALID_LIST_CONSTRAINT: "The CRM authorization policy returned an invalid list constraint",
  LIST_CONSTRAINT_LIMIT: "This list has too many entries to apply the CRM list restriction",
  DUPLICATE_RELATIONSHIP: "This relationship already exists",
  PIPELINE_MISMATCH: "The deal is not in the given pipeline",
  PIPELINE_NOT_CONFIGURED: "The deal's pipeline is no longer configured",
  ATTRIBUTE_NOT_FOUND: "Custom attribute not found",
  DUPLICATE_ATTRIBUTE: "A custom attribute with this key already exists for this record type",
  ATTRIBUTE_LIMIT_REACHED:
    "The maximum number of custom attributes for this record type is reached",
  ATTRIBUTE_OPTION_IN_USE: "An option that records still use cannot be removed",
  ATTRIBUTE_OPTIONS_INVALID:
    "Options are required for enum attributes and not allowed for other types",
  UNKNOWN_ATTRIBUTE: "No custom attribute with this key exists for this record type",
  INVALID_ATTRIBUTE_VALUE: "The value does not match the custom attribute's type or options",
  ATTRIBUTES_DISABLED: "Custom attributes are not enabled for this record type",
  ATTRIBUTE_CONFLICT: "The record's attributes changed concurrently; reload the record and retry",
  INVALID_QUERY: "The query is invalid",
  SEGMENT_NOT_FOUND: "Segment not found",
  INVALID_SEGMENT: "Segments are not available for this record type",
  SEGMENT_INVALID:
    "The segment's saved filter no longer matches the record type's fields or custom attributes; update it",
  SEGMENT_LIMIT_REACHED: "The maximum number of segments in this scope is reached",
  QUERY_TOO_BROAD:
    "The query matches too many records in one of its conditions; narrow it with more specific conditions",
  WEBHOOK_NOT_FOUND: "Webhook not found",
  INVALID_WEBHOOK_URL: "The webhook URL is not allowed",
  INVALID_WEBHOOK_EVENT: "The webhook subscribes to an event this CRM configuration never emits",
  WEBHOOK_LIMIT_REACHED: "The maximum number of webhooks in this scope is reached",
  WEBHOOK_DELIVERY_NOT_FOUND: "Webhook delivery not found",
  WEBHOOK_SECRET_CONFLICT: "The webhook's secret was rotated concurrently; reload the webhook",
  WEBHOOK_DELIVERY_PENDING: "The delivery is still pending; it will be attempted again",
  WEBHOOK_EVENT_ERASED: "The event's data was erased; it can no longer be delivered",
  CONTACT_ERASURE_FAILED:
    "The contact's stored webhook events could not be completely erased; complete the erasure with crmEraseContact",
  CONTACT_EXPORT_FAILED: "The contact's data could not be exported; repeat the export",
  WEBHOOK_OUTBOX_NOT_ATOMIC:
    "The database adapter does not run transactions, so webhook events cannot be recorded atomically",
  INVALID_HOOK_RESULT: "A lifecycle hook returned invalid input",
});

export type CrmErrorCode = keyof typeof CRM_ERROR_CODES;

/**
 * Thrown synchronously (from `crm()`) or during Better Auth initialization
 * when the plugin configuration is invalid. Never thrown at request time.
 */
export class CrmConfigurationError extends Error {
  override readonly name = "CrmConfigurationError";
}
