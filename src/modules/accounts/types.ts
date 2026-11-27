/**
 * A CRM account: a company, customer organization, prospect or other
 * business entity tracked by the CRM. Stored as `crmAccount` to avoid
 * colliding with Better Auth's own `account` model.
 *
 * An account is **not** a Better Auth organization and does not require one.
 * `ownerUserId` is the CRM operator it is assigned to (not an identity).
 * `lifecycleStage` exists only when `lifecycle.models.account` is configured.
 */
export interface CrmAccountBase {
  id: string;
  /** CRM scope the account belongs to. Never changes. */
  scopeId: string;
  name: string;
  description?: string | null;
  /** Lower-cased host name, e.g. `acme.com`. Not unique. */
  domain?: string | null;
  industry?: string | null;
  /** `http(s)` URL. */
  website?: string | null;
  phone?: string | null;
  /** CRM operator (Better Auth user) responsible for the account. */
  ownerUserId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CrmAccount<Stage extends string = never> = CrmAccountBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });

type StageField<Stage extends string> = [Stage] extends [never]
  ? unknown
  : { lifecycleStage?: Stage };

/** Input of `crmCreateAccount`. `ownerUserId` additionally requires `account:assign`. */
export type CreateAccountInput<Stage extends string = never> = {
  name: string;
  description?: string;
  domain?: string;
  industry?: string;
  website?: string;
  phone?: string;
  ownerUserId?: string;
} & StageField<Stage>;

/**
 * Input of `crmUpdateAccount`. `null` clears an optional field; omitted
 * fields are unchanged. `scopeId`, `id` and timestamps cannot be changed.
 */
export type UpdateAccountInput<Stage extends string = never> = {
  accountId: string;
  name?: string;
  description?: string | null;
  domain?: string | null;
  industry?: string | null;
  website?: string | null;
  phone?: string | null;
  ownerUserId?: string | null;
} & StageField<Stage>;

/** Query of `crmListAccounts`. Dates accept `Date` or ISO 8601 strings. */
export type ListAccountsInput<Stage extends string = never> = {
  limit?: number | string;
  cursor?: string;
  ownerUserId?: string;
  domain?: string;
  industry?: string;
  createdAfter?: Date | string;
  createdBefore?: Date | string;
} & StageField<Stage>;
