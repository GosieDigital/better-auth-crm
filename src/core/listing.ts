import { APIError } from "better-auth/api";
import type { DBAdapter, Where } from "better-auth/types";
import { CRM_PAGINATION } from "../validation/primitives";
import { CRM_ERROR_CODES } from "./errors";

/**
 * List endpoint foundation: tenant-scoped filters + opaque cursor pagination
 * on top of the Better Auth adapter (`findMany` with `where`, `sortBy`,
 * `limit`, `offset` — available in every supported Better Auth version).
 * See docs/architecture/crm-api-foundation.md.
 */

/** Response shape of every CRM list endpoint. `nextCursor` is `null` on the last page. */
export interface CrmPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** Values an explicit list filter may compare against (equality only). */
export type CrmFilterValue = string | number | boolean;

/**
 * Combines the server-determined tenant **scope** with validated, explicit
 * endpoint **filters** into one `where` list. Everything is AND-ed, so
 * filters can only narrow the scope, never widen it. `undefined` filters are
 * skipped. Filter keys must come from the endpoint's own Zod schema — never
 * pass raw client objects.
 */
export function crmListWhere(
  scope: readonly Where[],
  filters: Readonly<Record<string, CrmFilterValue | undefined>> = {},
): Where[] {
  if (scope.some((clause) => clause.connector === "OR")) {
    // Better Auth groups OR clauses separately; an OR in the scope could widen it.
    throw new Error("crmListWhere: scope clauses must not use the OR connector");
  }
  const where: Where[] = scope.map((clause) => ({ ...clause, connector: "AND" }));
  for (const [field, value] of Object.entries(filters)) {
    if (value === undefined) continue;
    where.push({ field, value, operator: "eq", connector: "AND" });
  }
  return where;
}

// Cursor v1 = base64url("o:<offset>"). Opaque to clients; the encoding may
// change (e.g. to keyset) without changing the public contract.
const CURSOR_PATTERN = /^o:(\d{1,9})$/;

function toBase64Url(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function encodeCrmCursor(offset: number): string {
  return toBase64Url(`o:${offset}`);
}

/** Decodes a cursor to an offset. Throws `BAD_REQUEST` / `INVALID_CURSOR`. */
export function decodeCrmCursor(cursor: string): number {
  let decoded: string | undefined;
  if (/^[A-Za-z0-9_-]+$/.test(cursor)) {
    try {
      decoded = atob(cursor.replace(/-/g, "+").replace(/_/g, "/"));
    } catch {
      decoded = undefined;
    }
  }
  const match = decoded ? CURSOR_PATTERN.exec(decoded) : null;
  if (!match?.[1]) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_CURSOR);
  return Number(match[1]);
}

/**
 * The page size to use: `CRM_PAGINATION.defaultLimit` when absent. Assumed
 * validated by `paginationSchema`; re-checked here as defense in depth.
 */
export function crmPageLimit(limit: number | undefined): number {
  const value = limit ?? CRM_PAGINATION.defaultLimit;
  if (!Number.isInteger(value) || value < 1 || value > CRM_PAGINATION.maxLimit) {
    throw new RangeError(`crmPageLimit: limit must be 1..${CRM_PAGINATION.maxLimit}`);
  }
  return value;
}

/**
 * One page of an already materialized, ordered list, with the same cursor
 * contract as `findCrmPage` (the offset counts items of `items` only).
 */
export function paginateCrmItems<T>(
  items: readonly T[],
  query: { limit?: number | undefined; cursor?: string | undefined },
): CrmPage<T> {
  const limit = crmPageLimit(query.limit);
  const offset = query.cursor === undefined ? 0 : decodeCrmCursor(query.cursor);
  const end = offset + limit;
  return {
    items: items.slice(offset, end),
    nextCursor: items.length > end ? encodeCrmCursor(end) : null,
  };
}

/**
 * Reads one page. `sortBy` is required; pick a field that rarely ties (e.g.
 * `createdAt`). There is no tiebreaker: databases without a stable order for
 * equal values (PostgreSQL) can repeat or skip tied rows across pages — see
 * docs/architecture/crm-api-foundation.md, "Known limitation: ties". `limit` defaults to
 * `CRM_PAGINATION.defaultLimit` and is assumed validated by
 * `paginationSchema`; it is re-checked here as defense in depth.
 */
export async function findCrmPage<T>(
  adapter: Pick<DBAdapter, "findMany">,
  query: {
    model: string;
    where: Where[];
    sortBy: { field: string; direction: "asc" | "desc" };
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<T>> {
  const limit = crmPageLimit(query.limit);
  const offset = query.cursor === undefined ? 0 : decodeCrmCursor(query.cursor);
  // One extra row tells whether another page exists, without a count query.
  const rows = await adapter.findMany<T>({
    model: query.model,
    where: query.where,
    sortBy: query.sortBy,
    limit: limit + 1,
    offset,
  });
  const hasMore = rows.length > limit;
  return {
    items: hasMore ? rows.slice(0, limit) : rows,
    nextCursor: hasMore ? encodeCrmCursor(offset + limit) : null,
  };
}
