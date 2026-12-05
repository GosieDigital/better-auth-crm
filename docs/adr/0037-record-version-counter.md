# 0037. An integer version counter for optimistic concurrency

- **Status:** Accepted
- **Date:** 2026-12-04
- **Supersedes:** the `updatedAt` comparison of
  [ADR 0035](0035-lifecycle-hooks.md) decision 8. The rest of ADR 0035 is
  unchanged.
- **Builds on:** [ADR 0004](0004-database-agnostic.md) (no database-specific
  SQL), [ADR 0035](0035-lifecycle-hooks.md).

## Context

ADR 0035 guards writes after a `before*` hook with a compare-and-set on the
`updatedAt` the hook saw. The 0.1.3 review found two weaknesses:

- `updatedAt` has millisecond precision. Two writes to the same record in the
  same millisecond leave the same `updatedAt`, and the second one is not
  detected.
- The guard wrote a new `updatedAt` and compared it with the returned row to
  the millisecond. A schema that stores whole seconds turned every guarded
  write into `409 RECORD_CONFLICT` (and webhook secret rotation and delivery
  retry, which compare dates the same way, into conflicts too).

Raising the timestamp precision would only move the window. A reliable
primitive needs a value that every write changes and that compares exactly.

Constraints:

- Better Auth's adapters have no `SET x = x + 1`. A write can only set
  values, conditional on `where` clauses.
- Adding a column must migrate on every supported Better Auth version.
  Better Auth 1.6 adds a new column as `NOT NULL` without its default, which
  fails on a non-empty table, so the column must be nullable.
- Better Auth 1.6's MySQL adapter returns a row from `update` even when the
  conditional update matched nothing, and MySQL reports a write of identical
  values as "no row changed". Results must be checked by content.
- The memory adapter (Better Auth 1.7) runs a transaction on a private
  snapshot and merges it back last-writer-wins at commit. 1.6 runs none.

## Decision

1. **A `version` column** (`number`, nullable, default `0`, not an input) on
   every record a lifecycle hook can see: `crmContact`, `crmCompany`,
   `crmDeal`, `crmActivityRecord`, `crmNote`, `crmTag`,
   `crmAttributeDefinition` and `crmSegment`. New rows store `0`. Rows that
   predate the column hold `NULL` after a Better Auth 1.6 migration (which
   adds columns without their default), `0` after a Better Auth 1.7
   migration, and MongoDB documents simply lack the field. `NULL` and a
   missing field compare as a value of their own (`IS NULL`); either way the
   first write stores `1`. Verified for 0.1.3 → 0.1.4 upgrades on SQLite,
   PostgreSQL 16, MySQL 8.4 and MongoDB 7 with Better Auth 1.6.35 and 1.7.28.
2. **Every CRM write of such a record increments it**, through one helper
   (`writeCrmRecordIf` / `updateCrmRecordIf` in
   `src/core/compare-and-set.ts`). Deal stage moves, activity updates and the
   P-15 undo of a contact link now go through it too. No other code path
   updates these tables, apart from the `set null` cascades below.
3. **The increment is a compare-and-set.**
   - Common case: one conditional update,
     `WHERE id AND scope AND version = loaded SET …, version = loaded + 1`.
   - If the version moved since it was loaded and the write has no expected
     version, last write still wins. The row is written once without a
     version condition, which takes its row lock (SQL) or write conflict
     (MongoDB) for the rest of the transaction. It is then re-read and
     written again, conditional on that version. A write of identical values
     therefore still increments the version.
   - Without a row lock (adapters without real transactions: D1, Better
     Auth 1.6 defaults), other writes can interleave. A failed increment
     whose re-read shows a version other than the one read after the write
     means another write incremented it after this one; versions only grow,
     so a guarded writer that saw the record before this write fails its
     check, and the write succeeds without an increment of its own. Only a
     re-read that keeps showing the same version (a stale snapshot) is
     retried, up to five times.
4. **Guarded (hooked) writes** compare-and-set on the version the hook saw.
   A different version is `409 RECORD_CONFLICT`. A guard field that changed
   keeps its specific code (`STAGE_CONFLICT`, `STATUS_CONFLICT`,
   `LINK_CONFLICT`). Deletes and other hooked operations that do not update
   the record first increment the version under the same condition.
5. **`set null` reference fields are part of the guard.** When a record or
   user is deleted, references to it are cleared (`set null`). On SQL
   databases the foreign key may do this without any CRM write, so no version
   could be incremented. The guarded write therefore also requires every
   `set null` reference field (`companyId`, `ownerUserId`, `linkedUserId`, …)
   to hold the value the hook saw. This needs no extra query, and the cascades
   stay single `updateMany` calls.
6. **Results are checked by version and scalar values,** never by dates or
   JSON. This removes the millisecond-precision requirement of hooks, webhook
   secret rotation and delivery retry.
7. **`version` is part of the public record types** (`version?: number |
   null`) and of event and webhook payloads, because records are returned as
   stored. It is read-only.

## Alternatives considered

- **Microsecond or nanosecond timestamps.** Rejected. This narrows the window
  but does not close it, and depends on every database and driver keeping
  the precision.
- **A random revision token per write.** It detects every write without a
  read, but it is not ordered, and the requirement is a monotonic counter
  that can later back `If-Match` style APIs.
- **`version = version + 1` in SQL.** Rejected: not expressible through
  Better Auth's adapter API without database-specific code (ADR 0004).
- **Incrementing the version in `set null` cascades.** That would need one
  read and one conditional write per affected row instead of one
  `updateMany`. It would also still miss the clears that a SQL foreign key
  does by itself. Comparing the reference fields covers both.
- **A `NOT NULL` column.** Rejected: Better Auth 1.6's migration cannot add
  it to a non-empty table.

## Consequences

- Two writes in the same millisecond are told apart. Timestamp precision no
  longer matters for any conditional write.
- **Migration:** the column is new in 0.1.4. Run the Better Auth migration
  (`npx @better-auth/cli migrate` or `generate`) when upgrading. Without it,
  writes to the eight tables fail. Existing rows keep `NULL` (1.6) or get `0`
  (1.7 adds the default) and need no backfill.
- A write without hooks whose loaded version is stale costs three statements
  (write, read, conditional write) instead of one. The common case stays
  one.
- **Writes that bypass the CRM** (direct SQL, other services) must increment
  `version` to be seen by guarded writes. Changing only `updatedAt` is no
  longer detected.
- **Memory adapter:** two concurrent transactions on Better Auth 1.7's memory
  adapter cannot exclude each other (last writer wins at commit). Guarded
  writes are exact there only when requests do not overlap. The memory
  adapter is for development and tests.
- On MySQL, a write without hooks whose values equal a concurrent write's,
  committed in the same millisecond and read through an older snapshot, can
  exhaust the retry. It then answers `409 RECORD_CONFLICT`, and the caller
  can retry. Before 0.1.4 the same case answered `404`.
