# Better Auth 1.6 test gating (CI run 47702392188) and MySQL timeout

Base: 624ba54. Test-only change; no `src` change.

## Diagnosis (reproduced with `scripts/compat.sh 1.6.0`)

Better Auth 1.6 test databases run no transactions. `crm()` refuses the
default transactional outbox there (CrmConfigurationError), so suites that
built a transactional world failed in setup: 71 failures in six DX files,
plus 19 in the Auditor's probes (tests/audit, not changed here).

## Change

- `tests/helpers/transactions.ts`: `runsTransactions(kind)` (cached probe) and
  `outboxFor(kind)` (transactional where possible, else best-effort).
- webhook-erasure-warning, contact-deleted-reason, privacy-guide-recipes,
  scope-purge-guide: `outboxFor(kind)`. No test skipped on 1.6.
- contact-erasure-activity-records: the world is built best-effort where
  there are no transactions; the transactional tests skip on `!t.atomic`
  (as before, but the setup no longer throws first).
- contact-erasure: `injectOutboxUpdateFailure` marks calls made inside
  `adapter.transaction()` also when the adapter hands out itself, so the two
  H-1 tests still target the best-effort final pass. No assertion changed.

## Skipped on Better Auth 1.6 (need atomic semantics)

- contact-erasure.test.ts, transactional outbox: 22 tests (already skipped
  before this change).
- contact-erasure-activity-records.test.ts, transactional outbox: 15 tests
  (failed in setup before; now skipped). Their best-effort twins run.

## Guide recipes on 1.6

No recipe run verbatim by the tests (privacy.md: recipientsAfterErasure,
scrubUserIdFromTimeline, createOutreachSegment, isRestricted,
mayEmailMarketing; scope-purge.md: purgeScope) opens a transaction or sets an
outbox mode. All pass on 1.6 (best-effort).

## Results (local)

| Run                           | Result                                                |
| ----------------------------- | ----------------------------------------------------- |
| compat 1.6.0, sqlite + memory | 2,903 passed, 66 skipped, 19 failed (all tests/audit) |
| 1.7.28 sqlite (default)       | 2,967 passed, 21 skipped                              |
| 1.7.28 PostgreSQL 16          | 2,967 passed, 21 skipped                              |
| 1.7.28 MySQL 8.4              | 2,967 passed, 21 skipped                              |
| 1.7.28 MongoDB 7              | 2,967 passed, 21 skipped                              |

## Observation for the Orchestrator (no change made)

Best-effort outbox on an adapter without transactions: if erasing the stored
events fails inside the (non-atomic) transaction step after the contact row
is deleted, the call returns 500 CONTACT_ERASURE_FAILED, and neither
afterDelete hooks nor in-process `contact.deleted` handlers run; a later
`crmEraseContact` completes the erasure without them. Seen in the 1.6 run
before the injector fix. Whether legal §18.3 covers this is not decided here.

## MySQL timeout (job 146249249159)

- The veto path holds nothing: `prepare()` reads pages through the pool and
  runs before-hooks; the veto throws before discovery, redaction or any
  transaction. Same code in both outbox modes.
- The CI log shows no output from the timed-out test (other tests log during
  instance setup), and ~3.3 s with no output from any worker before it.
- Isolated, 30×, MySQL 8.4 (setup included): best-effort beforeDelete
  513–773 ms (p50 628); all four veto variants max 1,064 ms.
- Full MySQL suite, 3×: 0 failures; this test 1,490 / 974 / 984 ms.
  All MySQL tests: p50 979, p90 1,457, p99 3,360 ms.
- No timeout change (Orchestrator ruling).
