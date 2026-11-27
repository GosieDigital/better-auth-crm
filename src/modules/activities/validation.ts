import * as z from "zod";
import { RESERVED_ACTIVITY_PREFIX } from "../../core/activity-log";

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
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/, "Invalid activity type")
  .refine((type) => !type.startsWith(RESERVED_ACTIVITY_PREFIX), {
    message: `Activity types starting with "${RESERVED_ACTIVITY_PREFIX}" are reserved`,
  });
