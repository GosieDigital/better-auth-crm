/**
 * A tag: a label shared by every CRM user of one scope (never owned by a
 * user). Identity within the scope is `slug`, the normalized form of `name`
 * (see `crmTagSlug`): two tags whose names differ only in case or whitespace
 * cannot coexist in one scope.
 */
export interface CrmTag {
  id: string;
  /** CRM scope; tags are never shared between scopes. */
  scopeId: string;
  /** Display name: trimmed, inner whitespace collapsed, case preserved. */
  name: string;
  /**
   * Normalized `name` (NFKC, lowercase, whitespace runs → `-`); unique within
   * the scope and recomputed when the tag is renamed. Use `id` as the stable
   * identifier.
   */
  slug: string;
  /** `#rgb` / `#rrggbb` presentation hint; the plugin never renders it. */
  color?: string | null;
  description?: string | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

/** CRM records that can carry tags. */
export const CRM_TAGGABLE_TYPES = ["contact", "company", "deal", "activity"] as const;
export type CrmTaggableType = (typeof CRM_TAGGABLE_TYPES)[number];

/**
 * One tag on one record, as returned by the Tags API. Stored in one join
 * table per record type (`crmContactTag`, `crmCompanyTag`, `crmDealTag`,
 * `crmActivityRecordTag`).
 */
export interface CrmTagAssignment {
  id: string;
  tagId: string;
  entityType: CrmTaggableType;
  entityId: string;
  createdAt: Date;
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

/** Relationship entity: tag ↔ activity record. */
export interface CrmActivityRecordTag {
  id: string;
  activityId: string;
  tagId: string;
  createdAt: Date;
}

/** Body of `crmCreateTag`. */
export type CreateTagInput = {
  name: string;
  color?: string | undefined;
  description?: string | undefined;
};

/** Body of `crmUpdateTag`. `null` clears an optional field. */
export type UpdateTagInput = {
  tagId: string;
  name?: string | undefined;
  color?: string | null | undefined;
  description?: string | null | undefined;
};

/** Query of `crmListTags`. `name` matches the normalized name exactly. */
export type ListTagsInput = {
  limit?: number | undefined;
  cursor?: string | undefined;
  name?: string | undefined;
};

/** Body of `crmAssignTag` / `crmUnassignTag`. */
export type TagAssignmentInput = {
  tagId: string;
  entityType: CrmTaggableType;
  entityId: string;
};

/** Query of `crmListRecordTags`: the tags of one record. */
export type ListRecordTagsInput = {
  entityType: CrmTaggableType;
  entityId: string;
  limit?: number | undefined;
  cursor?: string | undefined;
};

/** Query of `crmListTaggedRecords`: the records of one type carrying a tag. */
export type ListTaggedRecordsInput = {
  tagId: string;
  entityType: CrmTaggableType;
  limit?: number | undefined;
  cursor?: string | undefined;
};
