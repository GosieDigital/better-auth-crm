# AUD-015-D24: test timeout for the PostgreSQL and MySQL suites

Ruling: Orchestrator D-153 option (a), with Auditor R41 criteria (D-154).
Change: `vitest.config.ts` only. `testTimeout: 30_000`, the value already
used for MongoDB, now also applies when `CRM_TEST_ADAPTERS` names
PostgreSQL or MySQL. No change in `tests/**`, no skip, no retry, no
`hookTimeout` change. The SQLite and memory default (5 s) is unchanged.

## Cause

Each test builds its own Better Auth instance inside the test body. On
PostgreSQL and MySQL that is a new schema or database with every table
migrated, plus a sign-up. The test timeout covers that setup.

- Local MySQL 8.4, full suite twice, timing `createCrmWorld` and
  `signUp` inside each test (temporary probe, not committed):
  - setup is 60% of all MySQL test time;
  - one instance (n = 992): p50 887 ms, p90 1,381 ms, p99 1,683 ms,
    max 2,029 ms.
- "operations without hooks do not run them" (`hooks.test.ts`): 1,643 ms
  locally, 1,552 ms (94%) of it instance setup and sign-up.
- On CI (run 47777803000, MySQL job) the same test hit 5,007 ms.
  - CI-to-local ratio for the 448 MySQL tests with a unique title in both:
    p50 1.15, p90 1.95, max 5.30.
  - The timeouts come from occasional runner stalls, not a slow test.
  - Even at the worst observed ratio this test would take about 8.3 s on CI.

Moving setup to `beforeEach` would not help: Vitest's `hookTimeout` for
these databases is already 120 s (it covers the per-file `afterAll` drop),
so the time would merely move under a larger limit. It would also touch
`tests/**`, which this ruling excludes.

## Headroom (R41 (1): slowest database test under one third of the timeout)

Durations are from the CI logs of run 47777803000.

- MySQL: the slowest test under the default timeout is the one that timed
  out, at 5,007 ms. Its CI duration, estimated from the worst observed
  CI-to-local ratio, is about 8.3 s, under 10 s (one third of 30 s). Every
  test above 5 s on CI sets its own timeout (60 s or 120 s); the slowest,
  12,245 ms, has 60 s (about one fifth).
- PostgreSQL: the slowest test is 2,779 ms, and the slowest under the
  default timeout is 2,342 ms. Both are under one tenth of 30 s.
- The value stays finite, and under the 120 s cap.

### CI mysql: slowest 30 (868 timed tests in the log)

|               ms | own timeout | test                                                                                                                            |
| ---------------: | ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
|            12245 | 60 s        | fails closed above 1000 relationship rows                                                                                       |
|             9366 | 60 s        | 230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere                       |
|             8178 | 60 s        | 230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere                       |
|             7350 | 120 s       | reads and purges every link of a record with more links than one page (AUD-015-D10)                                             |
|             7349 | 60 s        | a veto on the 150th of 230 records fails the call and nothing is written, outbox included                                       |
|             6942 | 120 s       | paging: 501 tagged contacts are purged, and scopeRows returns all 502 of their links (AUD-015-D10, inverted after IMP-11-R1)    |
|             5290 | 60 s        | a veto on the 150th of 230 records fails the call and nothing is written, outbox included                                       |
| 5007 (timed out) | default     | operations without hooks do not run them                                                                                        |
|             4988 | 120 s       | the recipient lookup pages: more than 100 deliveries of one chunk of events are all found (AUD-015-D10)                         |
|             4956 | default     | subscription none: live delete and recovery report false                                                                        |
|             4483 | default     | (f) a failure during the recovery is a fixed 500 without PII, and a repeat completes                                            |
|             4446 | default     | names every CRM model                                                                                                           |
|             4348 | 120 s       | privacy.md §4 recipientsAfterErasure: more than 100 deliveries in a chunk are all found (AUD-015-D10, inverted after IMP-09-F2) |
|             4279 | default     | rejects invalid filters                                                                                                         |
|             4222 | default     | an update that changes nothing runs beforeUpdate but not afterUpdate                                                            |
|             4154 | default     | lifecycle (audit §R4.3 item 6): create, erase, retry 409, dispatch nothing, prune, erase again                                  |
|             3951 | default     | events about a live contact are still delivered (no false positives)                                                            |
|             3723 | default     | rejects invalid create input: boolean date                                                                                      |
|             3482 | default     | over HTTP, a hook error that is not an APIError is a 500 that does not leak its message                                         |
|             3469 | default     | purges every CRM model of the scope and leaves another scope untouched                                                          |
|             3431 | default     | pages through every note exactly once, including identical createdAt                                                            |
|             3406 | default     | note: create, update and delete run their hooks                                                                                 |
|             3377 | default     | control: without a failure the delete succeeds and runs the hook and the handler once                                           |
|             3288 | default     | keeps the contact (and clears its references) when a linked or owning user is deleted                                           |
|             3230 | default     | returning nothing keeps the input                                                                                               |
|             3213 | default     | a contact beforeDelete veto stops both crmDeleteContact and crmEraseContact                                                     |
|             3183 | default     | clears the owner when the owning user is deleted                                                                                |
|             3156 | default     | errors other than APIError propagate unchanged                                                                                  |
|             3045 | default     | operation hooks add no events of their own                                                                                      |
|             3037 | default     | 404 is the same for a contact of another scope and an id that never existed                                                     |

Slowest test under the default timeout: 5007 ms (operations without hooks do not run them).

### CI postgres: slowest 30 (348 timed tests in the log)

|   ms | own timeout | test                                                                                                                            |
| ---: | ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 2779 | 120 s       | paging: 501 tagged contacts are purged, and scopeRows returns all 502 of their links (AUD-015-D10, inverted after IMP-11-R1)    |
| 2491 | 120 s       | privacy.md §4 recipientsAfterErasure: more than 100 deliveries in a chunk are all found (AUD-015-D10, inverted after IMP-09-F2) |
| 2385 | 60 s        | 230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere                       |
| 2342 | default     | names every CRM model                                                                                                           |
| 2248 | 60 s        | fails closed above 1000 relationship rows                                                                                       |
| 2144 | 60 s        | 230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere                       |
| 1882 | 120 s       | reads and purges every link of a record with more links than one page (AUD-015-D10)                                             |
| 1836 | 120 s       | the recipient lookup pages: more than 100 deliveries of one chunk of events are all found (AUD-015-D10)                         |
| 1597 | 60 s        | 230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere                       |
| 1584 | 60 s        | 230 mixed records (130 sole-subject, 100 deal-linked) across batches: counts exact, no text left anywhere                       |
| 1558 | 60 s        | a veto on the 150th of 230 records fails the call and nothing is written, outbox included                                       |
| 1505 | 60 s        | a veto on the 150th of 230 records fails the call and nothing is written, outbox included                                       |
| 1460 | default     | M-3 (b): erasure while a fan-out holds its lease: the fan-out is undone and nothing is sent                                     |
| 1445 | default     | T-ERASE-OUTBOX: redacts every in-scope event, cancels pending deliveries, keeps the rest                                        |
| 1292 | 60 s        | a veto on the 150th of 230 records fails the call and nothing is written, outbox included                                       |
| 1248 | 60 s        | a veto on the 150th of 230 records fails the call and nothing is written, outbox included                                       |
| 1234 | default     | rejects invalid create input: numeric date                                                                                      |
| 1144 | default     | purges every CRM model of the scope and leaves another scope untouched                                                          |
|  943 | default     | more records than one batch are all handled                                                                                     |
|  918 | default     | leaves the stored subscription unchanged and does not reject the request                                                        |
|  912 | default     | gives in-process handlers and webhooks the same event id                                                                        |
|  890 | default     | cannot be overridden or widened by client filters                                                                               |
|  876 | default     | exports every section about the contact as JSON                                                                                 |
|  866 | default     | a restricted contact refuses changes except lifting the restriction, and stays readable                                         |
|  818 | default     | deal stage moves: beforeMoveStage / afterMoveStage with from, to and previous                                                   |
|  815 | default     | AQ-02: erasure after the final pre-send check: the outcome is discarded and never retried                                       |
|  811 | default     | failure injection: a database error during the erasure is a fixed 500 without PII, and a repeat completes                       |
|  810 | default     | erases nothing when the delete is not authorized                                                                                |
|  805 | default     | never reaches records of another scope                                                                                          |
|  783 | default     | is idempotent: repeating the erasure changes nothing and does not fail                                                          |

Slowest test under the default timeout: 2342 ms (names every CRM model).

### Local MySQL 8.4: slowest 30 (setup = createCrmWorld + signUp inside the test)

|   ms | setup ms | instances | setup share | test                                                                                                           |
| ---: | -------: | --------: | ----------: | -------------------------------------------------------------------------------------------------------------- |
| 8068 |        0 |         0 |          0% | tests/integration/list-authorization.test.ts › a policy list constraint > fails closed above 1000 relationship |
| 7020 |     1067 |         1 |         15% | tests/integration/scope-purge-guide.test.ts › reads and purges every link of a record with more links than one |
| 6703 |     1658 |         2 |         25% | tests/audit/imp11-scope-purge-probes.test.ts › paging: 501 tagged contacts are purged, and scopeRows returns a |
| 5187 |     1001 |         1 |         19% | tests/audit/imp05-activity-erasure-probes.test.ts › transactional outbox > 230 mixed records (130 sole-subject |
| 4261 |     1916 |         1 |         45% | tests/audit/imp11-scope-purge-probes.test.ts › privacy.md §4 recipientsAfterErasure: more than 100 deliveries  |
| 3925 |     1470 |         1 |         37% | tests/integration/privacy-guide-recipes.test.ts › the recipient lookup pages: more than 100 deliveries of one  |
| 3530 |     1170 |         1 |         33% | tests/audit/imp05-activity-erasure-probes.test.ts › transactional outbox > a veto on the 150th of 230 records  |
| 3387 |     2161 |         2 |         64% | tests/integration/scope-purge-guide.test.ts › names every CRM model                                            |
| 3364 |      706 |         1 |         21% | tests/audit/imp05-activity-erasure-probes.test.ts › best-effort outbox > 230 mixed records (130 sole-subject,  |
| 3353 |     3171 |         2 |         95% | tests/integration/hooks.test.ts › operation hooks > operation hooks add no events of their own                 |
| 3155 |     1038 |         1 |         33% | tests/audit/imp05-activity-erasure-probes.test.ts › best-effort outbox > a veto on the 150th of 230 records fa |
| 3049 |      431 |         1 |         14% | tests/integration/webhooks.test.ts › maintenance and monitoring > a large backlog behind more than one page of |
| 2899 |     1744 |         1 |         60% | tests/integration/scope-purge-guide.test.ts › reads the scope's rows before the purge, for returning them      |
| 2877 |     1685 |         1 |         59% | tests/integration/scope-purge-guide.test.ts › purges every CRM model of the scope and leaves another scope unt |
| 2567 |     2187 |         2 |         85% | tests/integration/privacy-guide-recipes.test.ts › the recipient lookup finds the webhook that received an eras |
| 2542 |     2523 |         2 |         99% | tests/integration/webhook-erasure-warning.test.ts › crmUpdateWebhook > does not warn when the update fails (un |
| 2540 |     1647 |         2 |         65% | tests/integration/contact-erasure.test.ts › transactional outbox > T-ERASE-OUTBOX: redacts every in-scope even |
| 2463 |     1592 |         1 |         65% | tests/integration/contact-export.test.ts › more rows than one page are read in order                           |
| 2377 |     1291 |         1 |         54% | tests/integration/contact-erasure-activity-records.test.ts › best-effort outbox > more records than one batch  |
| 2298 |     1787 |         1 |         78% | tests/integration/contact-export.test.ts › exports every section about the contact as JSON                     |
| 2229 |     2190 |         2 |         98% | tests/integration/webhook-erasure-warning.test.ts › crmCreateWebhook > does not warn when the create fails (in |
| 2209 |     1305 |         1 |         59% | tests/integration/contact-erasure-activity-records.test.ts › transactional outbox > more records than one batc |
| 2118 |     2097 |         2 |         99% | tests/integration/webhook-erasure-warning.test.ts › re-enabling (IMP-16, maintainer Q-04, legal §31.5) > does  |
| 2072 |     2053 |         1 |         99% | tests/integration/contact-export.test.ts › maxRecords 1 with 0 notes: truncated false, flagged, never an error |
| 2051 |     1775 |         1 |         87% | tests/audit/imp11-scope-purge-probes.test.ts › a link written during the purge, after the link phase (OBSERVED |
| 1967 |     1946 |         2 |         99% | tests/integration/hooks.test.ts › webhooks and the outbox > a vetoed write records no outbox row; a replaced i |
| 1950 |     1623 |         1 |         83% | tests/audit/imp11-scope-purge-probes.test.ts › a failure part-way leaves the scope purgeable: the rerun comple |
| 1942 |     1348 |         1 |         69% | tests/integration/contact-erasure.test.ts › best-effort outbox > T-ERASE-OUTBOX: redacts every in-scope event, |
| 1929 |        0 |         0 |          0% | tests/integration/list-authorization.test.ts › a policy that allows list but restricts read (audit reproductio |
| 1927 |        0 |         0 |          0% | tests/integration/list-authorization.test.ts › a policy that allows list but restricts read (audit reproductio |

Tests in `list-authorization.test.ts` build their instance without
`createCrmWorld`, so the probe shows 0 setup for them.

## Mutation check (R41 (2))

A temporary test that never resolves, `it("never resolves", () => new
Promise<void>(() => {}))`, was not committed:

- with `CRM_TEST_ADAPTERS=mysql`: `× never resolves 30027ms`, then
  `TestTimeoutError: Test timed out in 30000ms`, exit 1;
- without `CRM_TEST_ADAPTERS` (SQLite and memory), as a control:
  `TestTimeoutError: Test timed out in 5000ms`.

## Verification (local, with the change)

| Run                      | Result                             |
| ------------------------ | ---------------------------------- |
| Lint, typecheck          | exit 0                             |
| MySQL 8.4 full suite     | 2,979 passed, 23 skipped, 0 failed |
| PostgreSQL 16 full suite | 2,979 passed, 23 skipped, 0 failed |
