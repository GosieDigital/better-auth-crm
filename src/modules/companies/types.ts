import type { CrmAttributesInput, CrmAttributesOf } from "../custom-attributes/types";
/**
 * A CRM company: a business, customer organization, prospect or partner
 * tracked by the CRM. Deliberately not called "account": Better Auth already
 * has an `account` model (sign-in methods), and the CRM never reuses that
 * name. Stored as `crmCompany`, like every CRM model (`crm` prefix).
 *
 * A company is **not** a Better Auth organization and does not require one.
 * `ownerUserId` is the CRM operator it is assigned to (not an identity).
 * `lifecycleStage` exists only when `lifecycle.models.company` is configured.
 */
export interface CrmCompanyBase {
  id: string;
  /** CRM scope the company belongs to. Never changes. */
  scopeId: string;
  name: string;
  description?: string | null;
  /** Lower-cased host name, e.g. `acme.com`. Not unique. */
  domain?: string | null;
  industry?: string | null;
  /** `http(s)` URL. */
  website?: string | null;
  phone?: string | null;
  /** CRM operator (Better Auth user) responsible for the company. */
  ownerUserId?: string | null;
  /** Custom attribute values (ADR 0033). Present when `customAttributes` is enabled. */
  attributes?: CrmAttributesOf<"company">;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

export type CrmCompany<Stage extends string = never> = CrmCompanyBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });

type StageField<Stage extends string> = [Stage] extends [never]
  ? unknown
  : { lifecycleStage?: Stage };

/** Input of `crmCreateCompany`. `ownerUserId` additionally requires `company:assign`. */
export type CreateCompanyInput<Stage extends string = never> = {
  name: string;
  description?: string;
  domain?: string;
  industry?: string;
  website?: string;
  phone?: string;
  ownerUserId?: string;
  /** Custom attribute values (`customAttributes: true`); `null` leaves one unset. */
  attributes?: CrmAttributesInput<"company">;
} & StageField<Stage>;

/**
 * Input of `crmUpdateCompany`. `null` clears an optional field; omitted
 * fields are unchanged. `scopeId`, `id` and timestamps cannot be changed.
 */
export type UpdateCompanyInput<Stage extends string = never> = {
  companyId: string;
  name?: string;
  description?: string | null;
  domain?: string | null;
  industry?: string | null;
  website?: string | null;
  phone?: string | null;
  ownerUserId?: string | null;
  /** Custom attribute values to set; `null` clears one. Keys not given are unchanged. */
  attributes?: CrmAttributesInput<"company">;
} & StageField<Stage>;

/** Query of `crmListCompanies`. Dates accept `Date` or ISO 8601 strings. */
export type ListCompaniesInput<Stage extends string = never> = {
  limit?: number | string;
  cursor?: string;
  ownerUserId?: string;
  domain?: string;
  industry?: string;
  createdAfter?: Date | string;
  createdBefore?: Date | string;
} & StageField<Stage>;
