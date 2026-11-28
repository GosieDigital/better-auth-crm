import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import type { CrmRawError } from "./errors";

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
 * When the write did not apply, the record is re-read in the same
 * transaction: gone → `404 notFound`; otherwise → `409 conflict`. Callers must
 * have authorized the action on the in-scope record before, so neither answer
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
    notFound: CrmRawError;
    conflict: CrmRawError;
  },
): Promise<T> {
  const { model, where, update, guard } = input;
  const written = await trx.update<T>({
    model,
    where: guard ? [...where, { field: guard.field, value: guard.expected }] : where,
    update,
  });
  if (written && (!guard || holdsAll(written as Record<string, unknown>, update))) {
    return written;
  }
  if (!guard) throw APIError.from("NOT_FOUND", input.notFound);
  const latest = await trx.findOne<{ id: string }>({ model, where });
  if (!latest) throw APIError.from("NOT_FOUND", input.notFound);
  throw APIError.from("CONFLICT", input.conflict);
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
