/**
 * DRAFT types for segmentation. A segment is a named, serializable filter over
 * contacts or companies. The filter AST mirrors Better Auth adapter `where`
 * clauses (same operators, AND/OR connector) so it compiles down to them
 * directly and only uses operators every adapter can express.
 * Not implemented — subject to change.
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

export interface CrmSegmentCondition {
  field: string;
  operator: CrmSegmentOperator;
  value: string | number | boolean | Date | readonly (string | number)[];
}

export interface CrmSegmentFilter {
  /** Logical combination of the conditions. Nested groups are out of scope for v1. */
  connector: "AND" | "OR";
  conditions: readonly CrmSegmentCondition[];
}

export interface CrmSegment {
  id: string;
  name: string;
  slug: string;
  entity: "contact" | "company";
  filter: CrmSegmentFilter;
  createdAt: Date;
  updatedAt: Date;
}
