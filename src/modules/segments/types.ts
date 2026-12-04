import type { CrmQueryFilter, CrmQuerySort } from "../../core/query/types";

/**
 * Segments (ADR 0033): named, saved query-model filters over one record type,
 * evaluated server-side whenever their members are read. Membership is never
 * cached, so it always reflects the current records, attributes and policy.
 */

/** Record types a segment can select. */
export const CRM_SEGMENT_ENTITIES = ["contact", "company", "deal"] as const;

export type CrmSegmentEntity = (typeof CRM_SEGMENT_ENTITIES)[number];

/** A stored segment. `entityType` never changes. */
export interface CrmSegment {
  id: string;
  scopeId: string;
  entityType: CrmSegmentEntity;
  name: string;
  description: string | null;
  /** The saved filter, in the query model's language (`crmQueryContacts` …). */
  filter: CrmQueryFilter;
  /** Better Auth user who created the segment; `null` once that user is deleted. */
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

export interface CreateSegmentInput {
  entityType: CrmSegmentEntity;
  name: string;
  description?: string;
  filter: CrmQueryFilter;
}

export interface UpdateSegmentInput {
  segmentId: string;
  name?: string;
  /** `null` clears the description. */
  description?: string | null;
  filter?: CrmQueryFilter;
}

export interface ListSegmentsInput {
  entityType?: CrmSegmentEntity;
  limit?: number | string;
  cursor?: string;
}

/** Body of `crmListSegmentMembers`: the segment, and the query's sort and page. */
export interface ListSegmentMembersInput {
  segmentId: string;
  sortBy?: CrmQuerySort;
  limit?: number;
  cursor?: string;
}

/*
 * Compatibility exports (ADR 0033, "Compatibility with the 0.1.1 draft
 * types"). 0.1.1 published these draft types although the module could not be
 * enabled; they are kept verbatim so code that imports them still compiles.
 * Nothing in the plugin reads or produces them.
 */

/**
 * @deprecated Draft type retained for compatibility with 0.1.1; segments never
 * used it. Use `CrmQueryOperator` (the query model's operators) instead.
 */
export type CrmSegmentOperator =
  | "eq"
  | "ne"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "in"
  | "not_in"
  | "contains"
  | "starts_with"
  | "ends_with";

/**
 * @deprecated Draft type retained for compatibility with 0.1.1; segments never
 * used it. Use `CrmQueryCondition` (the query model's conditions) instead.
 */
export interface CrmSegmentCondition {
  field: string;
  operator: CrmSegmentOperator;
  value: string | number | boolean | Date | readonly (string | number)[];
}

/**
 * @deprecated Draft type retained for compatibility with 0.1.1; segments never
 * used it. A segment's `filter` is a `CrmQueryFilter`: use that instead.
 */
export interface CrmSegmentFilter {
  /** Logical combination of the conditions. Nested groups are out of scope for v1. */
  connector: "AND" | "OR";
  conditions: readonly CrmSegmentCondition[];
}
