import type { DBFieldAttribute } from "better-auth/db";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, lifecycleStageField, timestampFields } from "../../core/schema";

export function contactFields(options: ResolvedCrmOptions) {
  return {
    userId: {
      type: "string",
      required: true,
      unique: true,
      references: { model: "user", field: "id", onDelete: "cascade" },
    },
    ...lifecycleStageField(options.lifecycle.models.contact),
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function contactSchema(options: ResolvedCrmOptions) {
  return {
    [CRM_MODELS.contact]: { fields: contactFields(options) },
  };
}
