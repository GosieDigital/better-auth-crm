export interface CrmTag {
  id: string;
  /** CRM scope; tags are never shared between scopes. */
  scopeId: string;
  name: string;
  /** Stable identifier derived from `name`; unique within the scope. */
  slug: string;
  color?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Relationship entity: tag ↔ contact. */
export interface CrmContactTag {
  id: string;
  contactId: string;
  tagId: string;
  createdAt: Date;
}

/** Relationship entity: tag ↔ deal. */
export interface CrmDealTag {
  id: string;
  dealId: string;
  tagId: string;
  createdAt: Date;
}

/** Relationship entity: tag ↔ company. */
export interface CrmCompanyTag {
  id: string;
  companyId: string;
  tagId: string;
  createdAt: Date;
}
