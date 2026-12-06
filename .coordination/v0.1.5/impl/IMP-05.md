# IMP-05 — `crmEraseContact` activity records (`activityRecords: "erase" | "keep"`)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (SQLite, memory,
PostgreSQL 16.15 local; MySQL and MongoDB → IMP-14) · submitted for
**audit** (new code)

Requirement ids: R-06, LEG-003 · TGAP-09 · P02, RR-07 · legal §15 Q-L-01,
AQ-04, F-3, §18.5 H-2, §23 (Q1–Q5) · D-38. Implementation id: TECH-150.

## Design (as settled in D-38 / legal §23)

`auth.api.crmEraseContact({ body: { contactId, scopeId?, activityRecords? } })`
(server-only, unchanged otherwise).

| Mode                | Record linked only to the contact | Record also linked to a company or deal                                                |
| ------------------- | --------------------------------- | -------------------------------------------------------------------------------------- |
| `"erase"` (default) | deleted (with tag assignments)    | links kept; `title` → `"[erased]"`, `description` → `null`, `contactId` → `null`       |
| `"keep"`            | kept with text, detached          | kept with text, detached (as `crmDeleteContact`); retention exception, never "erasure" |

Result gains `activityRecords` (the mode that ran; AQ-04 "the result shows
which mode ran"), `activityRecordsDeleted`, `activityRecordsRedacted`.

| Legal §23 | Decision                        | Where                                                                                                                                                        |
| --------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1        | default `"erase"`               | `CRM_ERASE_ACTIVITY_RECORDS_DEFAULT` (`src/modules/activities/erasure.ts`); provisional marker removed after §23                                             |
| Q2        | recovery no-op, 0/0             | recovery branch returns 0/0 (test "recovery after crmDeleteContact"); docs: 0 = "could not be found", how to find records (date/owner/company/deal/text)     |
| Q3        | `"[erased]"` fixed constant     | `CRM_ERASED_ACTIVITY_TITLE`, never derived from input; documented in `docs/architecture/contacts.md` and the inventory                                       |
| Q4        | pre-checked hooks; late records | veto → nothing written (outbox included); later records erased without before-hook; docs state the retention-hold limit and point to `"keep"`                |
| Q5        | events                          | `activity.updated` = post-redaction record + field names; `activity.deleted` = ids; earlier `activity.created` copies of a redacted record are erased (test) |

## Code

- New `src/modules/activities/erasure.ts`: `crmContactActivityRecordErasure`
  with three phases called from the contact delete:
  1. `prepare()` (before any write, outbox redaction included): only when an
     `activity` `beforeDelete`/`beforeUpdate` hook exists, pages the linked
     records (`findCrmPage`, `createdAt` asc) and runs the matching
     before-hook; stores each hook's version guard. The hook's returned
     input is ignored: the change is fixed.
  2. `inTransaction(trx, events)`: in the delete's transaction, after the
     contact guard and **before** `applyCrmDeleteActions` (which would
     detach the records), drains the records still linked to the contact in
     batches of 100: delete (`assertCrmRecordUnchanged` →
     `applyCrmDeleteActions` → `delete` → `activity.deleted`) or redact
     (`updateCrmRecordIf` → `activity.updated`). A changed record fails
     with `409 RECORD_CONFLICT`. A `seen` set stops a non-advancing loop.
  3. `afterCommit()`: `afterDelete` / `afterUpdate` hooks.
- `src/modules/contacts/service.ts`: `deleteContactErasing` takes an
  optional third parameter; three `await activities?.…()` lines. Only
  `eraseContact` passes it.
- `src/modules/contacts/validation.ts`: `activityRecords:
  z.enum(["erase","keep"]).optional()`.
- No schema change, no new HTTP route, no new error code.

## `crmDeleteContact` unchanged (Orchestrator requirement)

Call sites of `deleteContactErasing`:

```
src/modules/contacts/service.ts:840:  await deleteContactErasing(access, data);          // crmDeleteContact — no third argument
src/modules/contacts/service.ts:1026: await deleteContactErasing(access, { contactId }, activities);  // eraseContact only
```

With `activities` undefined each added line is `await undefined`. Shown,
not only argued: `IMP-05-delete-path.test.ts.txt` records every adapter
call (model, operation, where, data) of `crmDeleteContact` with the
pre-IMP-05 code (copied to a temporary file) and with the new code, on
SQLite, memory and PostgreSQL, best-effort (21 calls) and transactional
(14 calls): identical. Its control (`crmEraseContact` with `"erase"`)
differs, as it must. The temporary copy was deleted after the run.

## Tests

`tests/integration/contact-erasure-activity-records.test.ts` (per adapter,
both outbox modes where the adapter has transactions):

| Group      | Cases                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| erase      | default deletes sole-subject, redacts company/deal records; no old text in rows or outbox; earlier `activity.created` copies erased (Q5); explicit = default                       |
| isolation  | another contact's records and another scope's same-id rows keep their text                                                                                                         |
| cascade    | a deleted record's tag assignments go with it                                                                                                                                      |
| keep (F-3) | records stay with text, detached; outbox copies still erased; result `activityRecords: "keep"`, 0/0                                                                                |
| events     | `activity.deleted` ids only; `activity.updated` new values + field names; in-process handlers never see old text                                                                   |
| repeat     | idempotent; recovery after `crmDeleteContact` returns 0/0 and leaves the detached record (documented gap, Q2); 130 records (> 1 batch)                                             |
| hooks      | `beforeDelete` / `beforeUpdate` veto → nothing written, outbox unchanged; each hook once, after-hooks after commit, returned input ignored; late record erased; 409 on both guards |
| negative   | module off: option accepted, nothing else changes; invalid `activityRecords` → 400, nothing deleted; no HTTP route                                                                 |

`tests/integration/contact-erasure.test.ts`: six exact result expectations
gained the three new fields (default mode `"erase"`).

Mutation checks (each reverted):

| Mutation                                   | Result       |
| ------------------------------------------ | ------------ |
| no in-transaction step                     | 36 runs fail |
| `description` kept on redaction            | 12 fail      |
| no hook pre-check                          | 20 fail      |
| old text in `activity.updated`             | 8 fail       |
| shared records deleted instead of redacted | 24 fail      |
| default `"keep"`                           | 40 fail      |
| no version guard on redaction              | 4 fail       |

## For the audit

- `afterUpdate` receives `previous` and `afterDelete` the deleted record,
  with the old text, **in process only** (never stored or sent). This is how
  every other update/delete in the plugin calls them; not changed.
- In `"best-effort"` mode the records are changed in the delete's
  transaction, before the contact row; if a later outbox step fails, the
  call answers `500 CONTACT_ERASURE_FAILED` and a repeat (recovery branch)
  can no longer find records already detached. They are erased or redacted
  by then, since that happens in the same transaction as the detach.
- Records created after `prepare()` skip the before-hook (Q4, documented).
- `activityRecords` with the activities module disabled: accepted, no effect,
  echoed in the result.

## Docs and changeset

- `docs/architecture/contacts.md` "Completing an erasure": mode table,
  placeholder, result fields, 0/0 meaning, transaction and events, hooks and
  the retention-hold limit, the already-deleted gap and how to find records.
- `docs/legal/data-inventory.md` `crmActivityRecord`: per-call cells and the
  `crmEraseContact` paragraph (inventory test passes, 19).
- `.changeset/contact-delete-erases-webhook-events.md`: H-2 sentence replaced
  by the per-mode behaviour (wording to Legal under IMP-13); no new changeset
  (same unreleased call).
- IMP-08 item 14 (deployer docs) is not done here.

## Commands run

| Command                                                                              | Result                                        |
| ------------------------------------------------------------------------------------ | --------------------------------------------- |
| `pnpm exec vitest run tests/integration/contact-erasure{,-activity-records}.test.ts` | 162 passed (sqlite + memory)                  |
| `pnpm test`                                                                          | 85 files (2 skipped); 2466 passed, 21 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15, local)                     | 85 files (2 skipped); 2466 passed, 21 skipped |
| `pnpm test:types`                                                                    | 14 files, 95 passed                           |
| `pnpm lint` / `pnpm typecheck`                                                       | clean / pass                                  |

## IMP-05-R1 (Legal §23.1) — docs only

- **MUST (A04-M1):** the changeset's "receivers act on `contact.deleted`"
  is replaced by "a receiver learns of the deletion only if its webhook
  subscribes to `contact.deleted` (or `"*"`)". `grep` over `docs/`,
  `.changeset/` and `README.md` finds no other unqualified form (the hits in
  `docs/legal/privacy-requirements-v0.1.5.md` are Legal's own quotes).
- **S1:** checked in `deleteContactErasing`: the record step runs inside
  `events.transaction` (wrapping `adapter.transaction`) before
  `applyCrmDeleteActions` and the contact delete, in both outbox modes. The
  `"transactional"` mode refuses adapters without real transactions; in
  `"best-effort"` mode such an adapter runs the steps in order without
  rollback. `contacts.md` and the changeset now say the same, including what
  a failure leaves behind (some records erased, contact still present, call
  fails) and that a repeat completes it (records still linked are found
  again; redacted ones are already detached, deleted ones gone).
- **S2:** both texts add that an after-hook storing or forwarding the
  previous text keeps the erased data alive and must not persist it.
- No `src/` or test change.

## IMP-05-F1 (D-43; AUD-015-A08, AUD-015-P02) — docs and test rename only

- **A08:** `docs/architecture/contacts.md` (`crmEraseContact` failure
  paragraph) and the `eraseContact` JSDoc in `src/modules/contacts/service.ts`
  now state that in the `"best-effort"` outbox mode a call failing after the
  hook pre-check (e.g. `409 RECORD_CONFLICT` on the contact or an activity
  record) can leave the contact in place with its stored events already
  erased and their pending deliveries canceled, that data is erased early,
  never late, and that a repeat completes the erasure. Both cite probe 3,
  "a 409 RECORD_CONFLICT leaves the contact; a repeated call completes the
  erasure", in `tests/audit/imp05-activity-erasure-probes.test.ts`. The
  failure list also names `409 RECORD_CONFLICT` and a hook veto next to
  `500 CONTACT_ERASURE_FAILED` (the old text named only the 500). Checked in
  code: `redactDiscovered()` runs before `events.transaction` only when
  `bestEffort`; in `"transactional"` mode the redaction is inside the
  transaction and rolls back.
- **Changeset:** one clause added to
  `.changeset/contact-delete-erases-webhook-events.md` (for Legal's
  review).
- **P02:** `tests/audit/privacy-erasure-evidence.test.ts` describe renamed
  from "AUD-015-P02: activity records about an erased contact survive,
  unlinked" to **"crmDeleteContact documented behaviour (AUD-015-P02):
  activity records are detached and keep their text"**; the test name
  "keeps title/description and clears contactId, so the record can no
  longer be found by subject" and every assertion are unchanged (diff: the
  describe line and a three-line comment).
- No code change. Commands: `pnpm lint` clean;
  `tests/audit/privacy-erasure-evidence.test.ts` 2 passed before and after
  the rename; `tests/audit/imp05-activity-erasure-probes.test.ts` and
  `tests/unit` + `tests/audit` together: 41 files, 1209 passed, 0 skipped, identical before (stash) and after the change. `pnpm typecheck` exit 0.
