import * as z from "zod";

/**
 * Activity type naming rule: starts with a letter or digit, then letters,
 * digits, `_`, `.`, `:` or `-`. Max 100 chars. Examples: `feature_used`,
 * `billing.invoice_paid`.
 */
export const activityTypeSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/, "Invalid activity type");
