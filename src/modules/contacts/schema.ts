import type { DBFieldAttribute } from "better-auth/db";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, lifecycleStageField, timestampFields } from "../../core/schema";

/**
 * Identity (name, email, image) lives on Better Auth's `user` and is never
 * copied here. The remaining columns are CRM-only data; all are nullable so
 * adding them never requires a data migration.
 */
export function contactFields(options: ResolvedCrmOptions) {
  return {
    userId: {
      type: "string",
      required: true,
      unique: true,
      references: { model: "user", field: "id", onDelete: "cascade" },
    },
    ...lifecycleStageField(options.lifecycle.models.contact),
    ownerUserId: {
      type: "string",
      required: false,
      index: true,
      references: { model: "user", field: "id", onDelete: "set null" },
    },
    jobTitle: { type: "string", required: false },
    phone: { type: "string", required: false },
    description: { type: "string", required: false },
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function contactSchema(options: ResolvedCrmOptions) {
  return {
    [CRM_MODELS.contact]: { fields: contactFields(options) },
  };
}
