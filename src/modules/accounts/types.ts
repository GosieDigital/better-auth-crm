/**
 * A CRM account: the customer-relationship profile of one Better Auth
 * organization. Named "account" in CRM vocabulary; stored as `crmAccount`
 * to avoid colliding with Better Auth's own `account` model.
 */
export interface CrmAccount<Stage extends string = string> {
  id: string;
  organizationId: string;
  lifecycleStage: Stage;
  createdAt: Date;
  updatedAt: Date;
}
