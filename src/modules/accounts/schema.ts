import type { DBFieldAttribute } from "better-auth/db";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, lifecycleStageField, timestampFields } from "../../core/schema";

export function accountFields(options: ResolvedCrmOptions) {
  return {
    organizationId: {
      type: "string",
      required: true,
      unique: true,
      references: { model: "organization", field: "id", onDelete: "cascade" },
    },
    ...lifecycleStageField(options.lifecycle.models.account),
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function accountSchema(options: ResolvedCrmOptions) {
  return {
    [CRM_MODELS.account]: { fields: accountFields(options) },
  };
}
