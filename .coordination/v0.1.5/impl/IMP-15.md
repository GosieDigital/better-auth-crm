# IMP-15 — Outbox index `crmOutbox (scopeId, createdAt)` (Q-05 option A)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED**, submitted for
**audit** (schema change)

Decisions: D-100/D-102 (Q-05), D-104 (maintainer: option A, two columns,
plugin schema API, keep the single-column index), D-106 (Orchestrator: the
PostgreSQL plan of the `contact.deleted` lookup is not a stop condition;
document it; lookup code unchanged). Legal: §31.6, T-CLAIMS guard (D-105).
Risk: RR-21 (MySQL, Better Auth 1.6 → 1.7, pre-existing).

Evidence directory: `.coordination/v0.1.5/impl/imp15/` (scripts) and
`imp15/evidence/` (raw outputs). All runs on one machine (4 vCPU), local
PostgreSQL 16.15, MySQL 8.4.13 and MongoDB 7.0.48 in Docker, SQLite
(`node:sqlite`), Better Auth 1.7.28 unless stated.

## The change

`src/modules/webhooks/schema.ts`, `crmOutbox.indexes`: one entry added,
`{ fields: ["scopeId", "createdAt"] }`. Nothing else in `src/`. Better Auth
names it `crmOutbox_scopeId_createdAt_idx`. The field-level `index: true`
on `scopeId` (`crmOutbox_scopeId_idx`) is unchanged.

`id` is not in the declared index: Better Auth's index API rejects it
(`references unknown field id`), reported before D-104. On MySQL/InnoDB the
secondary index carries the primary key implicitly; the EXPLAIN below shows
the tie query using it as a range on `(scopeId, createdAt, id)`. On
PostgreSQL, SQLite and MongoDB the tie query (`createdAt = ? [AND id > ?]
ORDER BY id`) still sorts; it sorts only the rows of one timestamp (2–3 in
the test data). No text claims otherwise.

## The 11 evidence items

### 1. Declared through the plugin schema API

`indexes` of the plugin schema (Better Auth's `BetterAuthPluginDBSchema`),
same mechanism as the two existing outbox indexes. No SQL, no adapter code.

### 2. Generated schema per adapter (fresh database, head code)

`imp15/fresh.sh <db>` → `evidence/fresh-*`:

| Adapter    | Result                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL | `create index "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");` (`fresh-postgres-migration.sql`)                             |
| MySQL      | ``create index `crmOutbox_scopeId_createdAt_idx` on `crmOutbox` (`scopeId`, `createdAt`);`` (`fresh-mysql-migration.sql`)                              |
| SQLite     | `create index "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");` (`fresh-sqlite-migration.sql`)                               |
| MongoDB    | index `crmOutbox_scopeId_createdAt_idx`, key `{ scopeId: 1, createdAt: 1 }`, present after the plugin started (`fresh-mongodb-crmOutbox-indexes.json`) |
| memory     | no indexes (the adapter has none); the resolved `crmOutbox` table lists the index (`fresh-memory-crmOutbox-table.json`)                                |

In each SQL file the other three `crmOutbox` indexes are unchanged.

### 3. v0.1.4 fixture and schema-baseline test

`tests/fixtures/plugin-schema-v0.1.4.json`: **unchanged** (still the v0.1.4
schema). `tests/unit/schema-baseline.test.ts` rewritten, not skipped or
deleted. Two tests:

- `crmOutbox.indexes` equals the v0.1.4 indexes plus exactly
  `{ fields: ["scopeId", "createdAt"] }`; fields unchanged; `scopeId`
  keeps `index: true`;
- with that one index removed, the whole schema equals the v0.1.4 fixture
  (every model, field and index).

Mutations (each run, then reverted; `git diff src/` afterwards shows only
the index):

| Mutation                                                | Result            |
| ------------------------------------------------------- | ----------------- |
| M1 new index removed                                    | 1 failed (test 1) |
| M2 third column `status` added to the new index         | 2 failed          |
| M3 `scopeId` loses `index: true` (plain `string` field) | 2 failed          |
| M4 another outbox index `(eventId, status)` added       | 2 failed          |
| M5 unrelated field `nickname` added to `crmContact`     | 1 failed (test 2) |

### 4. Schema diff

`impl/schema-diff.sh` (v0.1.4 tag vs tree) → `evidence/schema-diff.txt`:
the only difference is the added `{ "fields": ["scopeId", "createdAt"] }`
entry (exit 1 = not identical, as expected). SHA-256 of v0.1.4: `468d5ddb…4e23`
(same as in IMP-02).

### 5. Migration on populated v0.1.4 databases

`imp15/run.sh <db> <out> 10000`: a v0.1.4 worktree creates the tables with
Better Auth's migrator and fills the outbox with **20 scopes × 10,000
events** (200,000 rows; target contact with 31 events in scope `s05`;
createdAt ties of 3 per second). Then the head code plans and runs the
migration.

| Adapter    | Planned (head)                                                                              | Ran in | Rows before / after |
| ---------- | ------------------------------------------------------------------------------------------- | -----: | ------------------- |
| PostgreSQL | exactly the one `create index` (`postgres-head-migration.sql`)                              | 123 ms | 200,000 / 200,000   |
| MySQL      | exactly the one `create index` (`mysql-head-migration.sql`)                                 | 302 ms | 200,000 / 200,000   |
| SQLite     | exactly the one `create index` (`sqlite-head-migration.sql`)                                | 106 ms | 200,000 / 200,000   |
| MongoDB    | no migration; index present after the head code started (`mongodb-head-indexes-after.json`) |      – | 200,000 / 200,000   |

### 6. Upgrade and rollback

Rollback phase (head code): drop the index → erasure works, EXPLAIN shows
the v0.1.4 plan, the re-plan offers exactly the one `create index` again
(`*-rollback-log.txt`). v0.1.4 check (v0.1.4 code on the migrated DB, index
present): plan is empty (`;`) on PostgreSQL, MySQL and SQLite
(`*-v014check-log.txt`); on MongoDB the v0.1.4 code starts and leaves the
index in place (`mongodb-v014check-indexes.json`). No data change in any
direction: creating or dropping the index changes no rows.

Additional checks of the documented manual statements (as written in
`docs/guides/upgrading.md`):

- PostgreSQL `create index concurrently …` with the exact name, then a
  Better Auth 1.7.28 plan on that database: empty (`postgres-concurrently.txt`,
  `existing-postgres-migration.sql`).
- MongoDB `db.crmOutbox.createIndex({ scopeId: 1, createdAt: 1 }, { name:
  "crmOutbox_scopeId_createdAt_idx" })`: created; the head code then
  started on that database and left exactly one such index
  (`mongodb-manual-createindex.txt`, `existing-mongodb-crmOutbox-indexes.json`).

### 7. EXPLAIN / explain() for the erasure queries

Captured from a real erasure (every outbox `SELECT` / `aggregate` the call
issued), each distinct statement shape explained with the captured
parameters. Before = v0.1.4 indexes only; after = with the new index.

**The scan** (`findCrmContactEventIds` → `findCrmPage`): first page
`scopeId = ? ORDER BY createdAt LIMIT n`, next pages `scopeId = ? AND
createdAt > ? ORDER BY createdAt`, tie `scopeId = ? AND createdAt = ? [AND
id > ?] ORDER BY id`.

| Adapter    | Before (`*-head-explain-before.txt`, `*-rollback-explain-rolledback.txt`)                           | After (`*-head-explain-after.txt`)                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | Index Scan `crmOutbox_scopeId_idx` + Sort on `createdAt` (whole scope per page)                     | Index Scan `crmOutbox_scopeId_createdAt_idx`, no sort for first/next pages; tie: same index + Sort on `id` (rows = 2–3)       |
| MySQL      | index lookup on `scopeId` reading 10,000 rows + sort per page                                       | `crmOutbox_scopeId_createdAt_idx` reading about one page; tie with `id >`: index range over `(scopeId, createdAt, id)`        |
| SQLite     | `crmOutbox_scopeId_idx` + `USE TEMP B-TREE FOR ORDER BY`                                            | `SEARCH … USING INDEX crmOutbox_scopeId_createdAt_idx (scopeId=? AND createdAt>?)`, no temp B-tree; tie: temp B-tree for `id` |
| MongoDB    | `mongodb-explain-noindex.txt`: 204 shapes, IXSCAN `crmOutbox_scopeId_idx` + SORT (one shape `_id_`) | 205/205 shapes IXSCAN `crmOutbox_scopeId_createdAt_idx`; tie: + SORT `_id`                                                    |

MongoDB "before": the harness's own rollback explain is not used, because
the running application recreated the index part-way through it
(`mongodb-rollback-explain-rolledback.txt`: 21 shapes before, 184 after).
`imp15/mongo-explain-noindex.js` redid it in `mongosh` with no application
connected.

**The `contact.deleted` lookup** (`findCrmContactDeletedEvent`: `scopeId = ?
AND event = 'contact.deleted' ORDER BY createdAt LIMIT 102`), once per
erasure: MySQL, SQLite and MongoDB use `crmOutbox_scopeId_createdAt_idx`
(filter on `event`). **PostgreSQL's planner chooses `crmOutbox_scopeId_idx`

- Sort** with 0 and with 3 matching rows (`postgres-deleted-lookup-probe.txt`);
  the forced alternative (`enable_sort=off`) uses the new index and reads the same 10,000 rows (1.8–2.1 ms vs 1.5–1.8 ms). `event` is in neither index.
  Reproducible: `imp15/pg-lookup-probe.sh <outfile>` on the 200,000-row
  database built by `run.sh postgres` (it makes 3 rows of `s07`
  `contact.deleted`, runs ANALYZE, then the EXPLAINs).
  Ruled not a stop condition (D-106); documented in
  `docs/guides/upgrading.md` as a planner choice.

### 8. Erasure timings

Two setups; their figures are never mixed.

**Setup A — `run.sh`** (single run per cell): one database per adapter,
outbox of **200,000 rows = 20 scopes × 10,000 events**, filled by v0.1.4
code; the erased contact has 31 events in scope `s05`; `createdAt` ties of
3 per second; all modules enabled; `"transactional"` outbox mode; local
Docker MySQL 8.4.13 / MongoDB 7.0.48 with default settings, local
PostgreSQL 16.15, SQLite file. ms; selects = outbox reads per erasure:

| Adapter    | Before index | After (2 runs) | After rollback | Selects |
| ---------- | -----------: | -------------: | -------------: | ------: |
| PostgreSQL |       13,670 |   4,614, 3,955 |         13,003 |   6,800 |
| MySQL      |      145,066 |   6,332, 5,745 |        148,955 |   6,800 |
| SQLite     |       15,826 |   2,213, 2,311 |         14,791 |   6,800 |
| MongoDB    |      9,206 ¹ |   8,152, 7,860 |        8,479 ¹ |   6,800 |

¹ Not clean: on MongoDB the plugin's start creates the index, which
overlapped both runs. MongoDB shows little effect; the docs say so.

The number of reads is unchanged: the erasure still reads every stored
event of the scope (erasure guide §9 keeps that statement).

**Setup B — `tests/perf/erasure-latency.test.ts`** (`CRM_PERF=1`,
`imp15/perf.sh` → `evidence/perf-*.jsonl`): a fresh database per run with
webhooks only, **one scope** holding N retained `contact.updated` events of
other contacts plus 20 events of the erased contact; 3 runs per cell
(median in brackets); both outbox modes; MySQL in a container with
`--max-connections=300` (as CI), MongoDB single-node replica set,
PostgreSQL local 16.15. Head code, so **with** the index (memory: no
indexes):

| Adapter  | Stored events | Mode          | Delete ms (3 runs, median) | Recovery ms (median) |
| -------- | ------------: | ------------- | -------------------------- | -------------------: |
| sqlite   |         1,000 | best-effort   | 44, 77, 80 (77)            |                   62 |
| sqlite   |         1,000 | transactional | 28, 30, 30 (30)            |                   27 |
| sqlite   |        10,000 | best-effort   | 245, 223, 234 (234)        |                  239 |
| sqlite   |        10,000 | transactional | 391, 327, 295 (327)        |                  283 |
| postgres |         1,000 | best-effort   | 124, 124, 124 (124)        |                  113 |
| postgres |         1,000 | transactional | 62, 70, 65 (65)            |                   61 |
| postgres |        10,000 | best-effort   | 837, 874, 567 (837)        |                  661 |
| postgres |        10,000 | transactional | 649, 631, 730 (649)        |                  677 |
| mysql    |         1,000 | best-effort   | 106, 110, 147 (110)        |                  124 |
| mysql    |         1,000 | transactional | 92, 122, 126 (122)         |                  104 |
| mysql    |        10,000 | best-effort   | 753, 718, 767 (753)        |                  750 |
| mysql    |        10,000 | transactional | 661, 647, 699 (661)        |                  674 |
| mongodb  |         1,000 | best-effort   | 228, 229, 221 (228)        |                  195 |
| mongodb  |         1,000 | transactional | 114, 128, 126 (126)        |                  113 |
| mongodb  |        10,000 | best-effort   | 900, 1321, 919 (919)       |                1,091 |
| mongodb  |        10,000 | transactional | 853, 818, 855 (853)        |                  797 |
| memory   |         1,000 | best-effort   | 128, 53, 55 (55)           |                   56 |
| memory   |         1,000 | transactional | 64, 55, 54 (55)            |                   53 |
| memory   |        10,000 | best-effort   | 7587, 5745, 5311 (5,745)   |                5,843 |
| memory   |        10,000 | transactional | 6369, 5429, 6017 (6,017)   |                5,698 |

Setup B **without** the index exists only from earlier runs on other
machines, quoted in erasure guide §9 (labelled "measured without it") and
in R10: MySQL 10,000 → 9,644–10,092 ms and MongoDB 10,000 → 7,276–8,705 ms
(CI containers, one run per row); SQLite 10,000 → 966–1,031 ms and
PostgreSQL 10,000 → 1,167–1,275 ms (4 vCPU machine, median of three). They
are not presented as a measured speed-up against Setup B: machine and run
count differ. Setup A is the like-for-like comparison (same database,
before / after / after rollback).

R10's 6.7–7.0 s on MySQL at 10,000 rows is Setup B-shaped (one scope of
10,000), without the index; Setup A's 145 s is one scope of 10,000 inside a
200,000-row table with 31 target events and per-second ties. Different
shape, not a contradiction; neither is a guarantee. The docs quote Setup A
only (upgrading guide, labelled single run).

### 9. Full matrix

Working tree = `e6c42d1` + the IMP-15 changes of this commit (Better Auth
1.7.28). Summaries in `evidence/matrix-*.txt`.

| Run                                    | Result                                                         |
| -------------------------------------- | -------------------------------------------------------------- |
| `pnpm lint`                            | clean (1 warning: evidence JSON over Biome's 1 MiB size limit) |
| `pnpm typecheck`                       | no errors                                                      |
| `pnpm test:types`                      | 103 passed, no type errors                                     |
| `pnpm test` (SQLite + memory)          | 2,872 passed, 21 skipped                                       |
| `CRM_TEST_ADAPTERS=postgres pnpm test` | 2,872 passed, 21 skipped (PostgreSQL 16.15 local)              |
| `run-matrix.sh mysql`                  | 2,872 passed, 21 skipped (MySQL 8.4.13; 712 databases created) |
| `run-matrix.sh mongodb`                | 2,872 passed, 21 skipped (MongoDB 7.0.48; 6,858 transactions)  |

The first default and PostgreSQL runs had 4 failures in
`tests/unit/changeset-citations.test.ts` (the new upgrade-notes bullets
cited no doc section); fixed, then both reran green (rows above). MySQL
and MongoDB ran after the fix. Better Auth 1.6.0 / 1.7.0: the migration
behaviour is covered by items 6 and 11; the compat suites were not rerun
for this index (no runtime code changed).

### 10. "No migration is needed" / "no schema change"

Removed or corrected in every shipped file:

- `.changeset/upgrade-notes-0-1-5.md`: replaced by "Migration: one new
  index", with the Better Auth 1.7 SQL, 1.7 MongoDB, 1.6 and rollback cases.
- `.changeset/contact-delete-erases-webhook-events.md`,
  `.changeset/contact-data-export.md`: replaced by the index sentence and a
  link to the upgrading guide; both say "works but is not faster" before
  the index exists.
- `docs/guides/erasure.md` §9: the `PENDING: Q-05` recommendation replaced
  by the actual index, the condition (1.6: by hand) and "not faster before
  it exists"; the existing measurements are labelled "measured without it".
- `docs/adr/0038-contact-erasure-contract.md`: the "No schema change in a
  patch release" constraint replaced by the index (Q-05 option A).
- `docs/guides/webhooks.md`: "MongoDB needs no migration" replaced by what
  the adapter and the start do on MongoDB.
- `docs/architecture/better-auth-compatibility.md`, "1.6 limitations": the
  new index added to the list of indexes 1.6 does not create.

`grep -rn -i "no migration is needed\|PENDING: Q-05"` over `.changeset`,
`docs`, `src`, `README.md`: no hits. `CHANGELOG.md` (released history) not
touched. The earlier impl records (IMP-02/05/06/07: "no schema change") are
true of their own packages; this file supersedes them at release level.

T-CLAIMS guard: no text says or implies that installing 0.1.5 creates the
index on Better Auth 1.6 (the upgrading guide, the upgrade notes and the
compatibility page say the opposite in bold or plain words); "not faster"
is stated for "before the index exists" / "until you have run the
statement", which covers 1.6 until the manual step. No "fast" or
"scalable" claim; the guide's table is labelled "one run per row, not a
benchmark … no duration is promised".

### 11. Migration path for Better Auth 1.6 and 1.7

`docs/guides/upgrading.md` (new):

- 1.7, SQL: `npx @better-auth/cli migrate` / `generate`; plans exactly the
  one statement (verified 1.7.0 and 1.7.28: `ba-1.7.0-*-plan.sql` = 1
  statement after dropping the index; head plans above). Optional
  `create index concurrently` for PostgreSQL (verified, item 6).
- 1.7, MongoDB: created at application start; manual command if the
  database user may not create indexes.
- 1.6: manual statement for PostgreSQL/SQLite, MySQL and MongoDB, exact
  name required. Verified: Better Auth 1.6.0's migration creates no
  compound index (`ba-1.6.0-*-migrate.sql`); after the manual statement
  1.6.0 plans nothing (`ba-1.6.0-*-plan.sql`, 0 statements) and 1.7.28's
  plan does not include the index again (`ba-1.6.0-*-plan-by-1.7.28.sql`:
  29 statements, the other indexes 1.6 never created, none named
  `scopeId_createdAt`) on PostgreSQL and SQLite.
- MySQL first migrated with 1.6 (RR-21, D-107): `imp15/rr21.sh` +
  `rr21.test.ts` → `evidence/rr21-mysql-log.txt`, `rr21-mysql-vitest.txt`
  (head code, MySQL 8.4.13, all modules). Better Auth 1.6.0 migrate (79
  statements, 82 indexes; `status text`, `scopeId varchar(255)`) → Better
  Auth 1.7.28 migrate **fails while planning** and applies nothing (82
  indexes before and after), **so the new index is not created** → the
  docs' MySQL statement, as written, creates it (83 indexes) → a later
  1.7.28 plan fails the same way and the index stays. Docs: "tested manual
  step"; no workaround claimed for the older indexes; no ALTER suggested.
  The failure is **reproduced on v0.1.4**
  (`v014-ba-1.6.0-mysql-*`, `v014-ba-1.7.28-mysql-vitest.txt`): v0.1.4 +
  Better Auth 1.6.0 migrate, then v0.1.4 + 1.7.28 plan →
  `Cannot create database index "crmOutbox_status_availableAt_idx" …
  3072-byte index-key limit`. Pre-existing, not caused by the new index.
  The new index fits the key limit: Better Auth's check (`assertExistingTableIndexFits`) counts
  `scopeId` `varchar(255)` = 1,020 bytes + 16 for the date = 1,036 < 3,072,
  and the manual `CREATE INDEX` succeeded on such a database
  (`ba-1.6.0-mysql-log.txt`, `rr21-mysql-log.txt`). RR-21 stays open for
  the maintainer (D-107).
- Rollback: drop statements per adapter; 0.1.4 ignores the index.

## Not done / limits

- One run per timing cell; not a benchmark.
- MongoDB timing before/after not cleanly separated (start-time index
  creation); its explain() is clean.
- Better Auth 1.6 on MongoDB: the manual `createIndex` was run on MongoDB 7
  with the 1.7 adapter afterwards, not with a 1.6 application.

## IMP-15-F2 (Auditor R28 D14–D17, Legal §32.6 restated R-32-M1; D-114, D-115)

Docs only, no changeset of its own (D-24): it edits the upgrade notes.

**Tie precision (Orchestrator, D-115).** Seed: `imp15/harness.test.ts`,
`populate`: `createdAt = base + floor(i / 3) * 1000` ms, so whole seconds,
one second apart, each value shared by exactly three events. Checked in
`evidence/imp15.sqlite`: scope `s00` has 10,000 rows and 3,334 distinct
`createdAt` values, stored as `2026-01-01T00:00:00.000Z` text. Stored
precision: MySQL `timestamp(3)` (`evidence/fresh-mysql-migration.sql`),
PostgreSQL `timestamptz` (microseconds), SQLite ISO text with
milliseconds, MongoDB `Date` (milliseconds). The ties are therefore exact
equal values on every adapter; the text says "every value is shared by
three events", names the seeded granularity (whole seconds) and the stored
precision, and says real ties arise within the same millisecond.

| Item                  | Where                                                                                                       | Change                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-32-M1 (1)           | upgrading "What was measured", erasure §9, upgrade notes                                                    | "not an upper bound", without a cause tied to other scopes                                                                                                                                                                                                                                                                                |
| R-32-M1 (2), D14      | same                                                                                                        | 145 s MySQL, one run, with its data shape (20 × 10,000 rows, every `createdAt` shared by three); about 6,800 reads, about 100 with unique values                                                                                                                                                                                          |
| R-32-M1 (3), D14, D17 | same                                                                                                        | cause: many events sharing one `createdAt` value; imports, bulk updates and batch jobs produce such ties; "do not assume that your outbox has none". The F1 sentence about other scopes and the comparison with §9's setup B figures are gone; the Auditor's unique-timestamp row (368 / 485 / 4,132 ms) is labelled as the Auditor's run |
| R-32-M1 (4)           | same                                                                                                        | "Create the index before you rely on any of these figures, on every database"; "if several customers share one database" removed                                                                                                                                                                                                          |
| D15                   | upgrading                                                                                                   | "little difference on MongoDB" removed; Mongo row replaced by the Auditor's clean run (67,626 / 70,199 ms without, 8,702 / 8,952 / 9,040 ms with), labelled; our unclean run not shown. 1.6 + MongoDB: no `crmOutbox` index other than `_id`, the `mongosh` statement creates it (Auditor's run)                                          |
| D16                   | upgrading (new section "MySQL: `crmOutbox.scopeId` on fresh databases"), upgrade notes, ADR 0038 constraint | fresh 0.1.5 MySQL database on Better Auth 1.7: `varchar(191)`; upgraded: `varchar(255)`; 192–255-character scope ids then fail there, as in five other tables since 0.1.4; keep scope ids ≤ 191 on MySQL. No source change (D-114 ruling a)                                                                                               |
| RR id                 | upgrading, MySQL 1.6 section                                                                                | "(open risk RR-21 …)" removed; no internal risk or finding id in release docs                                                                                                                                                                                                                                                             |

`grep` over `docs/guides docs/architecture docs/adr .changeset README.md`:
no "little difference", no "nothing else in the schema", no "RR-" id, no
text attributing the time to other scopes.

Checks: lint 0 (1 pre-existing size warning), typecheck 0, default suite 2931 passed / 21 skipped. Docs only: source unchanged since 7cc1611, adapters not rerun.

## IMP-15-F3 (D-125; Legal §35.2, Auditor AUD-015-D19)

Docs only. Probe: `imp15/ties.test.ts`, `evidence/ties-sqlite.txt` (`4bab97c`).

- Cause, in upgrading "Why ties matter", erasure §9 and the upgrade notes:
  "many small groups (two or three events per value) throughout the
  outbox; each group at a page boundary is read again in `id` order".
- Probe figures labelled "one run on SQLite": unique 100 reads, groups of
  two 10,199, of three 6,799, of ten 2,199 (upgrade notes: two vs unique).
  The k=50/200 and Setup B read counts are not quoted, so no text suggests
  that large batches are safe or that writes should be shaped (Legal).
- §9: "few ties" replaced in full by the seed sentence: batches of 200
  with one timestamp, groups of up to 200, "one to a few distinct
  milliseconds per batch" (the Auditor saw 1–2; this probe 201 distinct
  values over 50 batches, about 4).
- Kept: "do not assume your outbox has none"; "create the index before
  you rely on any of these figures, on every database".
- ADR 0038 aligned in the same commit (Orchestrator): consequences use the
  F3 cause; decision 7 adds Better Auth 1.6 + MongoDB (no `crmOutbox`
  index) and the MySQL 1.6→1.7 migration failure (applies nothing, create
  the index by hand), as the Orchestrator asked for IMP-18.

## IMP-15-F4 (Auditor R33 AUD-015-D20; Q04/Q05 known limitations)

Docs only.

- D20: upgrading "Why ties matter" and erasure §9 no longer limit the extra
  reads to page-boundary groups: "Each group the scan meets ends a read:
  the scan reads the group in `id` order and starts a new read after it, so
  a page costs about two reads per tie group in it" (consistent with k=2:
  about 50 groups per page of 100, about 100 reads per page, 10,199 reads
  in total). The upgrade notes had no mechanism sentence.
- §9 seed: "batches of 200 created within one or a few milliseconds"
  (replaces "with one timestamp" and the "distinct milliseconds"
  parenthesis).
- Legal §35.2 conditions kept; probe figures unchanged.
- Upgrade notes, known limitations: Q04 (tied sort values multiply list
  reads for every CRM list, since 0.1.4; results correct; links pagination
  and upgrading) and Q05 (scope ids over 191 characters fail on MySQL in
  five tables since 0.1.4 and in `crmOutbox` on fresh 0.1.5 databases;
  keep them at 191 or fewer; links upgrading). No promise of a fix.
