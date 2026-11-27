/**
 * A CRM account: a company, customer organization, prospect or other
 * business entity tracked by the CRM. Stored as `crmAccount` to avoid
 * colliding with Better Auth's own `account` model.
 *
 * An account is **not** a Better Auth organization and does not require one.
 * `lifecycleStage` exists only when `lifecycle.models.account` is configured.
 */
export interface CrmAccountBase {
  id: string;
  /** CRM scope the account belongs to. Never changes. */
  scopeId: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CrmAccount<Stage extends string = never> = CrmAccountBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });
