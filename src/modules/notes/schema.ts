import type { BetterAuthPluginDBSchema } from "better-auth/db";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, subjectReferenceFields, timestampFields } from "../../core/schema";

export function noteSchema(options: ResolvedCrmOptions): BetterAuthPluginDBSchema {
  return {
    [CRM_MODELS.note]: {
      fields: {
        ...subjectReferenceFields(options),
        authorUserId: {
          type: "string",
          required: false,
          references: { model: "user", field: "id", onDelete: "set null" },
        },
        content: { type: "string", required: true },
        ...timestampFields(),
      },
    },
  };
}
