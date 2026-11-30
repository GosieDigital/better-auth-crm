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
