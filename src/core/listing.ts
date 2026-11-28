import { APIError } from "better-auth/api";
import type { DBAdapter, Where } from "better-auth/types";
import { CRM_PAGINATION } from "../validation/primitives";
import { CRM_ERROR_CODES } from "./errors";

/**
 * List endpoint foundation: tenant-scoped filters + opaque keyset cursor
 * pagination on top of the Better Auth adapter (`findMany` with `where`,
 * `sortBy` and `limit` — available in every supported Better Auth version).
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

/**
 * The order of a list. Pages are ordered by `(field, id)`: `id` breaks ties
 * between rows with the same `field` value and follows the same direction.
 * `type` is the field's type (`date` by default): cursors carry the last
 * row's value, and a cursor whose value has another type is rejected.
 */
export interface CrmSortBy {
  field: string;
  direction: "asc" | "desc";
  type?: "date" | "string" | undefined;
}

type SortValue = Date | string;
type RowId = string | number;

/** Position after which the next page starts. */
interface CrmCursorPosition {
  value: SortValue;
  /**
   * The last returned row's id, when rows with the same `value` may follow
   * it. Absent when the page ended a group of equal values: the next page
   * then starts at the next value.
   */
  id?: RowId | undefined;
}

// Cursor v2 = base64url(UTF-8 JSON { s: field, d: direction, t: type, v: value, i?: id }).
// Opaque to clients; the encoding may change without changing the public contract.

function toBase64Url(value: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function sortType(sortBy: CrmSortBy): "date" | "string" {
  return sortBy.type ?? "date";
}

/**
 * The sort value of a row, normalized to the sort field's type. Sort fields
 * are required columns: a missing value is a programming error.
 */
function sortValueOf(row: unknown, sortBy: CrmSortBy): SortValue {
  const raw = (row as Record<string, unknown>)[sortBy.field];
  if (sortType(sortBy) === "string") {
    if (typeof raw !== "string")
      throw new Error(`crm pagination: "${sortBy.field}" is not a string`);
    return raw;
  }
  const date = raw instanceof Date ? raw : new Date(raw as string | number);
  if (raw === null || raw === undefined || Number.isNaN(date.getTime())) {
    throw new Error(`crm pagination: "${sortBy.field}" is not a date`);
  }
  return date;
}

function idOf(row: unknown): RowId {
  const id = (row as Record<string, unknown>).id;
  if (typeof id === "string" || (typeof id === "number" && Number.isFinite(id))) return id;
  throw new Error("crm pagination: row without an id");
}

function compareValues(a: SortValue, b: SortValue): number {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareIds(a: RowId, b: RowId): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function sameValue(a: unknown, b: unknown, sortBy: CrmSortBy): boolean {
  return compareValues(sortValueOf(a, sortBy), sortValueOf(b, sortBy)) === 0;
}

export function encodeCrmCursor(sortBy: CrmSortBy, position: CrmCursorPosition): string {
  const value = position.value instanceof Date ? position.value.toISOString() : position.value;
  return toBase64Url(
    JSON.stringify({
      s: sortBy.field,
      d: sortBy.direction,
      t: sortType(sortBy),
      v: value,
      ...(position.id === undefined ? {} : { i: position.id }),
    }),
  );
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Decodes a cursor issued for `sortBy`. Throws `BAD_REQUEST` /
 * `INVALID_CURSOR` for anything else, including cursors of another sort
 * field, direction or value type, and cursors of the previous (offset)
 * format.
 */
export function decodeCrmCursor(cursor: string, sortBy: CrmSortBy): CrmCursorPosition {
  const invalid = () => APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_CURSOR);
  const json = fromBase64Url(cursor);
  let payload: unknown;
  try {
    payload = json === undefined ? undefined : JSON.parse(json);
  } catch {
    throw invalid();
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) throw invalid();
  const { s, d, t, v, i, ...rest } = payload as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw invalid();
  if (s !== sortBy.field || d !== sortBy.direction || t !== sortType(sortBy)) throw invalid();
  if (typeof v !== "string") throw invalid();
  let value: SortValue = v;
  if (t === "date") {
    if (!ISO_DATE.test(v)) throw invalid();
    value = new Date(v);
    if (Number.isNaN(value.getTime()) || value.toISOString() !== v) throw invalid();
  }
  if (i === undefined) return { value };
  const validId =
    (typeof i === "string" && i.length > 0 && i.length <= 255) ||
    (typeof i === "number" && Number.isSafeInteger(i));
  if (!validId) throw invalid();
  return { value, id: i as RowId };
}

/**
 * The cursor after `last` (the page's last row) when `next` (the row after
 * it) exists. The id is only needed when `next` shares `last`'s value.
 */
function cursorAfter(sortBy: CrmSortBy, last: unknown, next: unknown): string {
  return encodeCrmCursor(sortBy, {
    value: sortValueOf(last, sortBy),
    ...(sameValue(last, next, sortBy) ? { id: idOf(last) } : {}),
  });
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

/** Sorts rows in page order, `(sortBy.field, id)`, in JavaScript. Returns a new array. */
export function sortCrmItems<T>(items: readonly T[], sortBy: CrmSortBy): T[] {
  const sign = sortBy.direction === "asc" ? 1 : -1;
  return [...items].sort(
    (a, b) =>
      sign *
      (compareValues(sortValueOf(a, sortBy), sortValueOf(b, sortBy)) ||
        compareIds(idOf(a), idOf(b))),
  );
}

/**
 * One page of an already materialized list, ordered with `sortCrmItems`,
 * with the same cursor contract as `findCrmPage`.
 */
export function paginateCrmItems<T>(
  items: readonly T[],
  query: { sortBy: CrmSortBy; limit?: number | undefined; cursor?: string | undefined },
): CrmPage<T> {
  const { sortBy } = query;
  const limit = crmPageLimit(query.limit);
  let start = 0;
  if (query.cursor !== undefined) {
    const after = decodeCrmCursor(query.cursor, sortBy);
    const sign = sortBy.direction === "asc" ? 1 : -1;
    const index = items.findIndex((item) => {
      const order = sign * compareValues(sortValueOf(item, sortBy), after.value);
      if (order !== 0) return order > 0;
      return after.id !== undefined && sign * compareIds(idOf(item), after.id) > 0;
    });
    start = index === -1 ? items.length : index;
  }
  const page = items.slice(start, start + limit);
  const next = items[start + limit];
  return {
    items: page,
    nextCursor: next === undefined ? null : cursorAfter(sortBy, page[page.length - 1], next),
  };
}

/**
 * Length of the prefix of `rows` (ordered by the sort field only) whose
 * order is fully determined: it ends before the first group of rows sharing
 * a value, because the database returns such rows in no defined order. If
 * `truncated`, the last value's group may continue beyond `rows` and is
 * excluded too.
 */
function determinedPrefix(rows: readonly unknown[], sortBy: CrmSortBy, truncated: boolean): number {
  for (let index = 0; index + 1 < rows.length; index++) {
    if (sameValue(rows[index], rows[index + 1], sortBy)) return index;
  }
  return truncated ? rows.length - 1 : rows.length;
}

/**
 * Reads one page in `(sortBy.field, id)` order — deterministic even when
 * many rows share the sort value — with keyset cursors: a page starts after
 * the previous page's last row, so rows inserted or deleted between requests
 * never shift other rows across pages.
 *
 * Better Auth's adapter sorts by one field, so the `(field, id)` order is
 * assembled from AND-only queries (scope, filters and list constraints
 * combine as before):
 * - rows with the sort value `v` (ties) are read with `field = v`, sorted by
 *   `id` in the database (after the cursor's id, if any);
 * - rows after `v` are read with `field > v` (`<` descending), sorted by
 *   `field`. Only rows whose value is unique within the result are used; at
 *   the first tie the tied value is read by `id` as above.
 *
 * Usually one query per page, two when the page boundary falls inside a
 * group of equal values, more only when a page spans several such groups.
 *
 * The memory adapter compares strings with `<`/`>` but sorts them with
 * `localeCompare`, so its order cannot be continued with range queries; it
 * scans the whole table on every query anyway, so its rows are read at once
 * and paginated in JavaScript (`sortCrmItems` + `paginateCrmItems`).
 *
 * `limit` defaults to `CRM_PAGINATION.defaultLimit` and is assumed
 * validated by `paginationSchema`; it is re-checked here as defense in depth.
 * The sort field must be a required (non-null) column.
 */
export async function findCrmPage<T>(
  adapter: Pick<DBAdapter, "id" | "findMany">,
  query: {
    model: string;
    where: Where[];
    sortBy: CrmSortBy;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<T>> {
  const { model, where, sortBy } = query;
  const limit = crmPageLimit(query.limit);
  const after = query.cursor === undefined ? undefined : decodeCrmCursor(query.cursor, sortBy);

  if (adapter.id === "memory") {
    const rows = await adapter.findMany<T>({ model, where, limit: Number.MAX_SAFE_INTEGER });
    return paginateCrmItems(sortCrmItems(rows, sortBy), { ...query, limit });
  }

  const beyond = sortBy.direction === "asc" ? "gt" : "lt";
  const order = { field: sortBy.field, direction: sortBy.direction };
  // One extra row tells whether another page exists, without a count query.
  const wanted = limit + 1;
  const rows: T[] = [];
  /** A value whose rows (after `afterId`) are read next, in id order. */
  let tied: { value: SortValue; afterId?: RowId | undefined } | undefined =
    after?.id === undefined ? undefined : { value: after.value, afterId: after.id };
  /** All rows not read yet have a value beyond this one (or equal to `tied.value`). */
  let bound = after?.value;

  // Every two rounds add at least one row or end the page, so this bound only
  // trips if the adapter ignored a clause (fail loudly rather than loop).
  for (let round = 0; rows.length < wanted; round++) {
    if (round > 2 * wanted)
      throw new Error("findCrmPage: the adapter did not apply a range clause");
    if (tied) {
      const missing = wanted - rows.length;
      const group = await adapter.findMany<T>({
        model,
        where: [
          ...where,
          { field: sortBy.field, operator: "eq", value: tied.value, connector: "AND" },
          ...(tied.afterId === undefined
            ? []
            : [{ field: "id", operator: beyond, value: tied.afterId, connector: "AND" } as const]),
        ],
        sortBy: { field: "id", direction: sortBy.direction },
        limit: missing,
      });
      rows.push(...group);
      if (group.length === missing) break;
      bound = tied.value;
      tied = undefined;
    }
    const missing = wanted - rows.length;
    const next = await adapter.findMany<T>({
      model,
      where: [
        ...where,
        ...(bound === undefined
          ? []
          : [{ field: sortBy.field, operator: beyond, value: bound, connector: "AND" } as const]),
      ],
      sortBy: order,
      limit: missing + 1,
    });
    const usable = determinedPrefix(next, sortBy, next.length > missing);
    rows.push(...next.slice(0, usable));
    if (rows.length >= wanted || usable === next.length) break;
    tied = { value: sortValueOf(next[usable], sortBy) };
  }

  const items = rows.slice(0, limit);
  const next = rows[limit];
  return {
    items,
    nextCursor: next === undefined ? null : cursorAfter(sortBy, items[items.length - 1], next),
  };
}
