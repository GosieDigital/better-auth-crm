# IMP-14 — Database-matrix evidence

Owner: Orchestrator (runs) → Auditor (re-runs) · Status: **IN PROGRESS**
(baseline recorded; per-package runs follow)

## Method

- Script: `impl/run-matrix.sh <postgres|mysql|mongodb> <worktree> <log>`.
  It mirrors the `postgres`, `mysql` and `mongodb` jobs of
  `.github/workflows/ci.yml` (same images, server arguments, replica set for
  MongoDB, and the same "suite really used the database" counters).
- Runs execute in a detached git worktree at the stated commit, so concurrent
  pushes cannot change the code under test.
- Environment: Orchestrator cloud container, Node 22.23.5, pnpm 10.28.0,
  Docker 29.9.3. Not GitHub Actions: CI evidence still requires a PR (Q-02).

## Run 0 — baseline before any v0.1.5 code (commit `c65a24b`, = v0.1.4 `src`)

| Database (F-7)                             | Files     | Tests                            | Exit | "Really used" counters                                               |
| ------------------------------------------ | --------- | -------------------------------- | ---- | -------------------------------------------------------------------- |
| PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) | 74 passed | 2000 passed, 5 skipped, 0 failed | 0    | `xact_commit` 99,081 (CI threshold > 10,000)                         |
| MySQL 8.4.13, `REPEATABLE-READ`            | 74 passed | 2000 passed, 5 skipped, 0 failed | 0    | `Com_create_db` 538, `Com_commit` 7,765 (CI: > 100 / > 1,000)        |
| MongoDB 7.0.48, single-node replica set    | 74 passed | 2000 passed, 5 skipped, 0 failed | 0    | inserts 11,565, committed transactions 4,126 (CI: > 5,000 / > 1,000) |

The suite includes the audit evidence tests (`tests/audit/`), which pass on
all three databases: the AUD-015-P01 / P01-extended / P08 defects reproduce
on PostgreSQL, MySQL and MongoDB, not only on SQLite.

## Per-package runs

| Run | Commit    | Packages included                                                                                                      | PostgreSQL                                               | MySQL                                                                                                                                 | MongoDB                                                          |
| --- | --------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1   | `018a3f5` | — (discarded: environment fault)                                                                                       | invalid                                                  | invalid                                                                                                                               | invalid                                                          |
| 1b  | `018a3f5` | IMP-01, IMP-02+03 before the recovery path (src = `ef41663`)                                                           | 2217 passed / 5 skipped, exit 0                          | 2217 passed / 5 skipped, exit 0                                                                                                       | 2217 passed / 5 skipped, exit 0                                  |
| 2   | `5fb4a57` | IMP-02+03 as first submitted (incl. `crmEraseContact`, src = `d103453`)                                                | 2250 passed / 5 skipped, exit 0                          | stopped (superseded)                                                                                                                  | not run (superseded)                                             |
| 3   | `e6d700f` | IMP-02+03 after rework IMP-02-R1 (src = `c0c4576`); also covers `509d2bf`, `c960e98` (docs only)                       | 2279 passed / 5 skipped, exit 0                          | 2279 passed / 5 skipped, exit 0                                                                                                       | 2279 passed / 5 skipped, exit 0                                  |
| 4   | `6f42da6` | + IMP-07 (`534bb91`), IMP-01b, Auditor probes `tests/audit/imp02-erasure-probes.test.ts`, IMP-04 perf suite (gated)    | 2313 passed / 13 skipped, exit 0                         | 2313 passed / 13 skipped, exit 0                                                                                                      | 2313 passed / 13 skipped, exit 0                                 |
| 5   | `a19c182` | + IMP-02-F1 (`653eed2`), IMP-10 (`31409a9`) + Legal §21 changes                                                        | 2340 passed / 13 skipped, exit 0                         | 2340 passed / 13 skipped, exit 0                                                                                                      | 2340 passed / 13 skipped, exit 0                                 |
| 6   | `87051ce` | + IMP-07-F1 (`1607080`), A04-S1 (`9eb3a36`), IMP-04-A perf-phases suite (gated)                                        | 2387 passed / 21 skipped, exit 0                         | 2387 passed / 21 skipped, exit 0                                                                                                      | 2387 passed / 21 skipped, exit 0                                 |
| 7   | `bca80ec` | + IMP-10-F1 (`2ba213c`), docs follow-ups (`b0118d2`, `a373f87`)                                                        | 2399 passed / 21 skipped, exit 0 (`xact_commit` 120,527) | 2399 passed / 21 skipped, exit 0 (`Com_create_db` 631, `Com_commit` 9,092)                                                            | 2399 passed / 21 skipped, exit 0 (inserts 13,388, commits 4,777) |
| 8   | `4c1b760` | + IMP-05 (`9b80e48`, `crmEraseContact` activity records)                                                               | 2466 passed / 21 skipped, exit 0 (`xact_commit` 131,861) | 2466 passed / 21 skipped, exit 0 (`Com_create_db` 664, `Com_commit` 9,712)                                                            | 2466 passed / 21 skipped, exit 0 (inserts 14,665, commits 5,051) |
| 9   | `6cb30ea` | + IMP-05 audit probes (`4048513`), IMP-06 (`468e91e`), IMP-05-F1 docs                                                  | 2526 passed / 21 skipped, exit 0 (`xact_commit` 131,897) | **1 failed** / 2525 passed / 21 skipped, **exit 1** (`Com_create_db` 687, `Com_commit` 11,037) — timeout in an audit probe, see below | 2526 passed / 21 skipped, exit 0 (inserts 17,542, commits 6,113) |
| 10  | `0c019e1` | + IMP-06-R1 (`8c9ab30`), IMP-08-R1 (`3f79491`), Auditor 60 s probe timeouts (`bd22c39`)                                | 2598 passed / 21 skipped, exit 0 (`xact_commit` 142,103) | 2598 passed / 21 skipped, exit 0 (`Com_create_db` 690, `Com_commit` 11,059)                                                           | 2598 passed / 21 skipped, exit 0 (inserts 17,575, commits 6,127) |
| 11  | `a96e669` | + IMP-08-R2 (`e737aa6`), IMP-06-F1 (`0608f0d`), IMP-08-R3 (`dee16d7`), checker nit (`0c44a87`), Auditor R17/R19 probes | 2699 passed / 21 skipped, exit 0 (`xact_commit` 137,582) | 2699 passed / 21 skipped, exit 0 (`Com_create_db` 690, `Com_commit` 11,058)                                                           | 2699 passed / 21 skipped, exit 0 (inserts 17,577, commits 6,126) |

### Run 1 — discarded (environment fault)

All three logs show 544 identical failures (connection timeouts), empty
database version strings and empty "really used" counters. Cause: the Docker
daemon in the Orchestrator container had stopped (last daemon log 01:54 UTC;
the session's worker was restarted afterwards), so no database was reachable.
This run says **nothing** about the code. The script now aborts with
`INVALID RUN` when the daemon or the database is unreachable instead of
running the suite. Re-run as run 1b.

### Run 1b — `018a3f5` (valid)

| Database                                   | Files     | Tests                            | Exit | "Really used" counters                                               |
| ------------------------------------------ | --------- | -------------------------------- | ---- | -------------------------------------------------------------------- |
| PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) | 79 passed | 2217 passed, 5 skipped, 0 failed | 0    | `xact_commit` 100,551 (CI threshold > 10,000)                        |
| MySQL 8.4.13, `REPEATABLE-READ`            | 79 passed | 2217 passed, 5 skipped, 0 failed | 0    | `Com_create_db` 557, `Com_commit` 7,986 (CI: > 100 / > 1,000)        |
| MongoDB 7.0.48, single-node replica set    | 79 passed | 2217 passed, 5 skipped, 0 failed | 0    | inserts 11,962, committed transactions 4,310 (CI: > 5,000 / > 1,000) |

Superseded for audit purposes by run 2 (the submitted commit). It shows the
IMP-02+03 code before the recovery path has no database-specific failure.
The skip count (5) equals run 0; the identity of the skipped tests was not compared.

### Run 2 — `5fb4a57` (partial, superseded)

PostgreSQL 16.16: 80 files passed, 2250 passed, 5 skipped, 0 failed, exit 0,
`xact_commit` 107,537. MySQL was stopped mid-run and MongoDB not started,
because the DX rework `c0c4576` (legal §18) replaced the code under review.
No conclusion is drawn for MySQL or MongoDB at this commit.

### Run 3 — `e6d700f` (valid; audit target of IMP-02+03 after IMP-02-R1)

| Database                                   | Files     | Tests                            | Exit | "Really used" counters                                               |
| ------------------------------------------ | --------- | -------------------------------- | ---- | -------------------------------------------------------------------- |
| PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) | 80 passed | 2279 passed, 5 skipped, 0 failed | 0    | `xact_commit` 104,558 (CI threshold > 10,000)                        |
| MySQL 8.4.13, `REPEATABLE-READ`            | 80 passed | 2279 passed, 5 skipped, 0 failed | 0    | `Com_create_db` 577, `Com_commit` 8,187 (CI: > 100 / > 1,000)        |
| MongoDB 7.0.48, single-node replica set    | 80 passed | 2279 passed, 5 skipped, 0 failed | 0    | inserts 12,295, committed transactions 4,469 (CI: > 5,000 / > 1,000) |

Both outbox modes run inside the default suite (the erasure tests are
registered per adapter × mode; per DX evidence `impl/IMP-02.md`, not
independently enumerated here). Database versions equal the CI service
images (`postgres:16`, `mysql:8.4`, `mongo:7`). This is a local run that
mirrors CI; it is **not** a CI run (no PR, Q-02 open). Commits `509d2bf` and
`c960e98` change only `.coordination/` and `docs/legal/`, verified by
`git diff --stat`.

### Run 4 — `6f42da6` (valid)

| Database                                   | Files                | Tests                             | Exit | "Really used" counters                                               |
| ------------------------------------------ | -------------------- | --------------------------------- | ---- | -------------------------------------------------------------------- |
| PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) | 81 passed, 1 skipped | 2313 passed, 13 skipped, 0 failed | 0    | `xact_commit` 116,352 (CI threshold > 10,000)                        |
| MySQL 8.4.13, `REPEATABLE-READ`            | 81 passed, 1 skipped | 2313 passed, 13 skipped, 0 failed | 0    | `Com_create_db` 596, `Com_commit` 8,854 (CI: > 100 / > 1,000)        |
| MongoDB 7.0.48, single-node replica set    | 81 passed, 1 skipped | 2313 passed, 13 skipped, 0 failed | 0    | inserts 13,052, committed transactions 4,602 (CI: > 5,000 / > 1,000) |

From this run on, the script also writes a vitest JSON report, so skipped
tests are listed by name (Auditor request, 2026-12-06). The 13 skipped tests
on each database are:

- **8 × `tests/perf/erasure-latency.test.ts`** (gated by `CRM_PERF=1`):
  `<db>` and `memory` × `best-effort`/`transactional` × 1,000/10,000 rows.
- **5 pre-existing skips**, whose conditions are byte-identical at v0.1.4
  (`2533f41`) — checked with `git grep`:
  - `custom-attributes.test.ts` "custom attributes on memory never duplicates
    a value when two writes to one record race" (`it.skipIf(kind === "memory" …)`);
  - `lifecycle-cas.test.ts` "… on `<db>` contact / company guards the initial
    placement of a record that predates the lifecycle" (2; `it.runIf(kind === "memory")`);
  - `version-counter.test.ts` "… on memory of two transactions that expect the
    same version, exactly one writes" and "… concurrent writes without an
    expected version …" (2; `it.runIf(realTransactions(kind))`).

No skipped test is in an erasure or audit file (`tests/audit/**`,
`contact-erasure.test.ts`, `erasure-classification.test.ts`). The "1 skipped"
test file is `tests/perf/erasure-latency.test.ts`.

### Run 5 — `a19c182` (valid; covers IMP-02-F1 and IMP-10 submissions)

| Database                                   | Files                | Tests                             | Exit | "Really used" counters                                               |
| ------------------------------------------ | -------------------- | --------------------------------- | ---- | -------------------------------------------------------------------- |
| PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) | 82 passed, 1 skipped | 2340 passed, 13 skipped, 0 failed | 0    | `xact_commit` 113,466 (CI threshold > 10,000)                        |
| MySQL 8.4.13, `REPEATABLE-READ`            | 82 passed, 1 skipped | 2340 passed, 13 skipped, 0 failed | 0    | `Com_create_db` 606, `Com_commit` 8,958 (CI: > 100 / > 1,000)        |
| MongoDB 7.0.48, single-node replica set    | 82 passed, 1 skipped | 2340 passed, 13 skipped, 0 failed | 0    | inserts 13,182, committed transactions 4,690 (CI: > 5,000 / > 1,000) |

Skipped tests by name (JSON report): identical to run 4 — 8 ×
`tests/perf/erasure-latency.test.ts` (`<db>`/memory × 2 modes × 2 sizes) and
the 5 pre-existing v0.1.4 skips. Same totals as the Auditor's own matrix at
`653eed2` (§R7). `tests/perf/erasure-phases.test.ts` (IMP-04-A, `7bdb87b`)
is not in this commit; it will add 8 gated skips from the next run.

### Run 6 — `87051ce` (valid)

| Database                                   | Files                | Tests                             | Exit | "Really used" counters                                               |
| ------------------------------------------ | -------------------- | --------------------------------- | ---- | -------------------------------------------------------------------- |
| PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) | 84 passed, 2 skipped | 2387 passed, 21 skipped, 0 failed | 0    | `xact_commit` 119,718 (CI threshold > 10,000)                        |
| MySQL 8.4.13, `REPEATABLE-READ`            | 84 passed, 2 skipped | 2387 passed, 21 skipped, 0 failed | 0    | `Com_create_db` 631, `Com_commit` 9,094 (CI: > 100 / > 1,000)        |
| MongoDB 7.0.48, single-node replica set    | 84 passed, 2 skipped | 2387 passed, 21 skipped, 0 failed | 0    | inserts 13,388, committed transactions 4,777 (CI: > 5,000 / > 1,000) |

Skipped by name, per database: 8 × `tests/perf/erasure-latency.test.ts`
and 8 × `tests/perf/erasure-phases.test.ts` (both gated by `CRM_PERF=1`;
`<db>`/memory × 2 modes × 2 sizes), plus the 5 pre-existing v0.1.4 skips
listed under run 4. The 2 skipped files are the two perf files. Totals and
skip names match the Auditor's own matrix at `87051ce` (§R11).

### Run 7 — `bca80ec` (valid)

84 files passed, 2 skipped, on each database; skips by name identical to run
6 (16 `CRM_PERF`-gated + 5 v0.1.4). Counters in the table above.

### Run 8 — `4c1b760` (valid)

85 files passed, 2 skipped, on each database (PostgreSQL 16.16, MySQL 8.4.13
REPEATABLE-READ, MongoDB 7.0.48 replica set); skips by name identical to run
7 (16 `CRM_PERF`-gated + 5 v0.1.4: custom-attributes memory race,
lifecycle-cas ×2, version-counter ×2). +67 tests against run 7 are IMP-05's
(`contact-erasure-activity-records` and related). IMP-05-R1 (`021f08f`) is
docs-only and is not in this run; IMP-06 work-in-progress (`303c743`) is not
in this run either.

### Run 9 — `6cb30ea` (NOT green: 1 failure on MySQL)

PostgreSQL 16.16 and MongoDB 7.0.48: 87 files passed, 2 skipped; 2526
passed, 21 skipped; skips by name identical to run 8. MySQL 8.4.13: **exit 1**,
1 failed, 2525 passed, 21 skipped (same 21 skips).

Failure: `tests/audit/imp05-activity-erasure-probes.test.ts` › "IMP-05 audit
probes on mysql › transactional outbox › 230 mixed records (130 sole-subject,
100 deal-linked) across batches: counts exact, no text left anywhere" —
`TestTimeoutError: Test timed out in 5000ms` (5009 ms). No assertion failed;
the vitest default `testTimeout` (5 s) applies to PG/MySQL
(`vitest.config` sets 30 s only for Mongo).

Follow-up (same commit, MySQL only, that file, 3 repetitions): 12/12 passed
each time; the 230-record MySQL probes took 4141 / 4475 / 3912 ms
(transactional) and 3547 / 4002 / 3870 ms (best-effort) — under 1.1 s of
margin. Classified as a test-harness timeout margin in an Auditor-owned probe,
not a product failure; the run is still recorded as failed. Auditor asked to
give the heavy probes an explicit timeout without changing assertions. The
MySQL leg is to be re-run on the next head.

DX-reported for comparison: default + PG 2514 passed / 21 skipped (without
the Auditor's probes); Auditor at `6cb30ea` with all probes: 2532 / 21 on
default/PG/MySQL/Mongo.

### Run 10 — `0c019e1` (valid, green)

90 files passed, 2 skipped, on each database; skips by name identical to
runs 8–9 (16 `CRM_PERF`-gated + 5 v0.1.4). The run-9 MySQL timeout does not
recur (Auditor `bd22c39` gives the two 230-record probes an explicit 60 s
timeout; assertions unchanged). Not included: IMP-08-R2 (`e737aa6`),
IMP-06-F1 (`0608f0d`), IMP-08-R3 (`dee16d7`), checker nit (`0c44a87`),
Auditor R17 probe tightening — run 11 covers them.

### Run 11 — `a96e669` (valid, green)

90 files passed, 2 skipped, on each database; skips by name identical to
runs 8–10 (16 `CRM_PERF`-gated + 5 v0.1.4: custom-attributes memory race,
lifecycle-cas ×2, version-counter ×2). Covers IMP-06 complete (R1 + F1) and
IMP-08 complete (R1–R3). Not included: IMP-09 (`c6d1341`, `e06fa04`; its
runtime recipe test `privacy-guide-recipes.test.ts` is new) — the next run
covers it.

## Run 12 — `29418bc` (IMP-09-R1 + query.md/ADR F-13; before IMP-13)

| DB         | Version                  | Files                 | Tests                    | Exit |
| ---------- | ------------------------ | --------------------- | ------------------------ | ---- |
| PostgreSQL | 16.16                    | 92 passed / 2 skipped | 2715 passed / 21 skipped | 0    |
| MySQL      | 8.4.13 (REPEATABLE-READ) | 92 passed / 2 skipped | 2715 passed / 21 skipped | 0    |
| MongoDB    | 7.0.48                   | 92 passed / 2 skipped | 2715 passed / 21 skipped | 0    |

Skips: 16 CRM_PERF-gated + the same 5 v0.1.4 skips as runs 8–11. No failures. Counters: pg xact_commit 134583; mysql Com_commit 11082; mongo inserts 17624 / commits 6148. Not yet covering IMP-13 (`3bf3f04`, +67 tests) or IMP-09-R2; run 13 follows on the R2 head.

## Run 13 — `75f9a40` (IMP-13 + IMP-13-R1, IMP-09-R2 + R2b)

First attempt at 16:56 was INVALID (docker daemon not running; no tests executed); daemon restarted, run repeated.

| DB         | Version                  | Files                 | Tests                    | Exit |
| ---------- | ------------------------ | --------------------- | ------------------------ | ---- |
| PostgreSQL | 16.16                    | 94 passed / 2 skipped | 2799 passed / 21 skipped | 0    |
| MySQL      | 8.4.13 (REPEATABLE-READ) | 94 passed / 2 skipped | 2799 passed / 21 skipped | 0    |
| MongoDB    | 7.0.48                   | 94 passed / 2 skipped | 2799 passed / 21 skipped | 0    |

Skips: 16 CRM_PERF-gated + the same 5 v0.1.4 skips per DB as runs 8–12. No failures. Counters: pg xact_commit 138388; mysql Com_commit 11145; mongo inserts 17716 / commits 6199. Covers `changeset-citations`, `privacy-guide-recipes` (guide blocks run verbatim) and the inverted Auditor IMP-09 probes.

## Run 14 — `f25c129` (IMP-11 + IMP-11-F1, IMP-12; before IMP-12-R1 draft `a6944d0` and the D10 fix)

| DB         | Version                  | Files                 | Tests                    | Exit |
| ---------- | ------------------------ | --------------------- | ------------------------ | ---- |
| PostgreSQL | 16.16                    | 96 passed / 2 skipped | 2831 passed / 21 skipped | 0    |
| MySQL      | 8.4.13 (REPEATABLE-READ) | 96 passed / 2 skipped | 2831 passed / 21 skipped | 0    |
| MongoDB    | 7.0.48                   | 96 passed / 2 skipped | 2831 passed / 21 skipped | 0    |

Skips: 16 CRM_PERF-gated + the same 5 v0.1.4 skips per DB as runs 8–13. No failures. Counters: pg xact_commit 141307; mysql Com_commit 11403; mongo inserts 18129 / commits 6440. Includes `scope-purge-guide` (verbatim guide block) and the Auditor's R24 IMP-11 probes as committed at that head (they record AUD-015-D10/D11 behaviour, so green here does not mean D10 is fixed).

## Run 15 — `1e494c3` (IMP-11-R1 + IMP-09-F2/F3 `fd5f304`, IMP-12-R1 final `f2455a8`)

| DB         | Version                  | Files                  | Tests                    | Exit |
| ---------- | ------------------------ | ---------------------- | ------------------------ | ---- |
| PostgreSQL | 16.16                    | 100 passed / 2 skipped | 2861 passed / 21 skipped | 0    |
| MySQL      | 8.4.13 (REPEATABLE-READ) | 100 passed / 2 skipped | 2861 passed / 21 skipped | 0    |
| MongoDB    | 7.0.48                   | 100 passed / 2 skipped | 2861 passed / 21 skipped | 0    |

Skips: 16 CRM_PERF-gated + the same 5 v0.1.4 skips per DB as runs 8–14. No failures. Counters: pg xact_commit 146100; mysql Com_commit 14054; mongo inserts 21159 / commits 6856. First run on MySQL and MongoDB of the D10 paging tests (601 links, 122 deliveries), the inverted R24 probes, the D11 probe and the new `docs-findmany-limit` and `user-reference-table` guards. Matches DX-reported 2861/21 (default, Postgres).

## Run 16 — 624ba54 (Orchestrator, local Docker, 2026-12-06)

| DB         | Version                  | Result                           |
| ---------- | ------------------------ | -------------------------------- |
| PostgreSQL | 16.16                    | 2967 passed / 21 skipped, exit 0 |
| MySQL      | 8.4.13 (REPEATABLE-READ) | 2967 passed / 21 skipped, exit 0 |
| MongoDB    | 7.0.48                   | 2967 passed / 21 skipped, exit 0 |

The 21 skips are the same as in runs 12–15: 16 gated on `CRM_PERF`, 5 already
skipped in v0.1.4. The MySQL test that timed out in CI run 47702392188
(`contact-erasure-activity-records`, best-effort beforeDelete veto) passed
here in 1,480 ms (transactional variant 1,182 ms). 624ba54 is not the release
candidate (D-135); this run is evidence for the code at that commit only.
