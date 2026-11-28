import * as z from "zod";
import { RESERVED_ACTIVITY_PREFIX } from "../../core/activity-log";
import { dateInputSchema, idSchema, paginationSchema } from "../../validation/primitives";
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
  occurredAt: dateInputSchema.optional(),
  status: taskStatusSchema.optional(),
  dueAt: dateInputSchema.optional(),
  ownerUserId: idSchema.optional(),
  contactId: idSchema.optional(),
  companyId: idSchema.optional(),
  dealId: idSchema.optional(),
});

export const updateActivityInputSchema = z.object({
  activityId: idSchema,
  title: activityTitleSchema.optional(),
  description: activityDescriptionSchema.nullable().optional(),
  occurredAt: dateInputSchema.optional(),
  status: taskStatusSchema.optional(),
  dueAt: dateInputSchema.nullable().optional(),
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
