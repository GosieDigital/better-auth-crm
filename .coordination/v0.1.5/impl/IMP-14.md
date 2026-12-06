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

| Run | Commit    | Packages included                                                                                | PostgreSQL                      | MySQL                           | MongoDB                         |
| --- | --------- | ------------------------------------------------------------------------------------------------ | ------------------------------- | ------------------------------- | ------------------------------- |
| 1   | `018a3f5` | — (discarded: environment fault)                                                                 | invalid                         | invalid                         | invalid                         |
| 1b  | `018a3f5` | IMP-01, IMP-02+03 before the recovery path (src = `ef41663`)                                     | 2217 passed / 5 skipped, exit 0 | 2217 passed / 5 skipped, exit 0 | 2217 passed / 5 skipped, exit 0 |
| 2   | `5fb4a57` | IMP-02+03 as first submitted (incl. `crmEraseContact`, src = `d103453`)                          | 2250 passed / 5 skipped, exit 0 | stopped (superseded)            | not run (superseded)            |
| 3   | `e6d700f` | IMP-02+03 after rework IMP-02-R1 (src = `c0c4576`); also covers `509d2bf`, `c960e98` (docs only) | 2279 passed / 5 skipped, exit 0 | 2279 passed / 5 skipped, exit 0 | 2279 passed / 5 skipped, exit 0 |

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
