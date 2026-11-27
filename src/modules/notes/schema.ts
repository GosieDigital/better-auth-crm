import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, scopeField, subjectReferenceFields, timestampFields } from "../../core/schema";

export function noteSchema(options: ResolvedCrmOptions): CrmSchema {
  return {
    [CRM_MODELS.note]: {
      fields: {
        ...scopeField(),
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
