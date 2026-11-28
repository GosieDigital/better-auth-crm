import * as z from "zod";
import { RESERVED_ACTIVITY_PREFIX } from "../../core/activity-log";
import {
  dateInputSchema,
  idSchema,
  paginationSchema,
  storedDateInputSchema,
} from "../../validation/primitives";
import { CRM_ACTIVITY_RECORD_TYPES, CRM_TASK_STATUSES } from "./types";

const ACTIVITY_TYPE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/;

/**
 * User-defined activity type naming rule: starts with a letter or digit, then
 * letters, digits, `_`, `.`, `:` or `-`; max 100 chars. The `crm.` prefix is
 * reserved for built-in types (`CRM_ACTIVITY_TYPES`).
 * Examples: `feature_used`, `billing.invoice_paid`.
 */
export const activityTypeSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(ACTIVITY_TYPE_PATTERN, "Invalid activity type")
  .refine((type) => !type.startsWith(RESERVED_ACTIVITY_PREFIX), {
    message: `Activity types starting with "${RESERVED_ACTIVITY_PREFIX}" are reserved`,
  });

/**
 * Input schemas of the activity record endpoints. Fields are explicit (no
 * mass assignment): `z.object` strips unknown keys, so `scopeId`, `id`,
 * `completedAt` and timestamps can never be set, and `type` cannot change
 * after creation. Whether `status` / `dueAt` apply depends on the type, which
 * the service checks (`TASK_ONLY_FIELD`).
 */
export const activityRecordTypeSchema = z.enum(CRM_ACTIVITY_RECORD_TYPES);
export const taskStatusSchema = z.enum(CRM_TASK_STATUSES);
export const activityTitleSchema = z.string().trim().min(1).max(200);
export const activityDescriptionSchema = z.string().max(10_000);

export const createActivityInputSchema = z.object({
  type: activityRecordTypeSchema,
  title: activityTitleSchema,
  description: activityDescriptionSchema.optional(),
  occurredAt: storedDateInputSchema.optional(),
  status: taskStatusSchema.optional(),
  dueAt: storedDateInputSchema.optional(),
  ownerUserId: idSchema.optional(),
  contactId: idSchema.optional(),
  companyId: idSchema.optional(),
  dealId: idSchema.optional(),
});

export const updateActivityInputSchema = z.object({
  activityId: idSchema,
  title: activityTitleSchema.optional(),
  description: activityDescriptionSchema.nullable().optional(),
  occurredAt: storedDateInputSchema.optional(),
  status: taskStatusSchema.optional(),
  dueAt: storedDateInputSchema.nullable().optional(),
  ownerUserId: idSchema.nullable().optional(),
  contactId: idSchema.nullable().optional(),
  companyId: idSchema.nullable().optional(),
  dealId: idSchema.nullable().optional(),
});

export const getActivityInputSchema = z.object({ activityId: idSchema });

export const deleteActivityInputSchema = z.object({ activityId: idSchema });

export const listActivitiesInputSchema = paginationSchema.extend({
  type: activityRecordTypeSchema.optional(),
  status: taskStatusSchema.optional(),
  ownerUserId: idSchema.optional(),
  contactId: idSchema.optional(),
  companyId: idSchema.optional(),
  dealId: idSchema.optional(),
  occurredAfter: dateInputSchema.optional(),
  occurredBefore: dateInputSchema.optional(),
  dueAfter: dateInputSchema.optional(),
  dueBefore: dateInputSchema.optional(),
  sortBy: z.enum(["createdAt", "occurredAt"]).optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
});

/**
 * Timeline type filter: a built-in (`crm.`-prefixed) or user-defined type.
 * Same character rules as `activityTypeSchema`, but the reserved prefix is
 * allowed, because built-in entries are what the timeline mostly holds.
 */
export const timelineTypeFilterSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(ACTIVITY_TYPE_PATTERN, "Invalid activity type");

/** The subject fields of a timeline query; exactly one must be given. */
export const TIMELINE_SUBJECT_FIELDS = ["contactId", "companyId", "dealId"] as const;

/**
 * Query of `crmListTimeline`: exactly one subject (`contactId`, `companyId`
 * or `dealId`), an optional `type` equality filter and the shared
 * pagination fields. The schema does not depend on configuration; a subject
 * of a disabled module is rejected by the service like a missing record.
 */
export const listTimelineInputSchema = paginationSchema
  .extend({
    contactId: idSchema.optional(),
    companyId: idSchema.optional(),
    dealId: idSchema.optional(),
    type: timelineTypeFilterSchema.optional(),
  })
  .refine(
    (query) => TIMELINE_SUBJECT_FIELDS.filter((field) => query[field] !== undefined).length === 1,
    { message: "Exactly one of contactId, companyId or dealId is required" },
  );

/** Bounds of `crmTrackActivity` `properties` (portable across adapters' JSON columns). */
export const CRM_TRACK_PROPERTIES_LIMITS = {
  /** Maximum size of `JSON.stringify(properties)` in UTF-8 bytes (16 KiB). */
  maxBytes: 16 * 1024,
  /** Maximum nesting depth of objects and arrays (the top-level object is depth 1). */
  maxDepth: 10,
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Why `value` is not a JSON value that round-trips unchanged through
 * `JSON.stringify` / `JSON.parse` (strings, finite numbers, booleans, `null`,
 * arrays and plain objects), or `null` when it is. `undefined`, `Date`,
 * `bigint`, functions, symbols, `NaN` / `Infinity`, class instances and
 * cycles (caught by the depth bound) are rejected rather than silently
 * changed by serialization.
 */
function jsonValueProblem(value: unknown, depth: number): string | null {
  if (value === null || typeof value === "string" || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : "non-finite number";
  if (depth >= CRM_TRACK_PROPERTIES_LIMITS.maxDepth) return "nested too deeply";
  if (Array.isArray(value)) {
    for (const item of value) {
      const problem = jsonValueProblem(item, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  if (isPlainObject(value)) {
    // `__proto__` keys are dropped or turned into prototypes by object copies
    // and merges; symbol keys are dropped by `JSON.stringify`.
    if (Object.hasOwn(value, "__proto__")) return 'key "__proto__"';
    if (Object.getOwnPropertySymbols(value).length > 0) return "symbol key";
    for (const item of Object.values(value)) {
      const problem = jsonValueProblem(item, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  return value === undefined ? "undefined value" : `unsupported value (${typeof value})`;
}

/**
 * `properties` of a tracked timeline entry: a plain object of JSON values,
 * at most `CRM_TRACK_PROPERTIES_LIMITS.maxBytes` serialized and
 * `maxDepth` levels deep. Validates the caller's object itself (`z.custom`
 * does not copy it): a copying schema such as `z.record` would silently drop
 * a top-level `__proto__` key before it could be checked. `__proto__` and
 * symbol keys are rejected at every depth.
 */
export const trackPropertiesSchema = z
  .custom<Record<string, unknown>>(isPlainObject, "properties must be a plain object")
  .superRefine((value, ctx) => {
    const problem = jsonValueProblem(value, 0);
    if (problem) {
      ctx.addIssue({ code: "custom", message: `properties must be JSON-serializable: ${problem}` });
      return;
    }
    const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
    if (bytes > CRM_TRACK_PROPERTIES_LIMITS.maxBytes) {
      ctx.addIssue({
        code: "custom",
        message: `properties must be at most ${CRM_TRACK_PROPERTIES_LIMITS.maxBytes} bytes serialized`,
      });
    }
  })
  // A detached copy in exactly the form a JSON column stores (lossless for
  // every value accepted above), so later changes to the caller's object never
  // reach the stored row, the event payload or the result.
  .transform((value) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>);

/**
 * Input of the server-only `crmTrackActivity`. Exactly one subject
 * (`contactId`, `companyId` or `dealId`); `type` follows the user-defined
 * activity type rules (no `crm.` prefix). `scopeId` is validated by
 * `crmTrustedAccess`. Unknown keys are stripped.
 */
export const trackActivityInputSchema = z
  .object({
    scopeId: idSchema.optional(),
    contactId: idSchema.optional(),
    companyId: idSchema.optional(),
    dealId: idSchema.optional(),
    type: activityTypeSchema,
    properties: trackPropertiesSchema.optional(),
    occurredAt: storedDateInputSchema.optional(),
    actorUserId: idSchema.optional(),
  })
  .superRefine((input, ctx) => {
    const subjects = [input.contactId, input.companyId, input.dealId].filter(
      (id) => id !== undefined,
    );
    if (subjects.length !== 1) {
      ctx.addIssue({
        code: "custom",
        message: "Exactly one of contactId, companyId or dealId is required",
        path: ["contactId"],
      });
    }
  });
