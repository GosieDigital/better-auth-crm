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

| Run | Commit | Packages included | PostgreSQL | MySQL | MongoDB |
| --- | ------ | ----------------- | ---------- | ----- | ------- |
| —   | —      | —                 | —          | —     | —       |

### Run 1 — discarded (environment fault)

All three logs show 544 identical failures (connection timeouts), empty
database version strings and empty "really used" counters. Cause: the Docker
daemon in the Orchestrator container had stopped (last daemon log 01:54 UTC;
the session's worker was restarted afterwards), so no database was reachable.
This run says **nothing** about the code. The script now aborts with
`INVALID RUN` when the daemon or the database is unreachable instead of
running the suite. Re-run as run 1b.
