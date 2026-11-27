import type { DBFieldAttribute } from "better-auth/db";
import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, scopeField, subjectReferenceFields } from "../../core/schema";

export function activitySchema(options: ResolvedCrmOptions): CrmSchema {
  const fields: Record<string, DBFieldAttribute> = {
    ...scopeField(),
    ...subjectReferenceFields(options),
    type: { type: "string", required: true, index: true },
    properties: { type: "json", required: false },
    occurredAt: { type: "date", required: true, defaultValue: () => new Date() },
    actorUserId: {
      type: "string",
      required: false,
      references: { model: "user", field: "id", onDelete: "set null" },
    },
    createdAt: { type: "date", required: true, input: false, defaultValue: () => new Date() },
  };
  return {
    [CRM_MODELS.activity]: {
      fields,
      // Timeline queries: "activities of X, newest first".
      indexes: [
        ...(options.modules.contacts ? [{ fields: ["contactId", "occurredAt"] as const }] : []),
        ...(options.modules.companies ? [{ fields: ["companyId", "occurredAt"] as const }] : []),
        ...(options.modules.deals ? [{ fields: ["dealId", "occurredAt"] as const }] : []),
      ],
    },
  };
}
