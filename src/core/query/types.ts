/**
 * The CRM query model (ADR 0033): one validated filter language over the
 * standard fields and custom attributes of contacts, companies and deals,
 * used by the `crmQuery*` endpoints (and, later, segments).
 *
 * A filter is data, never code: it is validated field by field and operator
 * by operator, and compiled by the CRM into adapter queries. It is never
 * passed to an adapter as is.
 */

/** Comparison operators. Which apply depends on the field's type. */
export const CRM_QUERY_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "notIn",
  "contains",
  "startsWith",
  "endsWith",
  "isNull",
  "isNotNull",
] as const;

export type CrmQueryOperator = (typeof CRM_QUERY_OPERATORS)[number];

/** A value in a condition. Dates may be `Date`s or ISO 8601 date-time strings. */
export type CrmQueryValue = string | number | boolean | Date;

/**
 * One condition. `field` is a standard field of the record type (e.g.
 * `email`, `lifecycleStage`, `amount`) or `attributes.<key>` for a custom
 * attribute. `value` is a list for `in` / `notIn` and absent for
 * `isNull` / `isNotNull`.
 */
export interface CrmQueryCondition {
  field: string;
  op: CrmQueryOperator;
  value?: CrmQueryValue | CrmQueryValue[];
}

/** A condition, or a group whose members must all (`and`) or any (`or`) match. */
export type CrmQueryFilter =
  | CrmQueryCondition
  | { and: CrmQueryFilter[] }
  | { or: CrmQueryFilter[] };

/** Fields a query can sort by. */
export interface CrmQuerySort {
  field: string;
  direction?: "asc" | "desc";
}

/** Body of `crmQueryContacts`, `crmQueryCompanies` and `crmQueryDeals`. */
export interface CrmQueryInput {
  filter?: CrmQueryFilter;
  sortBy?: CrmQuerySort;
  limit?: number;
  cursor?: string;
}

/** Bounds of a query (ADR 0033). Exported so applications can mirror them. */
export const CRM_QUERY_LIMITS = {
  /** Nesting of `and` / `or` groups, the root counting as 1. */
  maxDepth: 4,
  /** Conditions in one filter. */
  maxConditions: 20,
  /** Values of one `in` / `notIn` list. */
  maxValues: 100,
  /** Characters of one string value. */
  maxStringLength: 255,
  /**
   * Records one condition or group that cannot be answered by the final
   * page query may match (attribute conditions, `or` groups). Above it the
   * query fails with `400 QUERY_TOO_BROAD`: narrow it.
   */
  maxMatches: 5000,
} as const;
