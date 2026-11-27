/**
 * A CRM account: the customer-relationship profile of one Better Auth
 * organization. Stored as `crmAccount` to avoid colliding with Better Auth's
 * own `account` model.
 *
 * `lifecycleStage` exists only when `lifecycle.models.account` is configured.
 */
export interface CrmAccountBase {
  id: string;
  organizationId: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CrmAccount<Stage extends string = never> = CrmAccountBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });
