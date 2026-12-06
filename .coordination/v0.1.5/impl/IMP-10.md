# IMP-10 — Published data inventory (R-04)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED**, doc text to
Legal for review · submitted for audit

Requirement ids: LEG-001, R-04 · TGAP-13 · RR-14. Implementation id:
TECH-140.

## Deliverables

- `docs/legal/data-inventory.md`: published from `20-data-inventory.md`
  for deployers. It omits the internal `file:line` references and states
  the 0.1.5 behaviour:
  - outbox erasure with the marker;
  - `crmEraseContact`;
  - `failedOlderThanSeconds`;
  - the activity-record caveat;
  - the legacy-rows note.

  Structure:
  - a category legend (DI, CD, FT, PR, —);
  - a "Common fields" table (`id`, `scopeId`, `version`, `createdAt`,
    `updatedAt`);
  - one `### \`model\`` section per table (all 18 models), listing every
    field with its category, the effect of a contact delete and the effect
    of a Better Auth user delete;
  - event payloads per event family, including which are erased with the
    contact;
  - retention;
  - data outside the database (logs, errors, URLs and cursors, hooks and
    handlers, receivers, client).

  It carries a "not legal advice, no statement about meeting any law"
  sentence. T-CLAIMS passes (the file is also under the `docs/legal/`
  allowlist).
- `docs/README.md`: the Legal row links it.
- `tests/unit/data-inventory.test.ts`: builds the plugin schema with every
  module, lifecycle model and webhooks enabled (18 models). It parses the
  inventory (per-model sections, first-column backticked fields, the common
  table) and asserts:
  - no schema field is missing;
  - no listed field or model is stale;
  - no duplicates.

  Four fixture tests show the check is not blind: an added field, a stale
  field, a missing or extra section, and a field named in prose or in
  another model's table.

No changeset: `docs/` is not in the published package (`files`: `dist`,
`README.md`, `LICENSE`, `CHANGELOG.md`), and no code changed (D-24).

## Facts checked against code (not only copied from `20`)

The model and field lists come from the schema (the test). The contact
delete column was re-read in `deleteContact` / `applyCrmDeleteActions` and
`webhooks/erasure.ts`. The event table follows `core/erasure.ts`
`CRM_EVENT_ERASURE_SCOPE` (legal §16.6). The retention text follows
`maintenance.ts` after IMP-07. Webhook secrets are encrypted
(`webhooks/schema.ts`). Tracked properties are limited to 16 KiB
(`activities/validation.ts`).

## For Legal review

The text is reader-facing and has no recommended retention values: those
stay with IMP-08 (D-19 unconfirmed). Items Legal may want to check:

- the "personal data together with that row" sentence for timestamps;
- the categories of company fields for sole traders;
- the "separate recipients" sentence for webhook receivers.

## Commands run

| Command                                                   | Result                                                  |
| --------------------------------------------------------- | ------------------------------------------------------- |
| `pnpm exec vitest run tests/unit/data-inventory.test.ts`  | 7 passed                                                |
| mutation: remove the `jobTitle` row from `crmContact`     | fails with `missing: ["crmContact.jobTitle"]`; restored |
| `pnpm lint`                                               | no findings                                             |
| `pnpm typecheck`                                          | pass                                                    |
| `pnpm test`                                               | 82 files (1 skipped); 2302 passed, 13 skipped           |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15) | 82 files (1 skipped); 2302 passed, 13 skipped           |
