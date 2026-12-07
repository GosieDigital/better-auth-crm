# IMP-02 — Outbox erasure in `crmDeleteContact` (R-01)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED (rework IMP-02-R1)** (SQLite, memory, PostgreSQL 16.15 local;
MySQL 8.4 and MongoDB 7 not available in this container → IMP-14 /
Auditor R4.4) · submitted for audit

Requirement ids: LEG-003, R-01 (legal §16.2 points 1–6), R-02 (behaviour),
VETO-LEG-001 · legal §16.6 (classification), AQ-01/M-2 (marker), AQ-02,
M-3 (a)/(b), F-1 (design compatible) · TGAP-01, 02, 04, 05 · AUD-015-P01
(+ extended), P08, D03, A01, A02 · RR-01, RR-02, RR-03. Implementation ids:
TECH-110 (matcher + classification), TECH-111 (erasure routine), TECH-112
(dispatcher guards), TECH-113 (retry 409).

Audit unit (D-26): **IMP-02+03**, one submission: this file covers the
erasure routine (IMP-02), the dispatch guards (IMP-03), the event
classification test (A02) and the recovery path (D-27). IMP-04 keeps the
R-14 signal (F-1 `reason`), the latency measurement and
`test:types`/`check:package`.

## Approach (as designed in `30` §3.2–§3.5)

1. **Classification and matcher** (`src/core/erasure.ts`).
   `CRM_EVENT_ERASURE_SCOPE` classifies all 34 event types exactly as legal
   §16.6 (`satisfies Record<CrmEventName, …>`: a new event without a
   classification fails the build). `crmEventSubjectContactId` reads one
   known path per type (`contact.id`, `note.contactId`,
   `activity.contactId`), never a text search. Marker:
   `{ "erased": true, "subject": { "type": "contact", "id": "…" } }`.
2. **Erasure routine** (`src/modules/webhooks/erasure.ts`,
   `crmContactEventErasure`), called by `deleteContact` when webhooks are
   enabled:
   - `discover()` outside the transaction: `T0`, keyset scan of the scope's
     outbox (pages of 100, `findCrmPage`), structural match. Rows already
     holding the contact's marker also match, so a repeat completes their
     cancellation.
   - inside the delete transaction, **after** `applyCrmDeleteActions`, the
     contact delete and `contact.deleted` (A01 (b)): re-scan of rows with
     `createdAt ≥ T0 − leaseMs`, then redact discovered ∪ re-scanned rows
     by `id IN (chunks of 100)`.
   - redaction per chunk: payload ← marker (any status); `pending` outbox
     rows → `processed`, fresh `lockToken`, `lastError "subject erased"`;
     `pending` deliveries → `canceled`, fresh `lockToken`,
     `nextAttemptAt null`, `lastError "subject erased"`. Every statement is
     limited to the subject's `scopeId`. Delivery rows stay (Art. 19 record).
   - best-effort mode additionally redacts the discovered rows **before**
     the delete and runs a **final pass** after the commit; errors
     propagate (never success after a partial erasure).
3. **Dispatcher** (`dispatcher.ts`):
   - fan-out guard: after the claim, an in-scope event whose contact no
     longer exists in the row's scope (or a pending marker row) is redacted
     instead of fanned out (one indexed `findOne`);
   - attempt: a marker payload finishes `canceled` without a request;
   - **final pre-send check** after request building and secret
     decryption: subject exists (else finish `canceled` and redact the row),
     then the delivery still holds this run's `lockToken` and `pending`
     (else return without recording). The request starts right after; no
     other awaited step in between.
4. **Retry**: `crmRetryWebhookDelivery` of a marker event →
   `409 WEBHOOK_EVENT_ERASED` (new, additive code; fixed message).
5. **F-1 readiness (IMP-04):** `contact.deleted` is recorded inside the
   delete transaction, before the in-transaction erasure, and before the
   best-effort final pass, i.e. before success is reported. A `reason`
   field can be added to that one `events.record` call.

## Files changed

| File                                                    | Change                                                    |
| ------------------------------------------------------- | --------------------------------------------------------- |
| `src/core/erasure.ts`                                   | new: classification, matcher, marker                      |
| `src/modules/webhooks/erasure.ts`                       | new: discovery, redaction, phased routine                 |
| `src/modules/contacts/service.ts`                       | `deleteContact` runs the erasure (both modes)             |
| `src/modules/webhooks/dispatcher.ts`                    | fan-out guard, marker check, final pre-send check         |
| `src/modules/webhooks/service.ts`                       | retry refuses erased events (409)                         |
| `src/core/errors.ts`                                    | `WEBHOOK_EVENT_ERASED`                                    |
| `docs/api/webhooks.md`, `docs/architecture/webhooks.md` | error code; erasure precedes at-least-once (R-01 point 6) |
| `.changeset/contact-delete-erases-webhook-events.md`    | patch changeset (wording for Legal review, M-5)           |
| `tests/unit/erasure-classification.test.ts`             | new (50 tests)                                            |
| `tests/integration/contact-erasure.test.ts`             | new (9 tests × kinds × 2 modes)                           |
| `tests/audit/privacy-erasure-evidence.test.ts`          | round-0 P01 **inverted**                                  |
| `tests/audit/privacy-round1-evidence.test.ts`           | round-1 P01-extended (both) and P08 **inverted**          |

No schema change, no migration, no new endpoint. `crmDeleteContact`'s
request/response contract is unchanged; its effect on stored outbox rows is
the documented behaviour change (D-18).

## Tests

- **Classification (AUD-015-A02):** 34 types = `CRM_EVENT_SOURCES`; in/out
  sets equal legal §16.6; per type, the matcher's decision on a sample
  payload that names the contact; other subjects, unknown types, malformed
  payloads, free-text mentions → out; marker never confused with a payload.
- **Integration, every kind × both outbox modes** (nothing skipped; SQLite,
  memory and PostgreSQL all run real transactions):
  1. T-ERASE-OUTBOX: seed of all 9 in-scope types plus tag/deal/lifecycle
     events; states before the delete: outbox pending (queued), held
     (P-15, `releaseCrmOutboxHold` afterwards has no effect), processed;
     deliveries succeeded, retrying, leased, failed. After: every in-scope
     payload is the marker; no payload of the scope holds the PII; out-of-
     scope, other-contact and other-scope (same id and e-mail) rows are
     byte-identical; `contact.deleted` recorded with ids and scope only;
     pending deliveries canceled with new tokens, others unchanged; three
     later dispatch runs send nothing with PII and do send
     `contact.deleted`; retry of erased succeeded/canceled deliveries →
     409, retry of an out-of-scope delivery works.
  2. Idempotency: running the whole routine again changes nothing; a
     second `crmDeleteContact` answers `404 CONTACT_NOT_FOUND`.
  3. Authorization: a denied delete (404 by deny-as-not-found) erases
     nothing.
  4. Erasure between attempt claim and payload read: nothing sent.
  5. **AQ-02**: erasure right after the final pre-send check: the one
     request is on the wire, its outcome is not recorded, never retried.
  6. **M-3 (b)**: erasure while the fan-out holds its lease (after claim
     and subject check, before its transaction): fan-out rolls back
     (`processed: 0`), nothing ever sent.
  7. **AUD-015-A01**: an in-scope event committed after the re-scan and
     fanned out inside the window (processed row + pending delivery, PII
     payload): never sent, redacted, delivery canceled.
  8. **M-3 (a)**: event written after the final pass: not fanned out, no
     delivery, redacted.
  9. No false positives: a live contact's events are delivered.
- **Inverted audit evidence:** round 0 "AUD-015-P01"; round 1 "AUD-015-P01
  (extended)" ×2 and "AUD-015-P08" now assert the corrected behaviour.
- **Mutation checks** (each reverted): disabling the attempt-time subject
  check fails A01 (all 4 kind/mode runs); disabling the fan-out guard fails
  M-3 (a) (4/4); removing the delete-time erasure fails T-ERASE-OUTBOX,
  idempotency, AQ-02, M-3 (b) (4/4 each) and the inverted P01/P08 tests.

## Commands run

| Command                                                                                                 | Result                                                                                                  |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                                                                             | 300 files, no findings (after formatting `impl/IMP-01.md`, which IMP-01 committed unformatted)          |
| `pnpm typecheck`                                                                                        | pass                                                                                                    |
| `pnpm test` (SQLite + memory)                                                                           | 78 files; 2163 passed, 5 skipped (2168)                                                                 |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15, local, `max_connections=300`, CI credentials) | 78 files; 2163 passed, 5 skipped; `pg_stat_database.xact_commit` = 126703 (the suite used the database) |
| `pnpm exec vitest run tests/integration/contact-erasure.test.ts`                                        | 36 passed, 0 skipped                                                                                    |
| MySQL 8.4 / MongoDB 7                                                                                   | **not run**: no binaries and no Docker daemon in this container → IMP-14 (Orchestrator)                 |

The 5 skipped tests are pre-existing (baseline had the same 5).

## Known limitations

- **Repeat after a partial best-effort failure (§16.2 point 3)** — closed
  by legal §17.6 / D-27: `crmEraseContact` accepts an already-deleted id
  (see "Recovery path" below). Repeating `crmDeleteContact` itself still
  answers `404` (unchanged contract).
- Best-effort mode: a delete that fails after the pre-delete redaction (e.g.
  `409` from a concurrent update) leaves a live contact whose earlier
  events are redacted: data loss towards receivers, never a leak (30 §3.5).
- Cost: discovery reads and decodes every retained outbox row of the scope
  (bounded by pruning, R-07); in-transaction work is O(M + N). Fan-out adds
  one indexed `findOne` per in-scope event; an attempt adds the subject read
  and one delivery read. Not measured on large data (TGAP-28).
- With the webhooks module disabled there is no outbox model, so nothing is
  erased; rows left from an earlier configuration with webhooks enabled are
  not reached (documented in IMP-08).
- Segment filters and their `segment.*` copies are out of R-01 (documented
  residue, legal §16.6); `note.*`/`activity.*` of other subjects too.

## Deviations from `30`

- None in mechanism. Additions: pending rows that already hold the marker are
  redacted (not fanned out) by the fan-out guard; the attempt-time
  subject check redacts the row itself (as designed) and finishes the
  delivery `canceled` first so the run reports it.
- The audit round-1 tests P01-extended and P08 were inverted here as well
  (the assignment named only round-0 P01): the fix makes them fail as
  written, and `30` §3.6 assigns all of them to W1.

## Amendments (`70` §2.2 / audit §R4.3, R4.2)

| Item                                                                                                      | Done            | Evidence                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R4.2 P01 (1): fixture includes custom attribute values and phone; assertion on serialized rows            | yes             | `NICKNAME` attribute value in `PII_VALUES`; T-ERASE asserts it is in the payloads before and in none after                                                                                                                                                                    |
| R4.2 P01 (1): retry error has no payload content                                                          | yes             | lifecycle test: `409 WEBHOOK_EVENT_ERASED`; `JSON.stringify(error)` and `String(error)` contain no fixture value                                                                                                                                                              |
| R4.2 P01 (3): marker keeps `subject {type,id}` only                                                       | yes             | T-ERASE / lifecycle compare the payload text to `JSON.stringify(crmErasureMarker(id))` exactly                                                                                                                                                                                |
| R4.2 P08: retrying / pending / held redacted by the erasure, then prune removes the row, never dispatched | yes             | T-ERASE (held + leased + retrying), lifecycle step 5, inverted P08                                                                                                                                                                                                            |
| R4.3 item 1: matrix includes `memory`                                                                     | yes             | `getTestKinds()` = configured adapters + `memory`                                                                                                                                                                                                                             |
| R4.3 item 6: lifecycle test per mode                                                                      | yes             | "lifecycle (audit §R4.3 item 6)": create → pending; erase → marker + canceled; retry → 409; dispatch → no request; prune → row gone; second erase → success (routine; recovery via `crmEraseContact`, see "Recovery path")                                                    |
| R4.3 item 6: best-effort failure injection                                                                | yes             | two tests: (a) driver-like error quoting PII on the first outbox update, both modes → `500 CONTACT_ERASURE_FAILED`, error has no PII, contact still exists, repeat completes; (b) best-effort, failure after the contact delete → fixed 500, no PII stored or sent afterwards |
| R4.3 item 7: no schema change, evidenced                                                                  | yes             | `tests/unit/schema-baseline.test.ts` + fixture `tests/fixtures/plugin-schema-v0.1.4.json`; `impl/schema-diff.sh` regenerates both from tag v0.1.4 and the tree: SHA-256 `468d5ddb…4e23` for both, `diff` empty                                                                |
| R4.3 item 7: marker fits MySQL `payload`                                                                  | by construction | the column type is unchanged (`json`, schema identical); the marker (≈70 bytes) is shorter than any payload it replaces. Not run on MySQL here                                                                                                                                |
| R4.3 item 8: errors without PII                                                                           | yes             | new fixed `CONTACT_ERASURE_FAILED`; erasure errors are logged as class name + code only (as the dispatcher does)                                                                                                                                                              |

Code change for the amendments: `deleteContact` wraps each erasure step
(`erasing`) so a non-API error becomes `500 CONTACT_ERASURE_FAILED`
(additive code, documented in `docs/architecture/contacts.md` and the
changeset). Mutation check: without the wrapping, the three failure-injection
runs fail (raw driver message with PII reaches the caller).

### Commands run (amendments)

| Command                                                          | Result                                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                                      | 305 files, no findings                                                                                           |
| `pnpm typecheck`                                                 | pass                                                                                                             |
| `pnpm test`                                                      | 80 files; 2228 passed, 5 skipped                                                                                 |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15)        | 80 files; 2228 passed, 5 skipped                                                                                 |
| `pnpm exec vitest run tests/integration/contact-erasure.test.ts` | 46 passed, 0 skipped (sqlite + memory × 2 modes; the final-pass failure test is registered for best-effort only) |
| `bash .coordination/v0.1.5/impl/schema-diff.sh`                  | identical, SHA-256 `468d5ddb6ce22c5ada8f3d98a3b9fc73350b5ca39fc66e743ee5666af47a4e23`                            |

`pnpm test:types`: 14 files, 95 passed, no type errors. Not run: `pnpm check:package` (R4.3 item 9 applies to
IMP-04 and IMP-13).

## Recovery path (`crmEraseContact`; legal §17.6, `70` §2.1.1, D-27)

Implementation id TECH-114. Server-only `auth.api.crmEraseContact({ body:
{ contactId, scopeId? } })` → `{ success: true, contactDeleted: boolean }`
(path-less endpoint + `SERVER_ONLY_METADATA`, `crmTrustedAccess`: scope from
trusted input, validated; the `authorize` policy is not consulted).

- Contact exists in the scope → `deleteContact` (same guarantees as
  `crmDeleteContact`), `contactDeleted: true`. A `CONTACT_NOT_FOUND` from a
  concurrent delete falls through to the next branch.
- Contact absent → `discover` + `redactDiscovered` over the scope's rows
  (keyset scan, every statement scoped), then `findCrmContactDeletedEvent`;
  if the scope holds no `contact.deleted` for the id, one is recorded through
  the normal event writer (transaction + emit). `contactDeleted: false`.
- Every step is wrapped by `erasing`: non-API errors → fixed
  `500 CONTACT_ERASURE_FAILED`, logged as class name + code only.
- Input: `eraseContactInputSchema` (`contactId`, optional `scopeId`; unknown
  keys stripped). The planned `activityRecords` option (IMP-05, Q-L-01)
  is additive and not implemented here.

| Condition (`70` §2.1.1)                      | Evidence (`tests/integration/contact-erasure.test.ts`, "crmEraseContact")                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) server-only, already-deleted id accepted | "is server-only …": four candidate paths → 404 via `auth.handler`, positive control `contact/get` → 200; deny-all policy, call still succeeds |
| (b) documented                               | `docs/architecture/contacts.md` "Completing an erasure", errors table; changeset                                                              |
| (c) failure-then-recovery                    | "(c) completes an erasure after a failed delete" (both modes); "(c) … final pass failed after the contact delete" (best-effort)               |
| (d) scope isolation without a contact row    | "(d) scope isolation …": other scope's identical row byte-identical; untrusted scope → `400 INVALID_SCOPE`, nothing changed                   |
| (e) `contact.deleted` ensured                | "(e) legacy residue": recorded once and delivered; (c) tests: exactly one, not duplicated                                                     |
| (f) failure reported, idempotent             | "(f) a failure during the recovery …": fixed 500 without PII, repeat completes; (c): second call changes nothing                              |
| (g) ships with IMP-02                        | this delivery                                                                                                                                 |

Mutation checks: without the recovery's `redactDiscovered`, 14 runs fail;
without the `contact.deleted` recording, 4 runs fail.

### Commands run (recovery)

| Command                                                          | Result                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------- |
| `pnpm lint`                                                      | 305 files, no findings                                    |
| `pnpm typecheck`                                                 | pass                                                      |
| `pnpm test`                                                      | 80 files; 2250 passed, 5 skipped                          |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15)        | 80 files; 2250 passed, 5 skipped                          |
| `pnpm exec vitest run tests/integration/contact-erasure.test.ts` | 68 passed (sqlite + memory; postgres + memory: 68 passed) |
| `pnpm test:types`                                                | 14 files, 95 passed, no type errors                       |

## Rework IMP-02-R1 (legal §18, D-29)

All items below land in commit `c0c4576` (TECH-115). §18.5: the **Should** (result
counts) was taken, together with the Must.

**H-1 per outbox mode.** Only the `"best-effort"` mode has an erasure step
after the commit (`finalPass`). In the `"transactional"` mode every erasure
step runs inside the delete transaction, so a failure rolls the delete back:
nothing is committed, and no hook or handler should run. The existing test
"failure injection: a database error during the erasure is a fixed 500 without PII, and a repeat completes" (the contact still exists afterwards)
covers that case for both modes. The H-1 tests are therefore registered for
best-effort only, on every adapter in the matrix.

| Item                                        | Change                                                                                                                                                                                                                                                                                   | Evidence (`tests/integration/contact-erasure.test.ts`)                                                                                                                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H-1 (Must) handlers miss `contact.deleted`  | `deleteContact`, best-effort: a `finalPass` failure is caught; the `afterDelete` hooks run and `events.emit()` delivers the committed `contact.deleted`, then the failure is thrown. A throwing hook in that case is logged by class name only and does not replace the erasure failure. | "H-1 (legal §18.3) …": hook and handler each called once by the failed call; recovery adds no second call; one `contact.deleted` row. "H-1: a throwing afterDelete hook …": still `500 CONTACT_ERASURE_FAILED`, handler ran |
| H-2 (Must) activity-record caveat           | `docs/architecture/contacts.md` › "What it does not cover"; JSDoc of `eraseContact`                                                                                                                                                                                                      | docs                                                                                                                                                                                                                        |
| C-1 caveat in changeset                     | "Activity records about the contact (`crmActivityRecord`) are kept with their text and only detached, by both calls."                                                                                                                                                                    | changeset                                                                                                                                                                                                                   |
| C-2 legacy rows not automatic               | "Stored events of contacts deleted before this release keep their data until they are pruned or `crmEraseContact` is called with that contact's id." (changeset and docs)                                                                                                                | changeset, docs                                                                                                                                                                                                             |
| C-3 behaviour change for integrations (F-8) | "Erasure takes precedence over at-least-once delivery: … a receiver can get `contact.deleted` for a contact it never received." (changeset and docs)                                                                                                                                     | changeset, docs                                                                                                                                                                                                             |
| §18.5 (1) Should: report what was found     | result `{ success, contactDeleted, eventsErased, deletedEventRecorded }`; `eventsErased` = rows holding the marker for the id after the call (earlier erasures included), tracked by the erasure object (`erasedCount`)                                                                  | every recovery test asserts the counts; `eventsErased` equals the marker rows counted in the outbox; "§18.5: an id that matches nothing …" → `0` / `true`, real contact untouched                                           |
| §18.5 (2) Must: success is not proof (docs) | `docs/architecture/contacts.md` › "Success is not proof"; changeset sentence                                                                                                                                                                                                             | docs                                                                                                                                                                                                                        |

Mutation check (H-1): throwing the final-pass failure before the hooks and
`emit` fails the four H-1 runs.

### Commands run (IMP-02-R1)

| Command                                                          | Result                              |
| ---------------------------------------------------------------- | ----------------------------------- |
| `pnpm lint`                                                      | 305 files, no findings              |
| `pnpm typecheck`                                                 | pass                                |
| `pnpm test`                                                      | 80 files; 2279 passed, 5 skipped    |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15)        | 80 files; 2279 passed, 5 skipped    |
| `pnpm exec vitest run tests/integration/contact-erasure.test.ts` | 76 passed                           |
| `pnpm test:types`                                                | 14 files, 95 passed, no type errors |

## Follow-up F1 (AUD-015-A03, R-14, legal §18.5 / §19)

Implementation id TECH-116.

| Item                                                 | Change                                                                                                                                                                                                                                                                                                                                                                                                | Evidence                                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) `deletedEventRecorded` only when actually stored | `CrmEventWriter.record` resolves to whether the outbox row was written (the existing gate: an enabled webhook of the scope subscribes to the event or `"*"`). The live-delete path returns that value from the delete transaction; the recovery path returns the value of its own `record`. Previously the live-delete path reported `webhooks !== undefined` and the recovery reported "none found". | `contact-erasure.test.ts` › "F1 (AUD-015-A03) …": subscriptions none / disabled / `contact.deleted` / `"*"` / other events only, each with a live delete, a recovery on the same id and an unknown id, on every adapter kind × both modes |
| (b) recovery does not re-notify in-process handlers  | The recovery branch no longer calls `events.emit()`. In-process handlers are notified by the delete itself, exactly once (also on the H-1 path). This is documented in the JSDoc, `docs/architecture/contacts.md` and the changeset.                                                                                                                                                                  | the same F1 tests: one handler call after a delete plus three recovery calls; the H-1 tests (exactly once across a failed delete and recovery) are unchanged and pass                                                                     |
| (c) JSDoc of `eventsErased`: "matched"               | `CrmEraseContactResult.eventsErased` and `deletedEventRecorded` reworded                                                                                                                                                                                                                                                                                                                              | `src/modules/contacts/service.ts`                                                                                                                                                                                                         |
| Auditor reproduction                                 | `tests/audit/imp02-erasure-probes.test.ts` "AUD-015-A03/A04 … reproduction" inverted to "AUD-015-A03 … (fixed by IMP-02-F1)". A04 stays open (F2 / A04-S1).                                                                                                                                                                                                                                           | 40 audit tests pass                                                                                                                                                                                                                       |
| Legal §20 Should (IMP-07)                            | `docs/guides/webhooks.md` "Clean up": the sentence on when a dead letter's payload is deleted                                                                                                                                                                                                                                                                                                         | docs                                                                                                                                                                                                                                      |

Scope of the change: `src/core/event-writer.ts`, where the return type of
`record` goes from `Promise<void>` to `Promise<boolean>` (internal; the 41
existing calls ignore it), and `deleteContact` / `eraseContact` in
`src/modules/contacts/service.ts`. The erasure scan, the redaction, the
dispatcher and the H-1 ordering are unchanged.

Mutation checks:

- Reporting `true` whenever webhooks are enabled fails 12 F1 runs.
- Re-adding `emit()` to the recovery fails 20 F1 runs.

### Commands run (F1)

| Command                                                          | Result                                        |
| ---------------------------------------------------------------- | --------------------------------------------- |
| `pnpm lint`                                                      | no findings                                   |
| `pnpm typecheck`                                                 | pass                                          |
| `pnpm test`                                                      | 83 files (1 skipped); 2340 passed, 13 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15)        | 83 files (1 skipped); 2340 passed, 13 skipped |
| `pnpm exec vitest run tests/integration/contact-erasure.test.ts` | 96 passed                                     |
| `pnpm exec vitest run tests/audit`                               | 40 passed                                     |
| `pnpm test:types`                                                | 14 files, 95 passed                           |
