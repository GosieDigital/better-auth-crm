import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  CRM_MODELS,
  scopeField,
  subjectReferenceFields,
  timestampFields,
  versionField,
} from "../../core/schema";

/**
 * `crmNote` (ADR 0030): free-form text attached to exactly one contact,
 * company or deal. The subject references `cascade` (a note is removed with
 * its record); the author is a Better Auth user (`set null` on user
 * deletion). "Exactly one subject" is enforced by the service.
 */
export function noteSchema(options: ResolvedCrmOptions): CrmSchema {
  // "Notes of X, newest first" (`crmListNotes`), per enabled subject module.
  const subjectIndexes = [
    ...(options.modules.contacts ? [{ fields: ["contactId", "createdAt"] as const }] : []),
    ...(options.modules.companies ? [{ fields: ["companyId", "createdAt"] as const }] : []),
    ...(options.modules.deals ? [{ fields: ["dealId", "createdAt"] as const }] : []),
  ];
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
        ...versionField(),
        ...timestampFields(),
      },
      indexes: subjectIndexes,
    },
  };
}
