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
- With the option unset, both groups use exactly the old conditions, so the
  default behaviour is unchanged (D-19). No schema change, no migration.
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
