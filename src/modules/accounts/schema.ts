import type { DBFieldAttribute } from "better-auth/db";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, lifecycleStageField, scopeField, timestampFields } from "../../core/schema";

/**
 * A CRM account is an independent CRM entity (a company, customer
 * organization, prospect, …). It does **not** reference Better Auth's
 * `organization` model and does not require the organization plugin.
 * An optional mapping to a Better Auth organization is a future extension
 * (ADR 0019); it will be added as a nullable column, not as the identity.
 *
 * Schema only: the Accounts API is not implemented yet.
 */
export function accountFields(options: ResolvedCrmOptions) {
  return {
    ...scopeField(),
    name: { type: "string", required: true },
    ...lifecycleStageField(options.lifecycle.models.account),
    ...timestampFields(),
  } satisfies Record<string, DBFieldAttribute>;
}

export function accountSchema(options: ResolvedCrmOptions) {
  return {
    [CRM_MODELS.account]: { fields: accountFields(options) },
  };
}
