import type { DBFieldAttribute } from "better-auth/db";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, timestampFields } from "../../core/schema";

export function accountFields(options: ResolvedCrmOptions) {
  return {
    organizationId: {
      type: "string",
      required: true,
      unique: true,
      references: { model: "organization", field: "id", onDelete: "cascade" },
    },
    lifecycleStage: {
      type: "string",
      required: true,
      index: true,
      defaultValue: options.lifecycle.defaultStage,
    },
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function accountSchema(options: ResolvedCrmOptions) {
  return {
    [CRM_MODELS.account]: { fields: accountFields(options) },
  };
}
