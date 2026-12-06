# IMP-07 — Dead-letter retention: `failedOlderThanSeconds` (R-07)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (SQLite, memory,
PostgreSQL 16.15 local; MySQL and MongoDB → IMP-14) · submitted for audit

Requirement ids: LEG-004, R-07, F-4 (legal §17) · TGAP-11 · AUD-015-P03 ·
RR-09 · D-19 (defaults unchanged). Implementation id: TECH-130.

## Change

`crmPruneWebhookEvents` / `pruneCrmWebhookEvents` accept an optional
`failedOlderThanSeconds` (integer, 0–315 360 000, like `olderThanSeconds`).

| Rows                                                             | Unset (default, unchanged)                     | Set                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| `succeeded` deliveries, `processed` events                       | `olderThanSeconds`                             | `olderThanSeconds` (unchanged)                          |
| `failed` / `canceled` deliveries, `failed` events (dead letters) | kept; with `includeFailed`, `olderThanSeconds` | `failedOlderThanSeconds`, whatever `includeFailed` says |
| `pending` rows                                                   | never                                          | never                                                   |
| event referenced by any remaining delivery                       | kept                                           | kept (F-4)                                              |

Implementation (`src/modules/webhooks/maintenance.ts`):

- **Deliveries.** Two queries share `limit`: finished deliveries first,
  then dead letters. Each delete repeats its own status and age conditions.
- **Outbox.** One keyset scan, so `cursor` keeps its meaning. It reads the
  candidates of both statuses up to the later of the two cutoffs, then holds
  each row to its own status's age (`isDue`). The reference check is
  unchanged (`unreferencedEvents`). Deletes are split by status, each with
  its own `where`.
- With the option unset, every statement is exactly v0.1.4's (since
  IMP-07-F1, below; the first version split the delivery query, AUD-015-A05).
  No schema change, no migration.
- No IMP-02/03 erasure code was touched. `contact-erasure.test.ts` uses the
  prune only in its lifecycle test, which passes unchanged.

**Semantics to note (for Legal/Orchestrator).** The event behind a
`failed` delivery has the status `processed`: its fan-out succeeded. It
goes once that delivery is gone **and** it is older than
`olderThanSeconds`.

- With `failedOlderThanSeconds ≥ olderThanSeconds` (the documented
  suggestion: 90 d vs 30 d), the dead letter and its payload go together at
  the dead-letter age. This meets the acceptance criterion "failed rows
  older than the given age removed incl. outbox rows they reference".
- With a shorter dead-letter age, the payload stays until
  `olderThanSeconds`. This is tested and documented in `docs/api/webhooks.md`.

## Tests

`tests/integration/webhooks.test.ts`, describe "failedOlderThanSeconds: dead
letters get their own maximum age (IMP-07, R-07)": 8 tests per adapter kind.
Prune has no outbox-mode dependence, and the suite uses the transactional
mode where the adapter supports it, else best-effort.

| Test                     | What it proves                                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| unset: today's behaviour | day 400 without the option: the failed delivery and its event stay                                                                                    |
| own age                  | day 31: finished rows go, the dead letter stays; day 91: the dead letter and its event go (acceptance criterion)                                      |
| precedence / shorter age | `includeFailed` + 90 d: kept at day 31. A 1 d dead-letter age with 30 d `olderThanSeconds`: the delivery goes at day 2, the event at day 31           |
| canceled + failed events | `canceled` deliveries and `failed` outbox events (no delivery) follow the dead-letter age                                                             |
| F-4                      | an event with one failed and one `pending` delivery: the failed one goes, the pending one and the event stay; a pending event stays (age 0, day 3650) |
| isolation                | `scopeId: "a"` with age 0: scope b's old succeeded and failed rows are untouched                                                                      |
| paging                   | `limit: 2` + `cursor` over 3 scopes: every row goes, and the loop ends                                                                                |
| endpoint validation      | `-1`, `1.5`, `"90"`, above the maximum → `400` (Better Auth validation), nothing deleted; `0` works                                                   |

Mutation check: ignoring the option (`failedCutoff` from `includeFailed`
only) fails 14 of the 16 runs.

## Errors and personal data

The new input is a number validated by Zod. It adds no error code, and the
prune returns counts only.

## Docs and changeset

- `docs/api/webhooks.md`: signature table and the `crmPruneWebhookEvents`
  paragraph.
- `docs/guides/webhooks.md`: the "Clean up" section, including that dead
  letters are kept indefinitely without either option (R-07).
- `docs/architecture/webhooks.md`: the "Retention" section.
- `.changeset/prune-failed-older-than.md`: `patch`. The type follows D-18,
  which is not maintainer-confirmed (D-23), so it is easy to change.
- The recommended values (30 d / 90 d, D-19) go into the R-07 retention
  docs (IMP-08); they are not here.

## Commands run

| Command                                                                             | Result                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------- |
| `pnpm exec vitest run tests/integration/webhooks.test.ts -t failedOlderThanSeconds` | 16 passed (sqlite + memory)                   |
| same with `CRM_TEST_ADAPTERS=postgres`                                              | 16 passed                                     |
| `pnpm lint`                                                                         | no findings                                   |
| `pnpm typecheck`                                                                    | pass                                          |
| `pnpm test`                                                                         | 81 files (1 skipped); 2295 passed, 13 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15)                           | 81 files (1 skipped); 2295 passed, 13 skipped |
| `pnpm test:types`                                                                   | 14 files, 95 passed                           |

The first PostgreSQL run failed 44 tests with "too many clients". The local
server had restarted with the default `max_connections=100`. After a restart
with `max_connections=300`, which is the setting the earlier runs used, all
passed.

## Follow-up IMP-07-F1 — v0.1.4 statements restored (AUD-015-A05)

Date: 2026-12-06 · Status: **TESTED** · submitted for re-audit. Implementation
id: TECH-130 (unchanged).

**Finding (Auditor §R7, D-34).** With `includeFailed` and no
`failedOlderThanSeconds`, IMP-07 queried `succeeded` deliveries before the
dead letters. v0.1.4 ran one query over all three statuses ordered by
`updatedAt`, so under `limit` an older dead letter went first. "Default
unchanged" (D-19) was therefore not literally true.

**Fix (`src/modules/webhooks/maintenance.ts`).** `ownDeadLetterAge =
failedOlderThanSeconds !== undefined`. When it is false:

- Deliveries: one query, `status in (includeFailed ? succeeded, failed,
  canceled : succeeded)`, `updatedAt <= cutoff`, scope, ordered by
  `updatedAt` asc, `limit`. Deleted with the same `where`. (v0.1.4 verbatim.)
- Outbox: the v0.1.4 condition (`processed`, plus `failed` with
  `includeFailed`) for the keyset scan **and** a single delete with that
  condition, without the per-status split or `isDue`.
- `hasMore` is unchanged (it equals v0.1.4's with one delivery query).

With the option set, nothing changes compared with the approved IMP-07.

**Evidence that the unset path is v0.1.4's.** The v0.1.4 `maintenance.ts`
(`git show v0.1.4:src/modules/webhooks/maintenance.ts`) and the fixed one
ran against the same data: 3 webhooks, 6 dispatch rounds of mixed
`succeeded`/`failed` deliveries over 6 days. They ran through a recording
adapter whose deletes are no-ops, so both see identical rows, with a fixed
clock. Seven inputs were compared (`{}`, `includeFailed`, `limit` 1/2/3/5,
`olderThanSeconds` 0 and 1 d, `scopeId`). Result: the **adapter call logs
(every `findMany`/`count`/`deleteMany` with its full arguments) and the
results are identical, 57 calls**, on SQLite, memory and PostgreSQL 16.15.
Control: the same comparison against the pre-fix code fails. The script is
attached as `IMP-07-F1-equivalence.test.ts.txt`. To rerun it, copy the
v0.1.4 file to `src/modules/webhooks/maintenance-v014.tmp.ts` and the script
to `tests/integration/`. It is not committed as a test because it needs the
v0.1.4 source.

**Auditor probe.** Probe 1 of `tests/audit/imp07-prune-probes.test.ts` is
inverted, with its assertions kept strict. After the first `limit: 1` prune,
the remaining delivery is now `succeeded`, meaning the older `failed` one
went first. The two later calls still empty both tables. Probe 2 is
unchanged and passes.

| Command                                                                                          | Result                                        |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `pnpm exec vitest run tests/audit/imp07-prune-probes.test.ts tests/integration/webhooks.test.ts` | 95 passed                                     |
| equivalence script (sqlite + memory; postgres)                                                   | 57 identical calls each; control fails        |
| `pnpm lint` / `pnpm typecheck`                                                                   | clean / pass                                  |
| `pnpm test`                                                                                      | 86 files (2 skipped); 2387 passed, 21 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test`                                                           | 86 files (2 skipped); 2387 passed, 21 skipped |
