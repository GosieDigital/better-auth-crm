# IMP-04 — Erasure signal and coverage (R-14, R-01)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **PARTIAL** — latency
measurement TESTED; `reason` signal BLOCKED

Requirement ids: R-14, R-01 · TGAP-06, 27, 28, 30 · A02, Q01 · RR-13, RR-20.
Implementation ids: TECH-120 (latency measurement).

## Split (agreed with the Orchestrator, 2026-12-06)

| Part                                                       | State                                                                                                 |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `reason: "erasure"` on `contact.deleted` (D-20, R-14, F-1) | **BLOCKED**: it changes IMP-02 code under review, and D-20 needs maintainer confirmation (D-23, Q-03) |
| Classification test over all event types (A02)             | delivered with IMP-02: `tests/unit/erasure-classification.test.ts` (50 tests)                         |
| Erasure latency with a large outbox (TGAP-28)              | this file: test-only, opt-in, no `src/` change                                                        |
| `test:types` / `check:package` (70 §2.2)                   | after the `reason` part (it is the only part that changes a public type)                              |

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
