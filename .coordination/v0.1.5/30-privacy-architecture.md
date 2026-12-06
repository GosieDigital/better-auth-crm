# v0.1.5 — Privacy architecture proposal (WP-04, deliverable 3)

Owner: DX Engineer · Status: **proposal, for WP-05 audit and maintainer
decision (D-04)** · Date: 2026-12-06 · Baseline `2533f41`.

Nothing here is implemented. Each section separates **Facts** (verified in
code, cited), **Options**, and a **Recommendation**. Findings are
`TGAP-xx` from `22-technical-gap-matrix.md`.

## 1. Constraints every option must meet

| ID  | Constraint                                                                                                                                                                  | Source                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| C1  | Headless: return data (JSON), no files, no UI                                                                                                                               | ADR 0002                                                                  |
| C2  | Database-agnostic: `DBAdapter` calls and its `where` operators only. **No JSON-path queries**: JSON columns cannot be filtered portably                                     | ADR 0004                                                                  |
| C3  | Secure by default: HTTP needs session + `authorize`; cross-cutting trusted operations are server-only (`SERVER_ONLY_METADATA`, `crmTrustedAccess`)                          | ADR 0011, 0028                                                            |
| C4  | Every read and write confined to one `scopeId`; no existence oracle for ids of other scopes                                                                                 | ADR 0018, 0019                                                            |
| C5  | References are `cascade` or `set null`, one level deep; **a cascade target must not itself be referenced** (`src/core/relationships.ts:113-117`)                            | ADR 0021                                                                  |
| C6  | Outbox holds the single payload copy; delivery is at-least-once; changing an existing event's payload shape is breaking (`CRM_EVENT_VERSION`, `src/core/events.ts:136-141`) | ADR 0027, 0034                                                            |
| C7  | Existing-record writes go through `compare-and-set.ts`; new columns must be nullable (Better Auth 1.6 adds columns without their default)                                   | ADR 0037                                                                  |
| C8  | Works on SQLite, PostgreSQL, MySQL, MongoDB and the memory adapter, with and without transactions (`webhooks.outbox: "transactional" \| "best-effort"`, `options.ts:38-40`) | `docs/architecture/testing.md`, `.coordination/v0.1.4-agent-2-handoff.md` |
| C9  | No breaking change in 0.1.x; defaults keep 0.1.4 behaviour unless a requirement forces a change                                                                             | role brief, R-06 "default unchanged"                                      |

Consequence of C5 (fact): neither `crmOutbox` (referenced by
`crmWebhookDelivery`, cascade, `src/modules/webhooks/schema.ts:71-76`) nor
`crmActivityRecord` (referenced by `crmActivityRecordTag`, cascade,
`src/modules/tags/schema.ts:100`) can be declared as a cascade child of
`crmContact`. The validator would throw `CrmConfigurationError`. Both
erasure behaviours must therefore be **explicit service logic**, not schema
declarations.

## 2. R-01: outbox erasure on contact delete, and the retry guard

Closes TGAP-01…06. Requirements: R-01, LEG-003, VETO-LEG-001, AUD-015-P01.

### 2.1 Facts

- Payloads are stored as `{ json: "<text>" }` (`outbox.ts:33-34`): the same
  shape on every adapter, decodable in JS, not queryable by content (C2).
- `crmOutbox` has an indexed `scopeId` (`src/core/schema.ts:94-98`) and
  `(status, availableAt)`, `(status, updatedAt)` indexes; **no column links
  a row to a contact** (`webhooks/schema.ts:45-61`).
- Deliveries reference the outbox row with `cascade`
  (`webhooks/schema.ts:71-76`), so `applyCrmDeleteActions` on an outbox row
  removes its deliveries.
- Retry re-arms a delivery from the stored payload with no subject check
  (`webhooks/service.ts:394-435`).
- The delivery log (`crmListWebhookDeliveries`) is how a deployer learns
  which recipients received data (LEG-010, DSR-07 / Art. 19).

### 2.2 Finding the rows (matching)

A shared, pure matcher `crmEventReferencesContact(event, payload, contactId)`
in `core/`, keyed by event type. Structural, never substring:

| Events                                    | Match on                                               |
| ----------------------------------------- | ------------------------------------------------------ |
| `contact.created/updated/linked/unlinked` | `payload.contact.id`                                   |
| `contact.deleted`                         | never (ids only, and must reach receivers)             |
| `note.created/updated`                    | `payload.note.contactId`                               |
| `activity.created/updated`                | `payload.activity.contactId`                           |
| `activity.tracked`                        | `payload.activity.contactId`                           |
| `tag.assigned/unassigned`                 | `entityType === "contact" && entityId`                 |
| `deal.contactLinked/Unlinked`             | `payload.contactId`                                    |
| `lifecycle.stageChanged`                  | `entity === "contact" && recordId` (`events.ts:27-36`) |
| all others                                | no match                                               |

A unit test generated from `CRM_EVENT_SOURCES` (`events.ts:306-343`) fails
when a new event type has no matcher entry (same pattern as ADR 0027's
consistency sweep), so future events cannot silently escape erasure.
**Legal to confirm (TGAP-04)** that notes, activity records and ids-only
events count as "payload embeds that contact".

### 2.3 Options

| Option                                   | How                                                                                                                                                                                                                                                                 | Migration                             | Cost per erasure                     | Recipient log kept | Contract                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------ | ------------------ | ---------------------------------------------------- |
| **R-01-A Delete**                        | Scan the scope's outbox rows (keyset pages, `findCrmPage` as prune does), decode, match, `applyCrmDeleteActions` + `deleteMany` matched rows                                                                                                                        | none                                  | O(retained outbox rows of the scope) | **no**             | pending events silently dropped                      |
| **R-01-B Redact + cancel** (recommended) | Same scan. Matched rows: payload replaced by a marker `{ "erased": true }`; outbox `pending` rows never fan out; their deliveries in `pending`/`retrying` set to `canceled` with `lastError: "subject erased"`; `failed`/`succeeded` rows keep status, payload gone | none                                  | same                                 | **yes**            | additive: new stored marker, new error code on retry |
| R-01-C Subject column                    | Nullable indexed `subjectContactId` on `crmOutbox` (a plain column: C5 forbids a cascade reference), set by `crmEventWriter.record`; erasure = indexed `findMany`                                                                                                   | **yes** (additive column + index; C7) | O(rows of the contact)               | either             | none                                                 |
| R-01-D Guard only                        | Dispatcher and retry check that the subject still exists before sending                                                                                                                                                                                             | none                                  | one read per send                    | yes                | none                                                 |

- R-01-C alone does not cover rows written **before** the upgrade (column
  `NULL`), so it still needs A/B's scan for legacy rows. It is the right
  optimisation for 0.2 (backlog), not the 0.1.5 fix.
- R-01-D alone stores the data indefinitely: it fails R-01's "no stored
  payload contains its email". It is useful as a second line (§2.6).

### 2.4 Recommendation: R-01-B, in `crmDeleteContact` itself

- **Where.** In `deleteContact` (`contacts/service.ts:793-834`), not a new
  `crmEraseContact`. R-01, VETO-LEG-001 and `security.md` name
  `crmDeleteContact` as the erasure call; a second API would leave the
  documented call incomplete. Only runs when the `webhooks` module is
  enabled. No new option, no behaviour change for deployments without
  webhooks.
- **Why redact, not delete.** Keeps the delivery log that tells the
  deployer which receivers already hold copies (Art. 19, LEG-010), so they
  can forward the erasure; the stored payload, the only PD, is gone either
  way. Answers OQ-02 technically; **Legal to confirm**.
- **Retry guard.** `retryWebhookDelivery` refuses a delivery whose event
  payload is the marker: `409 WEBHOOK_EVENT_ERASED` (new, additive error
  code). The dispatcher never builds a request from a marker payload
  (defence in depth). This closes TGAP-02.
- **Receivers.** They keep getting `contact.deleted` (ids only), which is
  their erasure signal (LEG-003 (c), DSR-07). No new event in 0.1.5:
  `contact.erased` is not needed, because every `crmDeleteContact` now
  erases (Q-L-05 / Q-W2-3).
- **ADR.** New ADR 0038 "Erasure of outbox payloads": records the deliberate
  exception to at-least-once (C6) for events whose subject was deleted.

### 2.5 Transactions and adapters

| Mode / adapter                                                             | Order                                                                                                       | Atomic?                                                                                                                                           |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transactional` (PG, MySQL, SQLite with transactions, MongoDB replica set) | inside the existing delete transaction, after `applyCrmDeleteActions`, before `contact.deleted` is recorded | yes                                                                                                                                               |
| `best-effort` / no transactions (memory, D1, SQLite on BA 1.6)             | redaction **first**, then the contact delete; both idempotent                                               | no: a failed contact delete leaves a live contact with redacted old events (harmless: receivers already got or never get them); never the reverse |

- MySQL `REPEATABLE READ`: the scan's snapshot can miss an event committed
  by a concurrent transaction after the scan started. On SQL with enforced
  foreign keys, a concurrent note, tag link or activity on the deleted
  contact fails its own FK; a concurrent contact update conflicts on the
  version (ADR 0037). Residual window: adapters without FK enforcement
  (memory, MongoDB, SQLite without `foreign_keys`). Covered by §2.6.
- Scan cost grows with the retained outbox of the scope, so it depends on
  the deployer pruning (R-07). Pages of 100 as in prune; the scan reads,
  then updates matched rows by id.

### 2.6 Second line: send-time guard (recommended, S)

At fan-out, events of the types in §2.2 check that their contact still
exists (one indexed `findOne` per such event, not per delivery). If not, the
event is redacted as in §2.4 instead of fanned out. Closes the race of §2.5
and any row the scan could not see. Cost: one read per contact-related
event, only for scopes with subscribed webhooks.

### 2.7 Tests (acceptance)

- T-ERASE-OUTBOX (R-01): contact created, updated, linked, unlinked, a note,
  an activity record, a tag assignment, a deal link; webhooks subscribed;
  deliveries pending, failed and succeeded → `crmDeleteContact` → no outbox
  row's payload contains the e-mail, phone or name; pending deliveries are
  `canceled`; nothing is sent by the next dispatch; retry → `409
  WEBHOOK_EVENT_ERASED`. Every adapter kind, both outbox modes.
- Pending event, contact deleted before dispatch (AUD-015-P01 criterion 3).
- Another contact's events in the same scope, and the same contact id's
  events in another scope, are untouched (C4).
- Matcher completeness test over `CRM_EVENT_SOURCES`.
- Invert `tests/audit/privacy-erasure-evidence.test.ts` P01 (TGAP-06).

Effort: **M**.

## 3. R-05: export (access and portability)

Closes TGAP-10. Requirements: R-05, LEG-002, DSR-01/02, AUD-015-P04.

### 3.1 Options

| Option                                        | Surface                                                                                     | Notes                                                                                                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R-05-A Server-only function** (recommended) | `crmExportContactData({ scopeId?, contactId })`, `SERVER_ONLY_METADATA`, `crmTrustedAccess` | Matches LEG-002 ("not exposed over HTTP by default") and ADR 0028. The app authenticates the requester (organizational, LEG-002)                                            |
| R-05-B HTTP endpoint                          | `POST /crm/contact/export`, new permission action `contact:export`                          | New action is added to `crmStatements`; existing policies do not grant it unless they allow everything (check: a policy returning `true` for all actions grants it). Q-L-07 |
| R-05-C Documented recipe                      | none                                                                                        | Cannot reach outbox payloads (no read API), so it fails LEG-002's outbox item                                                                                               |

### 3.2 Recommended shape (R-05-A)

```ts
{
  format: "better-auth-crm/contact-export", version: 1, exportedAt, scopeId,
  contact,            // incl. custom attributes
  notes, timeline,    // subject = contact
  activityRecords,    // currently linked (detached ones are unreachable, documented)
  deals: [{ dealId, role }], tags: [{ tagId, name }],
  webhookEvents: [{ eventId, event, createdAt, status, data }], // §2.2 matcher, marker rows excluded
}
```

- Plain JSON only (C1), round-trips through `JSON.parse(JSON.stringify())`
  (DSR-02 test).
- Reads by indexed equality (`contactId` indexes exist on every subject
  table) and keyset pages; the outbox part reuses §2.2's scan.
- **No silent truncation.** A configurable `maxRecords` per section
  (default 10 000); exceeding it throws `413 EXPORT_TOO_LARGE`, so an
  incomplete export is never returned as complete.
- Cross-scope `contactId` → `404 CONTACT_NOT_FOUND`, as everywhere (C4).
- Tests: completeness (each section populated), cross-scope negative, no
  HTTP route (as for `crmTrackActivity`), JSON round-trip; every adapter.

Effort: **M** (S more if R-01's matcher exists first).

## 4. R-06: activity records on contact delete

Closes TGAP-09. Requirements: R-06, LEG-003 (G-1), AUD-015-P02.

| Option                                | How                                                                                                                                                                                                                                                                       | Verdict                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| R-06-A Schema `cascade`               | change `contactId` to `cascade`                                                                                                                                                                                                                                           | **Infeasible** (C5, `tags/schema.ts:100`) and breaking |
| **R-06-B Input option** (recommended) | `crmDeleteContact({ contactId, activityRecords?: "detach" \| "delete" })`, default `"detach"` (0.1.4 behaviour). `"delete"`: in the same transaction, each linked record is deleted through the activity delete path (its tag links cascade; `activity.deleted` recorded) | non-breaking, HTTP and server                          |
| R-06-C Server-only helper             | separate trusted function                                                                                                                                                                                                                                                 | duplicates the delete path                             |

- **Authorization (R-06-B over HTTP).** `"delete"` additionally requires
  `activity:delete` on every linked record. One denial → `403` and nothing
  is deleted (all-or-nothing). No new permission action.
- **Hooks.** Activity `beforeDelete` hooks run per record; a veto aborts the
  whole contact delete. `afterDelete` hooks run after commit.
- **Records linked to a deal or company as well** are deleted too under
  `"delete"`. Statutory retention may forbid that (OQ-04, Q-L-01): **Legal
  to decide** whether a third value (e.g. `"delete-unshared"`) is needed;
  the option type leaves room for it without a break.
- Their `activity.created/updated` outbox rows are redacted by §2 (they
  carry `contactId`).
- Tests: both values, denial rolls back, tag links removed, events emitted,
  every adapter.

Effort: **S–M**.

## 5. Retention defaults

Closes TGAP-11, 17. Requirements: R-07, LEG-004, AUD-015-P03.

- **Fact.** Prune age default 30 days, `includeFailed: false`
  (`maintenance.ts:28-33,124`); nothing scheduled by the library (ADR 0034).
- **Options.** (a) change `includeFailed`'s default: a silent behaviour
  change that deletes dead letters operators may still retry: **not in
  0.1.x** (C9). (b) **recommended:** additive `failedOlderThanSeconds` on
  `crmPruneWebhookEvents` (default unset = today's behaviour): failed and
  canceled rows older than it are pruned even without `includeFailed`.
  (c) docs only.
- **Recommended defaults to document** (deployer decides, Q-L-06): daily
  prune, `olderThanSeconds` 30 d, `failedOlderThanSeconds` 90 d. Retention
  table per model in the R-07 docs. Timeline pruning stays backlog (F-2).
- After R-01, dead-letter rows of erased contacts no longer hold PD, which
  lowers the urgency of (b).

Effort: docs **S**, option **S**.

## 6. Ids-only webhook payloads (TGAP-22, LEG-008 BP, F-4)

- **Option.** Global `webhooks.payload: "full" | "ids"` (default `"full"`),
  applied in `crmEventWriter.record` before serialization, so the stored
  copy is minimised too. In-process `events` handlers keep full payloads.
  Envelope gains `payload: "ids"` (additive) so receivers can tell.
- **Cost.** Every record-carrying event needs an ids-only type, and
  `CrmWebhookEvent` typing (ADR 0017) gets a second variant: **M**, with
  docs and type tests.
- **Recommendation: backlog.** Not required by any Must/Should R-item; R-01
  already removes stored PD on erasure.

## 7. Migration and compatibility impact of the recommendations

| Item             | Schema change           | Data migration            | API change                                                                                   | Breaking                               |
| ---------------- | ----------------------- | ------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------- |
| R-01-B + guard   | none                    | none                      | new error code `WEBHOOK_EVENT_ERASED`; stored marker; delete now redacts events (documented) | no (C6 exception recorded in ADR 0038) |
| R-05-A           | none                    | none                      | new server-only function, new error code `EXPORT_TOO_LARGE`                                  | no                                     |
| R-06-B           | none                    | none                      | new optional input field                                                                     | no                                     |
| Retention option | none                    | none                      | new optional input field                                                                     | no                                     |
| R-01-C (backlog) | nullable column + index | none (legacy rows `NULL`) | none                                                                                         | no                                     |

Rollback: none of the 0.1.5 items changes the schema, so downgrading to
0.1.4 needs no migration; redacted payloads stay redacted (intended).
Semver: new public API in 0.x is conventionally a minor bump; whether
v0.1.5 may carry it is a maintainer decision (Q-W2-1).

## 8. Open decisions (for Orchestrator, Legal, maintainer)

| ID    | Decision                                                                         | DX recommendation                   |
| ----- | -------------------------------------------------------------------------------- | ----------------------------------- |
| AQ-01 | Redact vs delete outbox rows (OQ-02)                                             | redact (§2.4)                       |
| AQ-02 | Do notes, activity and ids-only events count as "embeds that contact" (TGAP-04)? | yes, all events referencing the id  |
| AQ-03 | Export: server-only vs HTTP (Q-L-07)                                             | server-only in 0.1.5                |
| AQ-04 | `activityRecords: "delete"` scope for records shared with a deal/company (OQ-04) | delete; Legal may require a variant |
| AQ-05 | Patch vs minor for new APIs (Q-W2-1)                                             | maintainer                          |
| AQ-06 | Include outbox payloads in export (Q-L-02)                                       | yes                                 |
