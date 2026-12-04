import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import { CRM_ERROR_CODES, type CrmRawError } from "./errors";

/**
 * Compare-and-set update of one CRM record, with the adapter's ordinary
 * `update` (no SQL, no reliance on isolation levels): the write applies only
 * while `guard.field` still holds `guard.expected` — the value a decision
 * (e.g. a lifecycle transition check) was made against. One conditional
 * UPDATE is atomic, so of two requests decided on the same stale value at
 * most one is written.
 *
 * Without a guard this is a plain update by `where`.
 *
 * The result is checked by content, not only for null: `update` returns null
 * when nothing matched on most adapters, but Better Auth 1.6's MySQL adapter
 * re-selects the row by id regardless of the match. A guarded write therefore
 * counts as applied only if the returned row holds every updated value.
 * (`updateMany` counts are not portable either.) This mirrors deal stage moves
 * (`modules/deals/service.ts › moveDealStage`).
 *
 * `unchangedSince` adds optimistic concurrency: the write applies only while
 * the record's `updatedAt` is still that value, i.e. nobody changed the record
 * since it was loaded (used when lifecycle hooks decided on the loaded record,
 * ADR 0035). The write then sets `updatedAt` itself.
 *
 * When the write did not apply, the record is re-read in the same
 * transaction: gone → `404 notFound`; `guard.field` changed → `409 conflict`;
 * otherwise (only `updatedAt` changed) → `409 RECORD_CONFLICT`. Callers must
 * have authorized the action on the in-scope record before, so no answer
 * reveals anything new.
 */
export async function updateCrmRecordIf<T extends object>(
  trx: Pick<DBTransactionAdapter, "update" | "findOne">,
  input: {
    model: string;
    /** Identifies the record: id and scope. */
    where: Where[];
    update: Record<string, unknown>;
    guard?: { field: string; expected: string | null } | undefined;
    /** The `updatedAt` the record must still have (see above). */
    unchangedSince?: Date | undefined;
    notFound: CrmRawError;
    /** When `guard.field` changed. Defaults to `RECORD_CONFLICT`. */
    conflict?: CrmRawError;
  },
): Promise<T> {
  const { model, where, guard, unchangedSince } = input;
  const update =
    unchangedSince && input.update.updatedAt === undefined
      ? { ...input.update, updatedAt: new Date() }
      : input.update;
  const conditions = [
    ...where,
    ...(guard ? [{ field: guard.field, value: guard.expected }] : []),
    ...crmUnchangedSinceWhere(unchangedSince),
  ];
  const guarded = guard !== undefined || unchangedSince !== undefined;
  const written = await trx.update<T>({ model, where: conditions, update });
  if (written && (!guarded || holdsAll(written as Record<string, unknown>, update))) {
    return written;
  }
  if (!guarded) throw APIError.from("NOT_FOUND", input.notFound);
  const latest = await trx.findOne<Record<string, unknown>>({ model, where });
  if (!latest) throw APIError.from("NOT_FOUND", input.notFound);
  if (guard && !sameValue(latest[guard.field], guard.expected)) {
    throw APIError.from("CONFLICT", input.conflict ?? CRM_ERROR_CODES.RECORD_CONFLICT);
  }
  throw APIError.from(
    "CONFLICT",
    unchangedSince
      ? CRM_ERROR_CODES.RECORD_CONFLICT
      : (input.conflict ?? CRM_ERROR_CODES.RECORD_CONFLICT),
  );
}

/**
 * `updatedAt = since`, written as a closed range (`>=` and `<=`): adapters
 * compare dates in ranges consistently, while equality on a `Date` is not
 * portable (Better Auth's memory adapter compares by reference). No
 * conditions when `since` is undefined.
 */
export function crmUnchangedSinceWhere(since: Date | undefined): Where[] {
  if (!since) return [];
  return [
    { field: "updatedAt", operator: "gte", value: since },
    { field: "updatedAt", operator: "lte", value: since },
  ];
}

function holdsAll(row: Record<string, unknown>, update: Record<string, unknown>): boolean {
  return Object.entries(update).every(([field, value]) => sameValue(row[field], value));
}

/** Dates by time, everything else strictly; `undefined` and `null` are equal. */
function sameValue(stored: unknown, input: unknown): boolean {
  if (stored instanceof Date || input instanceof Date) {
    const a = stored == null ? null : new Date(stored as Date).getTime();
    const b = input == null ? null : new Date(input as Date).getTime();
    return a === b;
  }
  return (stored ?? null) === (input ?? null);
}

/**
 * Inside a write transaction, before anything else is written: confirms that
 * the record is still unchanged since `unchangedSince` (and takes its row
 * lock by setting `updatedAt`); else `404 notFound` / `409 RECORD_CONFLICT`,
 * and nothing is written. A no-op without `unchangedSince`. Used by deletes
 * and other writes that do not update the record itself (ADR 0035).
 */
export async function assertCrmRecordUnchanged(
  trx: Pick<DBTransactionAdapter, "update" | "findOne">,
  input: { model: string; where: Where[]; unchangedSince: Date | undefined; notFound: CrmRawError },
): Promise<void> {
  if (!input.unchangedSince) return;
  await updateCrmRecordIf(trx, {
    model: input.model,
    where: input.where,
    update: {},
    unchangedSince: input.unchangedSince,
    notFound: input.notFound,
  });
}
