# IMP-04 — Erasure signal and coverage (R-14, R-01)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: latency measurement
TESTED; `reason` signal **TESTED, submitted for audit** (section
"`reason: \"erasure\"` and R-31-S1" at the end; D-100 Q-03 D, D-103, D-105)

Requirement ids: R-14, R-01 · TGAP-06, 27, 28, 30 · A02, Q01 · RR-13, RR-20.
Implementation ids: TECH-120 (latency measurement).

## Split (agreed with the Orchestrator, 2026-12-06)

| Part                                                       | State                                                                         |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `reason: "erasure"` on `contact.deleted` (D-20, R-14, F-1) | was BLOCKED; unblocked by D-100 (Q-03 D) and D-105 (S1): see the last section |
| Classification test over all event types (A02)             | delivered with IMP-02: `tests/unit/erasure-classification.test.ts` (50 tests) |
| Erasure latency with a large outbox (TGAP-28)              | this file: test-only, opt-in, no `src/` change                                |
| `test:types` / `check:package` (70 §2.2)                   | after the `reason` part (it is the only part that changes a public type)      |

## Latency measurement (TGAP-28)

`tests/perf/erasure-latency.test.ts`. It does not run in the default
`pnpm test`: the suite is gated by `CRM_PERF=1`.

```sh
# The suite's adapters (sqlite + memory by default):
CRM_PERF=1 pnpm exec vitest run tests/perf
# One adapter of the matrix (memory always runs too; filter it out with -t):
CRM_PERF=1 CRM_TEST_ADAPTERS=postgres pnpm exec vitest run tests/perf -t postgres
# Options: CRM_PERF_ROWS=1000,10000 (default) · CRM_PERF_OUT=<file> (JSON lines)
```

**What is measured.** `crmEraseContact` (server-only) on one contact, in a
scope whose outbox holds _N_ retained `contact.updated` rows of other
contacts. Every one of those rows is read and decoded, which is the worst
case for the structural match. The contact itself has 20 events.

- `delete`: the contact exists. This is the `crmDeleteContact` path:
  discovery scan, in-transaction re-scan, redaction and, in best-effort
  mode, the final pass.
- `recovery`: the same id once the contact is gone. This covers the
  discovery scan, the redaction and the `contact.deleted` lookup.

Each value is the median of 3 runs on a fresh contact. Each run checks that
the erasure ran (`contactDeleted`, `eventsErased: 20`). There is no
pass/fail threshold; none has been set by Legal or the Auditor.

**Machine.** Cloud container: 4 vCPU Intel Xeon @ 2.30 GHz, 15 GiB RAM,
Node 22.23.5. SQLite is in-memory, through Better Auth's test helper.
PostgreSQL 16.15 runs locally on the same machine. The database matrix runs
elsewhere (IMP-14), so its numbers are not comparable with these.

| Adapter        | Outbox mode   | Retained rows | `delete` median (ms) | `recovery` median (ms) |
| -------------- | ------------- | ------------: | -------------------: | ---------------------: |
| sqlite         | best-effort   |         1 000 |                   77 |                     74 |
| sqlite         | best-effort   |        10 000 |                1 031 |                  1 095 |
| sqlite         | transactional |         1 000 |                   45 |                     47 |
| sqlite         | transactional |        10 000 |                  966 |                    930 |
| postgres 16.15 | best-effort   |         1 000 |                   74 |                     66 |
| postgres 16.15 | best-effort   |        10 000 |                1 167 |                  1 172 |
| postgres 16.15 | transactional |         1 000 |                   85 |                     72 |
| postgres 16.15 | transactional |        10 000 |                1 275 |                  1 112 |
| memory         | best-effort   |         1 000 |                   60 |                     60 |
| memory         | best-effort   |        10 000 |                5 585 |                  5 510 |
| memory         | transactional |         1 000 |                   81 |                     77 |
| memory         | transactional |        10 000 |                5 981 |                  5 963 |

Raw runs (JSON lines with every timing) are printed by the test as
`[erasure-latency] {…}`.

**Reading.**

- Cost grows with the scope's retained outbox. Going from 1 000 to 10 000
  rows costs about 12–15× on SQLite and PostgreSQL, so somewhat more than
  linear. The likely causes are per-page keyset queries and the decode of
  every row.
- In transactional mode the in-transaction re-scan only reads rows created
  since `T0 − leaseMs`, so the transaction itself stays short. The full scan
  runs before the transaction (30 §3.4).
- The memory adapter grows about 95× from 1 000 to 10 000 rows, roughly
  quadratic, because each page there re-filters the whole table. It is a
  test and development adapter.
- Retention pruning (R-07) bounds _N_ in production. The documented costs
  and the advice to prune go to IMP-08 (R-02 / R-07 docs).
- MySQL 8.4 and MongoDB 7 have no Docker here. The Orchestrator runs them
  (IMP-14) with the commands above.

**Skip count.** The perf suite registers kinds × 2 modes × 2 sizes tests,
and all are skipped without `CRM_PERF=1`. Default `pnpm test` (sqlite +
memory) therefore goes from 5 to **13 skipped** (2279 passed), with 81 test
files of which 1 is skipped. With `CRM_TEST_ADAPTERS=<one adapter>` it is
also +8. In general it is +4 × (configured adapters + memory) with the
default sizes.

## Commands run

| Command                                                                             | Result                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------- |
| `CRM_PERF=1 pnpm exec vitest run tests/perf`                                        | 8 passed (sqlite + memory)                    |
| `CRM_PERF=1 CRM_TEST_ADAPTERS=postgres pnpm exec vitest run tests/perf -t postgres` | 4 passed, 4 skipped (memory filtered out)     |
| `pnpm test`                                                                         | 81 files (1 skipped); 2279 passed, 13 skipped |
| `pnpm lint`                                                                         | no findings                                   |

## Orchestrator runs on PostgreSQL, MySQL and MongoDB (commit `2123e8c`)

Run by the Orchestrator with the IMP-14 containers (CI images). Machine:
4 vCPU Intel Xeon @ 2.10 GHz, Node 22.23.5, Docker 29.9.3, database and test
runner on the same host. Command per database:
`CRM_PERF=1 CRM_TEST_ADAPTERS=<db> pnpm exec vitest run tests/perf -t <db>`.
Each run: 1 file, 4 passed, 4 skipped (memory filtered out by `-t`), exit 0.
Medians of 3 runs in ms, 20 target rows, `delete / recovery`:

| Database         | Mode          | 1,000 retained rows | 10,000 retained rows | Growth for 10× rows |
| ---------------- | ------------- | ------------------- | -------------------- | ------------------- |
| PostgreSQL 16.16 | best-effort   | 139 / 123           | 1,748 / 1,743        | about 13–14×        |
| PostgreSQL 16.16 | transactional | 97 / 97             | 1,666 / 1,563        | about 16–17×        |
| MySQL 8.4.13     | best-effort   | 201 / 187           | 8,280 / 8,076        | about 41–43×        |
| MySQL 8.4.13     | transactional | 126 / 120           | 8,822 / 9,066        | about 70–75×        |
| MongoDB 7.0.48   | best-effort   | 265 / 239           | 7,222 / 6,775        | about 27–28×        |
| MongoDB 7.0.48   | transactional | 243 / 247           | 7,749 / 7,454        | about 30–32×        |

**Finding (Orchestrator, technical, not a threshold failure).** On MySQL
and MongoDB the cost grows clearly faster than linearly with the retained
outbox (27–75× for 10× rows), unlike PostgreSQL and SQLite (12–17×). With
10,000 retained rows one erasure takes 7–9 s there. The cause is not
established; a hypothesis is the per-page cost of the keyset scan over the
scope's outbox rows (sort/filter without a matching index). Routed to DX for
analysis (RR-20 / TGAP-28). No pass/fail threshold was set, so this does not
fail the package; it must be reflected in the IMP-08 docs (prune advice,
expected cost) and, if a cause is found that needs a schema change (index),
escalated, because §1 of `70` forbids schema changes without escalation.
Different machines and a shared host: compare ratios, not absolute values.

## IMP-04-A — Cause of the super-linear cost (RR-20, P1)

Owner: DX Engineer · Date: 2026-12-06 · Status: **ANALYSED — fix needs a
schema change: STOPPED and escalated (70 §1)**. No `src/` change. One
test-only addition: `tests/perf/erasure-phases.test.ts` (opt-in, `CRM_PERF=1`).

### Cause

The erasure scan (`findCrmContactEventIds`) reads the scope's outbox with
`findCrmPage`: `WHERE scopeId = ? [AND createdAt > bound] ORDER BY createdAt
LIMIT 101`, plus a tie query `WHERE scopeId = ? AND createdAt = v AND id > x
ORDER BY id` whenever a page ends inside a group of equal `createdAt`
values. The outbox has these indexes only: `scopeId` (single column, from
`scopeField()`), `[status, availableAt]`, `[status, updatedAt]` and the
unique `eventId`. **No index covers `(scopeId, createdAt)`.** Every page
query therefore reads _all_ the scope's rows and sorts them to return 101.

- Queries per scan grow with _N_: about 5 per 100 rows in the measurement
  (`erasure-phases`, below), not 1. The extra ones are tie queries: rows
  written in the same millisecond share a `createdAt` (MySQL stores
  `timestamp(3)`, so the same ms ties as PostgreSQL).
- Each query costs O(_N_) (full scope read + sort).
- Total: O(\_N_²). From 1 000 to 10 000 rows the query count grows ~7.5–8×
  (66 → 521) and the rows read per query 10×: **~75×** read work, which
  matches the MySQL transactional result (70–75×). Where per-query overhead
  (round trip) dominates the scan, as on local PostgreSQL and SQLite, the
  growth stays near 12–17×; on MySQL (secondary index on `scopeId` → a
  clustered-index lookup per row, then a filesort with the `payload`) and
  MongoDB (IXSCAN `scopeId` → FETCH of every document → blocking in-memory
  SORT) the per-row cost is higher, so the quadratic term shows.

**Evidence — PostgreSQL 16.15 plans** (scratch schema, the outbox's columns
and indexes, 10 000 rows in the scope + 1 000 in another; a middle page):

| Indexes                  | Plan for one page                                             | Buffers | Page time | Full keyset scan (101 pages, DB side) |
| ------------------------ | ------------------------------------------------------------- | ------: | --------: | ------------------------------------: |
| today (`scopeId` only)   | Seq Scan, 11 000 rows filtered → top-N heapsort of 5 000 rows |     734 |   3.35 ms |                            130–140 ms |
| + `(scopeId, createdAt)` | Index Scan, `Index Cond` on both columns, no sort             |      10 |   0.07 ms |                                  4 ms |

(PostgreSQL chose a sequential scan over the `scopeId` index because the
scope is most of the table; either way every page reads the whole scope.)
MySQL 8.4 and MongoDB 7 are not available here; the commands to confirm the
same plan shape on the IMP-14 containers are listed under _To confirm on
MySQL and MongoDB_.

### Where the time goes, and the in-transaction share (Auditor's addition)

`tests/perf/erasure-phases.test.ts` wraps the plugin's adapter and every
transaction adapter it hands out, and counts outbox reads and writes
outside and inside the delete transaction. One `crmEraseContact` of a
contact with 20 events (one run per row, local machine as above):

| Adapter        | Mode          |   Rows | Total ms | Outside trx: outbox reads / ms | Inside trx: reads / ms · writes / ms | Transaction wall ms |
| -------------- | ------------- | -----: | -------: | -----------------------------: | ------------------------------------ | ------------------: |
| postgres 16.15 | best-effort   |  1 000 |      118 |                        62 / 93 | 1 / 1 · 3 / 2                        |                   7 |
| postgres 16.15 | best-effort   | 10 000 |    1 082 |                    525 / 1 044 | 1 / 2 · 3 / 2                        |                   6 |
| postgres 16.15 | transactional |  1 000 |       83 |                        59 / 64 | 1 / 1 · 3 / 8                        |                  12 |
| postgres 16.15 | transactional | 10 000 |    1 008 |                      515 / 979 | 1 / 2 · 3 / 3                        |                   7 |
| sqlite         | best-effort   | 10 000 |      918 |                      521 / 890 | 1 / 1 · 3 / 2                        |                   4 |
| sqlite         | transactional | 10 000 |      863 |                      503 / 841 | 1 / 1 · 3 / 2                        |                   4 |
| memory         | transactional | 10 000 |    6 138 |                    101 / 4 942 | 1 / 2 · 3 / 13                       |                 130 |

Reading:

- **96–97 % of the time is the discovery scan outside the transaction**
  (and, in best-effort mode, the final pass, also outside). It holds no
  transaction and takes no locks (below).
- **Inside the transaction: one outbox read + three `updateMany`**, 4–12 ms
  in total, flat in _N_. The re-scan is limited to rows created since
  `T0 − leaseMs`, so it returns one page. Without the composite index that
  one query still reads the whole scope, so on MySQL/MongoDB it costs about
  one page query of the discovery scan: CI's 8.8 s / ~515 queries ≈ **17 ms**
  per query at 10 000 rows. Expected transaction time there: tens of ms, not
  seconds. To be confirmed with the command below on IMP-14.

### Locks (MySQL InnoDB, REPEATABLE READ) — analysis

- **Reads take no locks.** The adapters issue plain `SELECT`s (no
  `FOR UPDATE` / `FOR SHARE` anywhere in `better-auth` or this plugin):
  InnoDB serves them as consistent non-locking reads from the snapshot, so
  **the in-transaction `createdAt` range scan takes no next-key locks**, and
  the discovery scan runs in autocommit outside any transaction.
- **The writes lock.** Inside the transaction:
  1. `UPDATE crmOutbox … WHERE id IN (…) AND scopeId = ?` (payload, then
     `status = pending` rows): expected access path `PRIMARY` (equality on
     ≤ 20 + recent ids) → **record locks on the erased rows only**. If the
     optimizer chose the `scopeId` index instead it would lock every scope
     row's index record and gap until commit; this must be confirmed with
     `EXPLAIN` (below).
  2. `UPDATE crmWebhookDelivery … WHERE outboxId IN (…) AND scopeId = ? AND
status = 'pending'`: path `outboxId` index → next-key locks on those
     `outboxId` entries and the gaps before them. A concurrent fan-out
     insert of a delivery whose `outboxId` falls into such a gap waits until
     commit (ms; ids are random, so rarely).
  3. The contact row (`DELETE`).
- **Dispatcher / concurrent writers in the scope.** The dispatcher's claims
  (`[status, availableAt]` / `[status, nextAttemptAt]` index paths) and new
  outbox inserts conflict only with the locked erased rows or the delivery
  gaps above, and only for the transaction's duration (local: 4–12 ms;
  MySQL estimate: tens of ms). **They are not blocked for the seconds of the
  discovery scan**, which runs outside the transaction with no locks.
  MongoDB: snapshot reads take no blocking locks; a concurrent write to one
  of the erased documents waits for the erasure transaction or, inside
  another transaction, aborts with a `WriteConflict` (only the contact's own
  rows; not verified here).

### Fix options

| Option                                                                              | Effect                                                                                                                           | Schema              | Touches approved IMP-02 code |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------- |
| **A (recommended).** Index `crmOutbox (scopeId, createdAt)` in `webhooks/schema.ts` | Each page reads ~101 rows: scan becomes O(_N_); DB time 130 ms → 4 ms (PG, 10 k). Also bounds the in-trx re-scan. No code change | **yes** (add index) | no                           |
| B. Larger internal page (e.g. 1 000) for the erasure scan only                      | ~10× fewer queries; still O(*N*²)                                                                                                | no                  | **yes** (scan) → re-audit    |
| C. Keyset by `id` instead of `createdAt`                                            | Linear on MySQL only (InnoDB `scopeId` index ends in the PK); PG/Mongo still sort; in-trx re-scan would read the whole scope     | no                  | **yes** → re-audit           |
| D. Do nothing in 0.1.5; document the cost and the prune advice (IMP-08, R-02/R-07)  | Bounded by retention pruning only                                                                                                | no                  | no                           |

Option A details, for the escalation:

- Additive index; no column, no data change. Rows are not rewritten, so
  there is **no data-loss risk**. Rollback: drop the index; v0.1.4 code
  ignores it.
- Apply: `npx @better-auth/cli migrate` / `generate` creates it. PostgreSQL's
  plain `CREATE INDEX` blocks writes to `crmOutbox` while it builds (seconds
  for 10⁵–10⁶ rows; `CREATE INDEX CONCURRENTLY` by hand avoids it). MySQL
  8.4 builds it online (`ALGORITHM=INPLACE, LOCK=NONE`). MongoDB builds it
  without blocking (since 4.2). Migration guide note needed (IMP-08/09).
- The single `scopeId` index becomes a prefix of the new one; keeping it is
  the backwards-compatible choice (dropping it is a separate decision).
- Tests affected: `tests/unit/schema-baseline.test.ts` fails by design. It
  is the "no schema change in v0.1.5" evidence (audit §R4.3 item 7), so
  option A also reverses that statement: the fixture is updated with a
  migration plan, and the release notes and changeset must say "adds an
  index" (D-18 type question). `data-inventory` is unaffected (indexes hold
  no new personal data).
- Optional `id` as third column for the tie query: InnoDB appends the PK
  anyway; PostgreSQL/MongoDB sort the (small) tie group otherwise.

### To confirm on MySQL and MongoDB (IMP-14 containers)

```sh
CRM_PERF=1 CRM_TEST_ADAPTERS=<db> pnpm exec vitest run tests/perf/erasure-phases -t <db>
```

```sql
-- MySQL 8.4, after a perf run with a retained table (or seed 10 000 rows):
EXPLAIN FORMAT=TREE SELECT * FROM crmOutbox WHERE scopeId = 'default'
  AND createdAt > NOW(3) - INTERVAL 2 HOUR ORDER BY createdAt LIMIT 101;
EXPLAIN UPDATE crmOutbox SET updatedAt = NOW(3)
  WHERE id IN ('<id1>', '<id2>') AND scopeId = 'default';   -- expect key: PRIMARY
-- During a transactional erasure (second session):
SELECT object_name, index_name, lock_type, lock_mode, COUNT(*)
  FROM performance_schema.data_locks GROUP BY 1, 2, 3, 4;
```

```js
// MongoDB 7: expect IXSCAN(scopeId) → FETCH → SORT, totalDocsExamined ≈ N
db.crmOutbox
  .find({
    scopeId: "default",
    createdAt: { $gt: new Date(Date.now() - 7200e3) },
  })
  .sort({ createdAt: 1 })
  .limit(101)
  .explain("executionStats");
```

### Skip count

`erasure-phases` registers kinds × 2 modes × 2 sizes tests, all skipped
without `CRM_PERF=1`: default `pnpm test` goes from 13 to **21 skipped**.

### Commands run (IMP-04-A)

| Command                                                                                | Result                                    |
| -------------------------------------------------------------------------------------- | ----------------------------------------- |
| `psql … -f plan2.sql` (scratch schema `imp04a`, dropped afterwards)                    | plans and scan times above                |
| `CRM_PERF=1 CRM_TEST_ADAPTERS=postgres pnpm exec vitest run tests/perf/erasure-phases` | 8 passed (postgres + memory)              |
| `CRM_PERF=1 pnpm exec vitest run tests/perf/erasure-phases -t sqlite`                  | 4 passed, 4 skipped (memory filtered out) |

## Option A — evidence required by the Auditor if the maintainer approves it (Q-05)

Recorded by the Orchestrator from the Auditor's message of 2026-12-06 (no
decision yet; D-33):

1. Declaration through the Better Auth plugin schema API, proven on the
   generated schema of every adapter (Kysely PG/MySQL/SQLite, Mongo, memory);
   consider `(scopeId, createdAt, id)` for keyset ties; MySQL index name ≤ 64
   characters.
2. Baseline fixture and `schema-baseline.test.ts` updated (not deleted or
   skipped); `impl/schema-diff.sh` shows exactly one delta (the index); a
   mutation (extra field) still fails.
3. Generated migration per adapter; upgrade on a populated v0.1.4 database
   (PG, MySQL, SQLite) then the suite; rollback (drop index) with v0.1.4 and
   v0.1.5 code; build cost/lock guidance (PG `CONCURRENTLY`, MySQL online DDL).
4. Plans after the change: PG/MySQL `EXPLAIN` of page and tie queries (index,
   no full sort); Mongo `executionStats` (IXSCAN, examined ≈ returned); MySQL
   `UPDATE`/`data_locks` check.
5. `CRM_PERF=1` erasure-latency and erasure-phases on all three databases,
   near-linear scaling vs the RR-20 numbers.
6. Full matrix at the submission commit; every "no schema change / no
   migration" text corrected (impl/IMP-02, IMP-07, docs, changeset), shown to
   be caught by T-CLAIMS; IMP-13 upgrade note states a migration is required.
7. Re-audit scope: schema-invariance claims of §R5/§R6 re-checked; approved
   erasure code needs no re-review if no other src logic changes.

Option B = resubmission of IMP-02+03. Option D = RR-20 documented residual
risk with a scale limit; needs Legal's view on Art. 12(3) timing (asked).

## Orchestrator verification on MySQL and MongoDB (IMP-04-A, 2026-12-06)

**Phase split** (`tests/perf/erasure-phases.test.ts` at `7bdb87b`, IMP-14
containers, same machine as above; each run 1 file, 4 passed, 4 skipped
(memory filtered), exit 0). One run per row, 20 target rows:

| Database       | Mode          | Retained rows | Total ms | Outside tx: reads / ms | Inside tx: reads / ms, writes / ms | Transaction ms |
| -------------- | ------------- | ------------- | -------- | ---------------------- | ---------------------------------- | -------------- |
| MySQL 8.4.13   | best-effort   | 1,000         | 207      | 64 / 174               | 1 / 2, 3 / 5                       | 13             |
| MySQL 8.4.13   | best-effort   | 10,000        | 10,092   | 559 / 10,013           | 1 / 27, 3 / 4                      | 35             |
| MySQL 8.4.13   | transactional | 1,000         | 128      | 54 / 111               | 1 / 1, 3 / 6                       | 12             |
| MySQL 8.4.13   | transactional | 10,000        | 9,644    | 528 / 9,575            | 1 / 25, 3 / 4                      | 34             |
| MongoDB 7.0.48 | best-effort   | 1,000         | 272      | 70 / 237               | 1 / 3, 3 / 5                       | 15             |
| MongoDB 7.0.48 | best-effort   | 10,000        | 7,276    | 474 / 7,204            | 1 / 19, 3 / 4                      | 29             |
| MongoDB 7.0.48 | transactional | 1,000         | 246      | 53 / 225               | 1 / 3, 3 / 5                       | 15             |
| MongoDB 7.0.48 | transactional | 10,000        | 8,705    | 476 / 8,638            | 1 / 20, 3 / 6                      | 33             |

Result: on MySQL and MongoDB too, more than 99 % of the time at 10,000 rows
is the discovery scan outside the transaction. The delete transaction lasts
29–35 ms at 10,000 rows (12–15 ms at 1,000); the in-transaction re-scan is
one read (19–27 ms at 10,000 rows) and grows with N, but stays in the tens of
ms at the tested size.

**MySQL plans and locks** (scratch model, not the Better Auth-generated
DDL: a `mysql:8.4` container with `crmOutbox` / `crmWebhookDelivery` built
from `tests/fixtures/plugin-schema-v0.1.4.json` — same indexed columns and
indexes, approximate column types; 10,000 outbox rows and one pending
delivery each in one scope; container removed afterwards):

- Page query `WHERE scopeId=? AND createdAt>? ORDER BY createdAt LIMIT 101`:
  `Index lookup using ix_scope` → `Filter` → `Sort … limit input to 101`
  over ~4,883 estimated rows — the full-scope read + sort that IMP-04-A
  describes.
- `UPDATE crmOutbox … WHERE id IN (…) AND scopeId=?`: `key: PRIMARY`,
  `type: range`, 3 rows.
- `UPDATE crmWebhookDelivery … WHERE outboxId IN (…) AND scopeId=? AND
  status='pending'`: `key: ix_ob` (outboxId).
- `performance_schema.data_locks` inside an open transaction after both
  updates: `crmOutbox` PRIMARY `X,REC_NOT_GAP` × 3 (the erased rows only);
  `crmWebhookDelivery` `ix_ob` `X` × 3 and `X,GAP` × 3, PRIMARY
  `X,REC_NOT_GAP` × 3; table `IX` on both. Running the page query in the
  same transaction added **no** locks (consistent non-locking read).

Conclusion: DX's lock analysis holds on MySQL 8.4 for this model. The
dispatcher and concurrent writers in the scope can wait only on the erased
outbox rows and on the delivery `outboxId` entries/gaps of the erased
events, for the transaction's tens of ms — not for the seconds of the scan.
MongoDB `explain("executionStats")` was not run; the phase split above is the
MongoDB evidence.

## `reason: "erasure"` and R-31-S1 (D-100 Q-03 D, D-103, D-105)

Implementation ids: TECH-121 (`reason`), TECH-122 (S1 recovery rule).
Legal: §31.1 R-31-M1, R-31-M2, R-31-S1; §31.2 wording guard.

### Code

| File                              | Change                                                                                                                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/events.ts`              | `"contact.deleted": { contactId; scopeId; reason?: "erasure" }`; docblock: set only by `crmEraseContact`, absent on every other path, absence ≠ data may be kept (R-31-M1/M2)                                                                       |
| `src/modules/contacts/service.ts` | `deleteContactErasing(…, reason?)`: the key is spread in only when given (absent, never `undefined`/`null`); `eraseContact` passes `"erasure"`; recovery path records `{ ...subject, reason: "erasure" }` unless one **with** that reason is stored |
| `src/modules/webhooks/erasure.ts` | `findCrmContactDeletedEvent(adapter, subject, reason?)`: with `reason`, only a stored event carrying it counts. No new query: same keyset scan, one more field compared                                                                             |

`crmDeleteContact` never sets the field. In-process `events` handlers get
the same payload as the outbox (they are called by the delete only, never
by a recovery). Serialization: the outbox stores the payload as
`{ json: "<serialized data>" }`; the key is in the JSON only when set.

### Tests

`tests/integration/contact-deleted-reason.test.ts` (new; SQLite, memory,
and each `CRM_TEST_ADAPTERS` database), 8 tests per adapter:

1. `crmDeleteContact`: stored, delivered and in-process payloads are
   exactly `{ contactId, scopeId }`; `"reason" in payload` is `false`.
2. `crmEraseContact` with `activityRecords: "erase"` and `"keep"`:
   `reason: "erasure"` stored, in the delivered webhook body, and in the
   in-process handler's data.
3. `crmEraseContact` without the activities module: same.
4. Recovery for a contact deleted outside the CRM (no stored event): one
   event with `reason`, delivered; in-process handlers not called.
5. **Case 2 (D-105)**: `crmDeleteContact` then `crmEraseContact`: two stored
   events (without and with `reason`), both delivered; a repeated erase
   records nothing (`deletedEventRecorded: false`, still 2).
6. **Case 2, other order (D-105)**: the receiver answers 503 for the event
   without `reason`; the event with `reason` is delivered first; the retry
   of the first then delivers it: delivered order `[with reason, without]`.
7. A repeated `crmEraseContact` on an existing contact records one event.

`tests/integration/contact-erasure.test.ts` (changed, not deleted): the
two recovery tests that expected "the failed delete already recorded it"
now expect 2 `contact.deleted` events and `deletedEventRecorded: true`
("(c) completes an erasure …", "H-1 (legal §18.3) …").

`tests/type-tests/webhooks.test-d.ts`: `reason` is the optional literal
`"erasure"`; any other value is a type error (`@ts-expect-error`).

Mutations (each run, then reverted):

| Mutation                                                |              Failures |
| ------------------------------------------------------- | --------------------: |
| `crmDeleteContact` passes `"erasure"`                   |                     4 |
| `crmEraseContact` (contact exists) passes no reason     |                     6 |
| recovery records the event without `reason`             |                     2 |
| S1 filter removed (any stored `contact.deleted` counts) | 8 (rerun with test 6) |

### Docs and changesets (Legal §31 wording)

- `docs/guides/erasure.md` §4, new subsection "`reason: \"erasure\"` on
  `contact.deleted`": means only "recorded by `crmEraseContact`"; absent
  on every other path; absence does not mean the data may be kept nor that
  no erasure request exists; case 1 (request answered with
  `crmDeleteContact`) and case 2 named; field is a help, not an Art. 19
  notification; controller's duty; twice, either order, idempotent, the one
  with `reason` is the erasure signal. §7 recovery sentence updated.
- `docs/guides/webhooks.md`: payload with optional `reason`, same guards.
- `docs/architecture/contacts.md`: event table (`delete / erase`,
  `reason?` with footnote), recovery bullet (two events, either order).
- `.changeset/contact-deleted-erasure-reason.md` (new, patch);
  `.changeset/upgrade-notes-0-1-5.md` (new bullet);
  `.changeset/contact-delete-erases-webhook-events.md` (recovery rule).
- R-31-M2: no text calls a `contact.deleted` without `reason` "not erased"
  or "soft"; the erasure guide states that `crmDeleteContact` is not a
  complete erasure on its own (activity-record text). ADR 0038 is IMP-18.

### Commands run

| Command                                                     | Result                                                                                                                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                                 | exit 0; 1 warning (the 3.2 MiB IMP-15 evidence file `imp15/evidence/mongodb-find-commands.json` exceeds Biome's file size limit; committed in `86bb47b`, not part of this package) |
| `pnpm typecheck`                                            | exit 0                                                                                                                                                                             |
| `pnpm test:types`                                           | 17 files, 104 passed, no type errors                                                                                                                                               |
| `pnpm test` (sqlite, memory)                                | 101 files passed, 2 skipped; 2900 passed, 21 skipped                                                                                                                               |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PG 16)              | 101 files passed, 2 skipped; 2900 passed, 21 skipped                                                                                                                               |
| MySQL 8.4 (`run-matrix.sh`)                                 | 101 files passed, 2 skipped; 2900 passed, 21 skipped                                                                                                                               |
| MongoDB 7 (`run-matrix.sh`)                                 | 101 files passed, 2 skipped; 2900 passed, 21 skipped                                                                                                                               |
| `vitest run tests/unit tests/docs` after the last doc edits | 39 files, 1449 passed                                                                                                                                                              |

## IMP-04-F1 (Legal §33 R-33-S1/S2, Auditor R29 D18; D-113, D-114)

Docs only, no changeset of its own (D-24): it edits the existing ones.

| Item    | Change                                                                                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-33-S1 | "treat the one with `reason` as the erasure signal" replaced in `.changeset/contact-deleted-erasure-reason.md`, the upgrade notes, the webhooks guide and erasure §4: handle every event; the one with `reason` is not an error, and the one without it is not a request to keep the data                                                                  |
| R-33-S2 | webhooks guide: "first without `reason` and later with it, in either order" → "without `reason` and with it, in either order"                                                                                                                                                                                                                              |
| D18     | erasure §4 and the changeset: a repeated call records nothing more only while the erasure event is still stored; after pruning, a repeated `crmEraseContact` records and delivers another `contact.deleted` with `reason` (observed by `tests/audit/imp04-reason-probes.test.ts`). "twice" → "more than once" there and in `docs/architecture/contacts.md` |

Checks: lint 0 (same 1 pre-existing size warning), unit/docs tests 1449
passed, typecheck 0, default suite 2930 passed / 21 skipped (102 files; includes the Auditor's probes). Docs only: no adapter run needed for the text, the source is unchanged since IMP-16 (7cc1611).
