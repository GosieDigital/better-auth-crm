import type { CrmActivityProperties } from "../../core/activity-log";

/**
 * An immutable entry on a contact's, company's or deal's timeline.
 * Exactly one of `contactId` / `companyId` / `dealId` is set.
 * Built-in types use the reserved `crm.` prefix (see `CRM_ACTIVITY_TYPES`).
 */
export interface CrmActivity<Properties extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  /** CRM scope; always the scope of the record it describes. */
  scopeId: string;
  contactId?: string | null;
  companyId?: string | null;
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

/**
 * Input of the **server-only** `crmTrackActivity`: one application-defined
 * timeline entry (`crmActivity`) for exactly one contact, company or deal.
 *
 * - `scopeId`: the CRM scope, named by trusted code. Optional in
 *   single-scope mode (must then be `"default"`), required with a scope
 *   resolver.
 * - `type`: an application event name (`feature_used`,
 *   `billing.invoice_paid`); the `crm.` prefix is reserved.
 * - `properties`: a plain JSON object (≤ 16 KiB serialized, ≤ 10 levels
 *   deep). Typed per `type` through `CrmActivityTypeRegistry`: check a
 *   literal input with `satisfies TrackActivityInput<"feature_used">`.
 * - `occurredAt`: when it happened (default: now).
 * - `actorUserId`: the Better Auth user who caused it, if any.
 */
export type TrackActivityInput<T extends string = string> = {
  scopeId?: string;
  type: T;
  properties?: CrmActivityProperties<T>;
  occurredAt?: Date | string;
  actorUserId?: string;
} & (
  | { contactId: string; companyId?: never; dealId?: never }
  | { companyId: string; contactId?: never; dealId?: never }
  | { dealId: string; contactId?: never; companyId?: never }
);

/** Types of activity records. Validated server-side; not extensible through input. */
export const CRM_ACTIVITY_RECORD_TYPES = ["call", "meeting", "email", "task"] as const;
export type CrmActivityRecordType = (typeof CRM_ACTIVITY_RECORD_TYPES)[number];

/** Status of a `task` activity record. Other types have no status. */
export const CRM_TASK_STATUSES = ["open", "completed", "cancelled"] as const;
export type CrmTaskStatus = (typeof CRM_TASK_STATUSES)[number];

/**
 * An activity record: a call, meeting, email or task managed by CRM users
 * (`crmCreateActivity` …), stored in `crmActivityRecord`. Not to be confused
 * with `CrmActivity`, the system timeline entry written by the CRM itself.
 *
 * - Links are optional and independent: an activity may concern a contact, a
 *   company and a deal at once, or none of them. Deleting a linked record
 *   keeps the activity and clears that link.
 * - `status`, `dueAt` and `completedAt` apply to tasks only (`null`
 *   otherwise). `completedAt` is set by the server exactly when `status` is
 *   `completed`.
 * - `ownerUserId` is the CRM operator responsible for the activity — an
 *   assignment, not an identity and not the access scope.
 */
export interface CrmActivityRecord {
  id: string;
  /** CRM scope the activity belongs to. Never changes. */
  scopeId: string;
  /** Immutable after creation. */
  type: CrmActivityRecordType;
  title: string;
  description?: string | null;
  status?: CrmTaskStatus | null;
  dueAt?: Date | null;
  completedAt?: Date | null;
  /** When the call, meeting or email happened (or is scheduled); for tasks, when logged unless given. */
  occurredAt: Date;
  /** CRM operator (Better Auth user) responsible for the activity. */
  ownerUserId?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  dealId?: string | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

/**
 * Input of `crmCreateActivity`. `status` and `dueAt` are allowed for tasks
 * only (`TASK_ONLY_FIELD` otherwise); a task starts `open` unless given.
 * `ownerUserId` additionally requires `activity:assign`; each link requires
 * read access to the linked record. Dates accept `Date` or ISO 8601 strings.
 */
export type CreateActivityInput = {
  type: CrmActivityRecordType;
  title: string;
  description?: string;
  occurredAt?: Date | string;
  status?: CrmTaskStatus;
  dueAt?: Date | string;
  ownerUserId?: string;
  contactId?: string;
  companyId?: string;
  dealId?: string;
};

/**
 * Input of `crmUpdateActivity`. `null` clears an optional field or link;
 * omitted fields are unchanged. `type`, `scopeId`, `completedAt` and
 * timestamps cannot be set.
 */
export type UpdateActivityInput = {
  activityId: string;
  title?: string;
  description?: string | null;
  occurredAt?: Date | string;
  status?: CrmTaskStatus;
  dueAt?: Date | string | null;
  ownerUserId?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  dealId?: string | null;
};

/** Query of `crmListActivities`. Dates accept `Date` or ISO 8601 date-time strings. */
export type ListActivitiesInput = {
  limit?: number | string;
  cursor?: string;
  type?: CrmActivityRecordType;
  status?: CrmTaskStatus;
  ownerUserId?: string;
  contactId?: string;
  companyId?: string;
  dealId?: string;
  occurredAfter?: Date | string;
  occurredBefore?: Date | string;
  dueAfter?: Date | string;
  dueBefore?: Date | string;
  sortBy?: "createdAt" | "occurredAt";
  sortDirection?: "asc" | "desc";
};

/**
 * Query of `crmListTimeline`: exactly one subject (`contactId`, `companyId`
 * or `dealId`), an optional `type` filter (built-in `crm.*` or
 * application-defined) and the shared pagination fields. Entries are
 * returned newest first (`occurredAt` descending).
 */
export type ListTimelineInput = {
  limit?: number | string;
  cursor?: string;
  type?: string;
} & (
  | { contactId: string; companyId?: never; dealId?: never }
  | { companyId: string; contactId?: never; dealId?: never }
  | { dealId: string; contactId?: never; companyId?: never }
);
