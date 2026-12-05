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
 * A CRM company is an independent CRM entity (a company, customer
 * organization, prospect, …). It does **not** reference Better Auth's
 * `organization` model and does not require the organization plugin
 * (ADR 0019, ADR 0020).
 *
 * - `ownerUserId`: the CRM operator (Better Auth user) the company is
 *   assigned to. Assignment, not identity. `set null` on user deletion.
 * - `domain`: lower-cased host name, indexed for lookups; **not** unique
 *   (deduplication is a future feature).
 */
export function companyFields(options: ResolvedCrmOptions) {
  return {
    ...scopeField(),
    name: { type: "string", required: true },
    description: { type: "string", required: false },
    domain: { type: "string", required: false, index: true },
    industry: { type: "string", required: false },
    website: { type: "string", required: false },
    phone: { type: "string", required: false },
    ...lifecycleStageField(options.lifecycle.models.company),
    ownerUserId: {
      type: "string",
      required: false,
      index: true,
      references: { model: "user", field: "id", onDelete: "set null" },
    },
    ...versionField(),
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function companySchema(options: ResolvedCrmOptions): CrmSchema {
  return {
    [CRM_MODELS.company]: {
      fields: companyFields(options),
      // Lookups within a scope: "company with this domain".
      indexes: [{ fields: ["scopeId", "domain"] }],
    },
  };
}
