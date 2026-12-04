import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import { CRM_ERROR_CODES, type CrmRawError } from "./errors";
import { CRM_VERSION_FIELD, isCrmVersionedModel } from "./schema";

/**
 * Conditional writes of single CRM records (ADR 0037).
 *
 * **Version counter.** Every CRM record a lifecycle hook can see (contacts,
 * companies, deals, activity records, notes, tags, attribute definitions,
 * segments) has an integer `version`, written `0` at creation and
 * incremented by every CRM write of the record, through `updateCrmRecordIf`
 * (the only way the services update these records). Better Auth's adapters
 * have no `SET version = version + 1`, so the increment is itself a
 * compare-and-set: the update applies only while the row still holds the
 * version it is computed from. Rows created before 0.1.4 hold `NULL` (Better
 * Auth 1.6 migrations; MongoDB: no field) or `0` (Better Auth 1.7
 * migrations); the first write turns either into `1`.
 *
 * **Optimistic concurrency** (hooked operations, ADR 0035 decision 8, ADR 0037): the
 * write applies only while the record still holds the version the hook saw
 * (`expected`), and the reference fields that the database or the CRM clear
 * when the referenced record or user is deleted (`set null`, which writes no
 * version); otherwise `409 RECORD_CONFLICT`. An integer comparison: unlike the
 * `updatedAt` comparison it replaces, it does not depend on timestamp
 * precision and tells apart two writes in the same millisecond.
 *
 * Without an expected version, a write keeps "last write wins": it applies
 * whatever the version, and still increments it. The common case is one
 * statement (compare-and-set on the version the caller loaded); when the
 * version moved meanwhile, the row is written first (which takes its row
 * lock on SQL databases and MongoDB), then re-read and incremented.
 *
 * No SQL, no reliance on isolation levels: only the adapter's ordinary
 * conditional `update` and `findOne`, so it behaves the same on every adapter.
 */

/** A record's version: `null` for rows written before 0.1.4. */
export type CrmRecordVersion = number | null;

/**
 * What a guarded (hooked) write expects the record to still hold: the
 * version and the `set null` reference fields as the hook saw them.
 */
export interface CrmVersionGuard {
  readonly version: CrmRecordVersion;
  /** `set null` reference fields → value seen. Cleared without a version write. */
  readonly references: Readonly<Record<string, string | null>>;
}

/** A condition the write is decided on, e.g. `{ field: "stage", expected: "open" }`. */
export interface CrmFieldGuard {
  field: string;
  expected: string | null;
}

/** The stored version of a record (`null` when it predates the column). */
export function crmRecordVersion(
  record: { version?: unknown } | null | undefined,
): CrmRecordVersion {
  const value = record?.version;
  if (value === null || value === undefined) return null;
  const version = Number(value);
  return Number.isSafeInteger(version) ? version : null;
}

/** `version = value` (`IS NULL` for `null`: every adapter matches `null` that way). */
function versionWhere(version: CrmRecordVersion): Where {
  return { field: CRM_VERSION_FIELD, value: version };
}

const nextVersion = (version: CrmRecordVersion) => (version ?? 0) + 1;

type Update = Pick<DBTransactionAdapter, "update" | "findOne">;

/** Outcome of a conditional write, for callers that map it themselves. */
export type CrmConditionalWrite<T> =
  | { ok: true; row: T }
  | { ok: false; reason: "missing" | "guard" | "version" };

/**
 * The conditional write behind `updateCrmRecordIf`, without the mapping to
 * HTTP errors. `guard` conditions must hold (else `"guard"`); with
 * `expected`, the version and references must too (else `"version"`).
 */
export async function writeCrmRecordIf<T extends object>(
  trx: Update,
  input: {
    model: string;
    where: Where[];
    update: Record<string, unknown>;
    guard?: CrmFieldGuard | readonly CrmFieldGuard[] | undefined;
    expected?: CrmVersionGuard | undefined;
    /** The record as the caller loaded it: its version makes the common case one statement. */
    loaded?: { version?: unknown } | undefined;
  },
): Promise<CrmConditionalWrite<T>> {
  const { model, where, update } = input;
  const guards: readonly CrmFieldGuard[] =
    input.guard === undefined ? [] : Array.isArray(input.guard) ? input.guard : [input.guard];
  const decided: Where[] = [
    ...where,
    ...guards.map((guard) => ({ field: guard.field, value: guard.expected })),
  ];

  if (!isCrmVersionedModel(model)) {
    // Tables without a version (webhooks, deliveries): a plain conditional write.
    // Its result is checked by content, and `holdsAll` skips dates and JSON:
    // a guarded write of only such fields would count as applied on Better
    // Auth 1.6's MySQL adapter, which returns a row even when nothing matched.
    if (guards.length > 0 && !Object.values(update).some(isScalar)) {
      throw new Error(
        `[crm] internal: a guarded write to "${model}" must set at least one scalar field`,
      );
    }
    const written = await trx.update<T>({ model, where: decided, update });
    if (written && (guards.length === 0 || holdsAll(written, update))) {
      return { ok: true, row: written };
    }
    return diagnose(trx, model, where, guards, undefined);
  }

  if (input.expected) {
    const { version, references } = input.expected;
    const values = { ...update, [CRM_VERSION_FIELD]: nextVersion(version) };
    const written = await trx.update<T>({
      model,
      where: [
        ...decided,
        versionWhere(version),
        ...Object.entries(references).map(([field, value]) => ({ field, value })),
      ],
      update: values,
    });
    if (written && holdsAll(written, values)) return { ok: true, row: written };
    return diagnose(trx, model, where, guards, input.expected);
  }

  // Last write wins. Common case: the version is still the one loaded.
  if (input.loaded !== undefined) {
    const loaded = crmRecordVersion(input.loaded);
    const values = { ...update, [CRM_VERSION_FIELD]: nextVersion(loaded) };
    const written = await trx.update<T>({
      model,
      where: [...decided, versionWhere(loaded)],
      update: values,
    });
    if (written && holdsAll(written, values)) return { ok: true, row: written };
  }
  // The version moved (or is unknown). Write the change, under the guards
  // but without a version condition: this takes the row (SQL row lock,
  // MongoDB write conflict) for the rest of the transaction, so the re-read
  // below sees the latest version. Whether it applied is read from that
  // re-read, not from its result: MySQL reports a write of identical values
  // as "no row", and Better Auth 1.6's MySQL adapter returns a row even when
  // nothing matched. Then increment the version, conditional on the value
  // read. A competing write can only slip in between on adapters without
  // row locks (memory), hence the bounded retry.
  const written = await trx.update<T>({ model, where: decided, update });
  let latest = await trx.findOne<Record<string, unknown>>({ model, where });
  if (!latest) return { ok: false, reason: "missing" };
  const holds = (row: Record<string, unknown> | null) =>
    row !== null &&
    holdsAll(row, update) &&
    guards.every((guard) =>
      sameValue(row[guard.field], guard.field in update ? update[guard.field] : guard.expected),
    );
  // Without guards the write applied: the row exists. With guards, a result
  // that holds the change proves it (on adapters without transactions a
  // later write may already have replaced it by the re-read); otherwise the
  // re-read decides, for the MySQL cases above.
  const applied =
    guards.length === 0 || holds(written as Record<string, unknown> | null) || holds(latest);
  if (!applied) return { ok: false, reason: "guard" };
  // The version read after the write. Versions only grow, so once the row
  // holds a different one, some write incremented it after ours: a guarded
  // writer that saw the record before our write fails its check either way,
  // and ours needs no increment of its own. That happens only without a row
  // lock (adapters without real transactions); under a lock nobody else can
  // increment, and a failed increment means a stale snapshot read (MySQL),
  // which the retry re-reads.
  const afterWrite = crmRecordVersion(latest);
  for (let attempt = 0; attempt < VERSION_RETRIES; attempt++) {
    const version = crmRecordVersion(latest);
    const bumped = await trx.update<T>({
      model,
      where: [...where, versionWhere(version)],
      update: { [CRM_VERSION_FIELD]: nextVersion(version) },
    });
    if (bumped && crmRecordVersion(bumped) === nextVersion(version)) {
      return { ok: true, row: bumped };
    }
    latest = await trx.findOne<Record<string, unknown>>({ model, where });
    if (!latest) return { ok: false, reason: "missing" };
    if (crmRecordVersion(latest) !== afterWrite) return { ok: true, row: latest as T };
  }
  return { ok: false, reason: "version" };
}

/** Attempts of the version increment after the unconditional write (see above). */
const VERSION_RETRIES = 5;

/**
 * Why a conditional write did not apply, from a re-read in the same
 * transaction: gone, a decided-on field changed, or (only) the version or a
 * guarded reference changed.
 */
async function diagnose(
  trx: Update,
  model: string,
  where: Where[],
  guards: readonly CrmFieldGuard[],
  expected: CrmVersionGuard | undefined,
): Promise<{ ok: false; reason: "missing" | "guard" | "version" }> {
  const latest = await trx.findOne<Record<string, unknown>>({ model, where });
  if (!latest) return { ok: false, reason: "missing" };
  if (guards.some((guard) => !sameValue(latest[guard.field], guard.expected))) {
    return { ok: false, reason: "guard" };
  }
  return { ok: false, reason: expected ? "version" : "guard" };
}

/**
 * Compare-and-set update of one CRM record (see the top of this file): the
 * write applies only while every `guard` field still holds its expected
 * value — the value a decision (e.g. a lifecycle transition check) was made
 * against — and, with `expected` (hooked operations), while the record is
 * unchanged since the hook saw it. One conditional UPDATE is atomic, so of
 * two requests decided on the same stale value at most one is written.
 *
 * The result is checked by content, not only for null: `update` returns null
 * when nothing matched on most adapters, but Better Auth 1.6's MySQL adapter
 * re-selects the row by id regardless of the match. A write therefore counts
 * as applied only if the returned row holds the new version and every updated
 * value. Dates are not compared: a database that stores whole seconds would
 * otherwise turn every write into a conflict. (`updateMany` counts are not
 * portable either.)
 *
 * When the write did not apply, the record is re-read in the same
 * transaction: gone → `404 notFound`; a guard field changed → `409 conflict`
 * (default `RECORD_CONFLICT`); otherwise (only the version or a guarded
 * reference changed) → `409 RECORD_CONFLICT`. Callers must have authorized
 * the action on the in-scope record before, so no answer reveals anything
 * new.
 */
export async function updateCrmRecordIf<T extends object>(
  trx: Update,
  input: {
    model: string;
    /** Identifies the record: id and scope. */
    where: Where[];
    update: Record<string, unknown>;
    guard?: CrmFieldGuard | readonly CrmFieldGuard[] | undefined;
    /** What a hook saw (`crmHookGuard`); `undefined` without a hook. */
    expected?: CrmVersionGuard | undefined;
    /** The record as loaded before the transaction. */
    loaded?: { version?: unknown } | undefined;
    notFound: CrmRawError;
    /** When a `guard` field changed. Defaults to `RECORD_CONFLICT`. */
    conflict?: CrmRawError;
  },
): Promise<T> {
  const result = await writeCrmRecordIf<T>(trx, input);
  if (result.ok) return result.row;
  if (result.reason === "missing") throw APIError.from("NOT_FOUND", input.notFound);
  if (result.reason === "guard") {
    throw APIError.from("CONFLICT", input.conflict ?? CRM_ERROR_CODES.RECORD_CONFLICT);
  }
  throw APIError.from("CONFLICT", CRM_ERROR_CODES.RECORD_CONFLICT);
}

/**
 * Whether `row` holds the scalar values of `update`. Dates and JSON values are
 * not compared (precision and serialization differ between databases); the
 * version, an integer, identifies the write.
 */
/** A value `holdsAll` compares: not a date or JSON object. */
const isScalar = (value: unknown) => value === null || typeof value !== "object";

function holdsAll(row: object, update: Record<string, unknown>): boolean {
  const stored = row as Record<string, unknown>;
  return Object.entries(update).every(
    ([field, value]) =>
      (value !== null && typeof value === "object") || sameValue(stored[field], value),
  );
}

/**
 * Numbers by value (drivers may return strings), booleans also from `0`/`1`
 * (SQLite, MySQL), everything else strictly; `undefined` equals `null`.
 */
function sameValue(stored: unknown, input: unknown): boolean {
  if (stored === null || stored === undefined || input === null || input === undefined) {
    return (stored ?? null) === (input ?? null);
  }
  if (typeof input === "number") return Number(stored) === input;
  if (typeof input === "boolean") return Boolean(stored) === input;
  return stored === input;
}

/**
 * Inside a write transaction, before anything else is written: confirms that
 * the record is still unchanged since a hook saw it (and takes its row lock
 * by incrementing its version); else `404 notFound` / `409 RECORD_CONFLICT`,
 * and nothing is written. A no-op without `expected`. Used by deletes and
 * other writes that do not update the record itself (ADR 0035).
 */
export async function assertCrmRecordUnchanged(
  trx: Update,
  input: {
    model: string;
    where: Where[];
    expected: CrmVersionGuard | undefined;
    notFound: CrmRawError;
  },
): Promise<void> {
  if (!input.expected) return;
  await updateCrmRecordIf(trx, {
    model: input.model,
    where: input.where,
    update: {},
    expected: input.expected,
    notFound: input.notFound,
  });
}
