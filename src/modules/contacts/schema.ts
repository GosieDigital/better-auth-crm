import type { DBFieldAttribute } from "better-auth/db";
import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  CRM_MODELS,
  lifecycleStageField,
  scopeField,
  timestampFields,
  versionField,
} from "../../core/schema";

/**
 * A contact is an **independent CRM record**: a person the CRM tracks, who
 * may never have registered with the application. Name, email and phone are
 * the contact's own CRM data, not copies of Better Auth `user` fields.
 *
 * Two optional, distinct references to Better Auth users:
 * - `ownerUserId`: the CRM operator the contact is assigned to.
 * - `linkedUserId`: the Better Auth identity of the contact itself, when the
 *   person has one. At most one contact per user **within a scope**; enforced
 *   by the service (a compound unique index is not portable: some databases
 *   treat `NULL`s as equal). `set null` on user deletion: deleting a user
 *   never deletes CRM data (`plugin.ts` also clears both references on
 *   adapters that do not enforce foreign keys).
 */
export function contactFields(options: ResolvedCrmOptions) {
  return {
    ...scopeField(),
    firstName: { type: "string", required: false },
    lastName: { type: "string", required: false },
    /** Normalized to lower case by the validation layer. Not unique. */
    email: { type: "string", required: false, index: true },
    phone: { type: "string", required: false },
    jobTitle: { type: "string", required: false },
    description: { type: "string", required: false },
    ...lifecycleStageField(options.lifecycle.models.contact),
    ownerUserId: {
      type: "string",
      required: false,
      index: true,
      references: { model: "user", field: "id", onDelete: "set null" },
    },
    linkedUserId: {
      type: "string",
      required: false,
      index: true,
      references: { model: "user", field: "id", onDelete: "set null" },
    },
    // Optional company (0..1) — only when the companies module is enabled.
    // `set null`: deleting a company keeps its contacts (the service also
    // detaches them explicitly for adapters without foreign keys).
    ...(options.modules.companies
      ? {
          companyId: {
            type: "string",
            required: false,
            index: true,
            references: { model: CRM_MODELS.company, field: "id", onDelete: "set null" },
          } satisfies DBFieldAttribute,
        }
      : {}),
    ...versionField(),
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function contactSchema(options: ResolvedCrmOptions): CrmSchema {
  return {
    [CRM_MODELS.contact]: {
      fields: contactFields(options),
      // Lookups within a scope: "contact with this email / linked to this user".
      indexes: [{ fields: ["scopeId", "email"] }, { fields: ["scopeId", "linkedUserId"] }],
    },
  };
}
