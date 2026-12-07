# v0.1.5 — Privacy architecture proposal (WP-04, deliverable 3)

Owner: DX Engineer · Status: **proposal, for audit round 2 and maintainer
decision (D-04)** · Date: 2026-12-06 · Baseline `2533f41`.

Inputs: legal register incl. §9.2 (R-01 scope and states) and §15 (Legal
positions), `50-audit-report.md` §5 (round-2 acceptance criteria), decisions
D-10 and D-11. Nothing here is implemented. Each section separates
**Facts** (verified in code, cited), **Options** and a **Recommendation**.
`TGAP-xx` refers to `22-technical-gap-matrix.md`.

## 1. Constraints every option must meet

| ID  | Constraint                                                                                                                                                                                    | Source                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| C1  | Headless: return data (JSON), no files, no UI                                                                                                                                                 | ADR 0002                           |
| C2  | Database-agnostic: `DBAdapter` calls and its `where` operators (`eq`, `in`, `lt`, …) only. **No JSON-path queries**                                                                           | ADR 0004                           |
| C3  | Secure by default; **new erase, export or purge operations are server-only** (`SERVER_ONLY_METADATA`, `crmTrustedAccess`)                                                                     | ADR 0011, 0028; Q-L-07; audit §5.2 |
| C4  | Every read and write confined to one `scopeId`; no existence oracle                                                                                                                           | ADR 0018, 0019                     |
| C5  | References are `cascade` or `set null`, one level deep; **a cascade target must not itself be referenced** (`src/core/relationships.ts:113-117`)                                              | ADR 0021                           |
| C6  | Outbox holds the single payload copy; at-least-once delivery; an incompatible payload change bumps `CRM_EVENT_VERSION` (`src/core/events.ts:136-141`); an **optional** payload field does not | ADR 0027, 0034                     |
| C7  | Existing-record writes go through `compare-and-set.ts`; new columns must be nullable (Better Auth 1.6)                                                                                        | ADR 0037                           |
| C8  | SQLite, PostgreSQL, MySQL, MongoDB, memory; `webhooks.outbox: "transactional" \| "best-effort"` (`webhooks/options.ts:38-40`)                                                                 | testing.md                         |
| C9  | No breaking change in 0.1.x; defaults keep 0.1.4 behaviour unless a requirement forces a change                                                                                               | brief; R-06                        |
| C10 | No new outbound transmission (VETO-LEG-002)                                                                                                                                                   | legal §10                          |

Consequence of C5 (fact): neither `crmOutbox` (referenced by
`crmWebhookDelivery` with `cascade`, `webhooks/schema.ts:71-76`) nor
`crmActivityRecord` (referenced by `crmActivityRecordTag` with `cascade`,
`tags/schema.ts:100`) can be declared a cascade child of `crmContact`; the
validator throws `CrmConfigurationError`. Both behaviours must be explicit
service logic.

## 2. Proposed surfaces

| Operation                     | Surface                         | Erases (R-01)   | Activity records                                                     | Event                                               | Requirement               |
| ----------------------------- | ------------------------------- | --------------- | -------------------------------------------------------------------- | --------------------------------------------------- | ------------------------- |
| `crmDeleteContact` (existing) | HTTP + server, `contact:delete` | **yes, always** | detached (G-1 caveat, documented, allowed by VETO-LEG-001 extension) | `contact.deleted` (ids), same transaction           | R-01, R-02, R-14          |
| `crmEraseContact` (new)       | **server-only**                 | yes             | per Q-L-01 (§4)                                                      | `contact.deleted` with optional `reason: "erasure"` | R-01, R-06, R-14, LEG-003 |
| `crmExportContactData` (new)  | **server-only**                 | —               | linked records included                                              | none                                                | R-05                      |

Why R-01 lives in `crmDeleteContact` and not only in a new call: R-01 names
`crmDeleteContact`; the documented erasure call today is `crmDeleteContact`
(`security.md:31`); and a deployer who keeps calling it must not keep
leaking. VETO-LEG-001 §7 accepts a separate server-only outbox call only as a
**reduced** scope. `crmEraseContact` also **is** the "new server-only erasure call" that
VETO-LEG-001 §7 accepts as the reduced scope, so either delivery order
lifts the veto.
Both delete paths share one internal routine
(`eraseContactEvents`, §3), so there is one implementation to test.

`reason: "erasure"` (Q-L-05 best practice) is an optional payload field:
additive under C6, no version bump. `crmDeleteContact` omits it.

## 3. R-01: outbox erasure (shared routine `eraseContactEvents`)

Closes TGAP-01…05. Requirements: R-01 (+ legal §9.2), R-14, VETO-LEG-001,
AUD-015-P01 (incl. extension), P08, D03.

### 3.1 Facts the design relies on

- Payloads are stored as `{ json: "<text>" }` on every adapter
  (`outbox.ts:33-34`): decodable in JS, not filterable by content (C2).
- `crmOutbox.scopeId` is indexed (`src/core/schema.ts:94-98`). No column
  links a row to a contact (`webhooks/schema.ts:45-61`).
- **Fan-out** claims an outbox row by compare-and-set on `lockToken`, then
  creates deliveries and marks the row `processed` in one transaction,
  conditional on its token; if the token changed it throws `LeaseLost` and
  rolls back (`dispatcher.ts:144-200`).
- **Attempt**: claim the delivery by compare-and-set on `lockToken` with
  `status = pending` → read webhook → **read the outbox payload** → build and
  send → record the outcome only if the token is still its own; otherwise
  nothing is written and nothing is rescheduled (`dispatcher.ts:231-259,
  277-327`).
- P-15 held events are `pending` rows carrying the writer's `lockToken`;
  their release is conditional on that token and `status = pending`
  (`.coordination/v0.1.4-agent-2-handoff.md` §3).
- Retry re-arms a non-pending delivery from the stored payload with no
  subject check (`webhooks/service.ts:394-435`).

### 3.2 Payloads in scope (structural match, legal §9.2)

A pure matcher in `core/`, keyed by event type, reading known payload paths
only, never a substring search over JSON text:

| In scope (redacted)                       | Path                 |
| ----------------------------------------- | -------------------- |
| `contact.created/updated/linked/unlinked` | `contact.id`         |
| `note.created/updated`                    | `note.contactId`     |
| `activity.created/updated`                | `activity.contactId` |
| `activity.tracked`                        | `activity.contactId` |

**Company and deal events (audit D03).** Verified: `company.*` and
`deal.created/updated/won/lost` payloads embed no contact fields. `CrmDeal`
and `CrmCompany` carry no contact data; `contactId` exists only on the
deal–contact join type and inputs (`src/modules/deals/types.ts:51-58`). A
company's `phone` belongs to the company (LEG-016, not a contact field). So
the only company/deal events that refer to a contact are
`deal.contactLinked/Unlinked`, which are ids only and out of scope.

**Out of scope** (legal §9.2; to be stated in R-02): `deal.contactLinked/
Unlinked`, `tag.assigned/unassigned`, `contact.deleted`. Also, by the same
reasoning (ids and stage names only; DX classification, accepted by Legal §16.1 AQ-03): `lifecycle.stageChanged` (`events.ts:27-36`).

**Every event type is classified** in legal register §16.6 (classification final;
AUD-015-A02 open until the W1 classification test passes): in scope are `contact.created/updated/linked/unlinked`, and
`note.created/updated` and `activity.created/updated/tracked` whose
`contactId` is the contact. All other types are out, including
`segment.created/updated/deleted`. Those are a **documented residue**: a
filter can hold a literal value such as an e-mail, which structural matching
cannot find. R-02 must state that the stored segment and its earlier
`segment.*` outbox copies keep it, and give the procedure (update or delete
the segment, then prune). The R-13 guide recommends id-, tag- or
attribute-based filters. Segment-aware erasure is future work (BL-15).

A unit test over `CRM_EVENT_SOURCES` (`events.ts:306`) requires every event
type to be classified in or out, so a future event cannot escape the
decision silently.

### 3.3 Mechanism: redact, cancel, and take over leases

For each matched outbox row:

| Row                                                          | Action                                                                                                     | Effect on a concurrent dispatcher                                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| outbox, any status                                           | `payload` ← marker `{ "erased": true, "subject": { "type": "contact", "id": "…" } }` (WP-06 AQ-01 / M-2)   | a later payload read sees the marker                                                                   |
| outbox `pending` (queued, held P-15, or claimed for fan-out) | `status` ← `processed`, `lockToken` ← fresh token, `lastError` ← `"subject erased"`                        | held release fails (token/status); an in-flight fan-out hits `LeaseLost` and rolls back its deliveries |
| delivery `pending` (due, retrying, or leased)                | `status` ← `canceled`, `lockToken` ← fresh token, `nextAttemptAt` ← null, `lastError` ← `"subject erased"` | an in-flight attempt cannot record its outcome and is never rescheduled                                |
| delivery `failed`, `succeeded`, `canceled`                   | unchanged (the payload they point to is the marker)                                                        | —                                                                                                      |

Dispatcher changes (defence in depth):

1. `attemptDelivery`: if the outbox payload is the marker, finish
   `canceled` (`"subject erased"`) without building a request. Covers
   adapters without transactions, where an interrupted fan-out may leave
   deliveries.
2. **Final pre-send check** (revised for AUD-015-A01), after secret
   decryption and request building, immediately before `sendWebhookRequest`,
   with no awaited I/O after it (AQ-02):
   - (i) the delivery still has its own `lockToken` and `status = pending`;
   - (ii) the outbox payload is not the marker;
   - (iii) **for an in-scope event (§3.2): its contact still exists** (one
     indexed `findOne` by `id` and the row's `scopeId`). If not, the
     attempt applies the §3.3 redaction to that outbox row itself (marker,
     cancel its pending deliveries) and finishes `canceled` without sending.

   Any failed condition aborts the attempt without sending. Because (iii)
   is part of the final check, an event that every erasure pass missed is
   still never sent after the erasure has committed, except by an attempt
   that passed this check before the commit, which is the accepted AQ-02
   exception (legal §16.2 point 5). Such an attempt's next retry fails
   (iii) and redacts the row, so it is never re-sent.
3. `retryWebhookDelivery`: refuse a delivery whose event payload is the
   marker with `409 WEBHOOK_EVENT_ERASED` (new, additive error code; fixed
   message).

**Redact, not delete** (OQ-02): the delivery rows stay as the record of which
receivers already got data (Art. 19, LEG-010); the only personal data, the
payload, is gone. Marker rows and their deliveries are then removed by the
ordinary prune (`processed` / `canceled`, with `includeFailed` for the
latter).

**In-flight attempts (legal §9.2, audit D03).** After the erasure commits:

- no fan-out can create deliveries for a matched row; no claimed attempt can
  be retried or recorded;
- an attempt that read the payload **before** the commit and passed its
  pre-send check before the commit may still send: the request is then "on
  the wire" in the sense of §9.2 and its outcome is discarded. The residual
  window is between the pre-send check and the start of the HTTP request
  (no database or network wait in between except secret decryption, which moves before the check). **WP-06 conditions (accepted, legal §16.1):** no awaited I/O between the check and the request start; outcome discarded and never retried; ADR 0038 and the R-02 docs state the window; a test covers it. Closing it fully would need a database lock held
  across an outbound HTTP call, which is not acceptable. Legal accepted
  this reading (§16.1) of "no send may start after the erasure has completed"
  (open decision AQ-02).
- Recipients learn of the erasure from `contact.deleted` (R-14).

### 3.4 Upper bound on work inside the transaction (audit §5.1)

Two phases, so the scan holds no locks:

1. **Discovery, outside the transaction (read-only).** Note the time `T0`;
   keyset-scan the scope's outbox (`scopeId = s`, pages of 100, as prune
   does with `findCrmPage`), decode, match; collect matched ids. Cost
   O(retained outbox rows of the scope); bounded in practice by pruning
   (R-07).
2. **Erasure, inside the delete transaction.** (a) re-scan only rows with
   `createdAt ≥ T0 − leaseMs` (`T0` margin covers clock skew between
   writers); (b) update matched outbox rows by `id IN (chunk of 100)`;
   (c) update their `pending` deliveries by `outboxId IN (chunk)` and
   `status = pending`.

In-transaction work: **O(M + N)** row reads and writes, where M = events of
this contact and N = events written to the scope during discovery. No
full-scope scan inside the transaction. No cap: an erasure must not succeed
partially, so a very large M is processed in chunks and stated as a cost
(TGAP-28 measures it on the adapter matrix).

**Missed rows.** A row written by a transaction that started before `T0`
and commits after discovery passed its key range can be missed by both
phases (MySQL `REPEATABLE READ` snapshots make this likelier; on SQL with
foreign keys, most such writes already fail because the contact is gone).
**Ordering inside the transaction (AUD-015-A01 (b)):** the contact row is
deleted (with `applyCrmDeleteActions`) **before** the in-transaction
re-scan. On SQL adapters with enforced foreign keys and transactions, a
concurrent writer of an in-scope event (a note insert's FK check, a contact
update's row lock) then waits for the erasure and fails once it commits, so
it cannot commit inside the window. This does not cover MySQL `REPEATABLE
READ` snapshots taken earlier, nor adapters without foreign keys (MongoDB,
memory, SQLite without `foreign_keys`), so the attempt-time check (§3.3
item 2 (iii)) is the guarantee and the ordering only narrows the window.

Further covered by the **fan-out guard**: fan-out of an in-scope event first checks
that the contact exists (one indexed `findOne` per contact-related event);
if not, it applies §3.3 to that row instead of fanning out. So a missed row is never fanned out after the erasure commits. A missed row that was fanned out **inside** the commit window (AUD-015-A01) is stopped by the attempt-time check (§3.3 item 2 (iii)). Either way it is never sent after the erasure commits (except the AQ-02 exception) and is redacted at the latest by its next attempt.

### 3.5 Best-effort mode (no transaction; legal §9.2 conditions 1-4)

Order: discovery → redact matched rows → delete contact and record
`contact.deleted` → **second pass** over rows created since `T0` → redact.
Every error propagates: the call never reports success after a partial
failure (condition 2). Each step is idempotent, so repeating the call
completes it (condition 3). A failure after the redaction but before the
contact delete leaves a live contact whose earlier events are redacted: data
loss towards receivers, never a leak. Residual: an event written by a
concurrent request after the second pass is not stored-clean until the next
fan-out guard runs; it is never sent (condition 1, "no later send"). Stating
this precisely is Legal's WP-06 review item (VETO-LEG-001 §8(d)).

### 3.6 Acceptance tests (T-ERASE-OUTBOX and audit criteria)

Every adapter kind, both outbox modes:

- Seed: contact created, updated, linked, unlinked; a note and an activity
  record on it; a tracked activity; a tag assignment and a deal link; two
  webhooks, one failing.
- States before the delete: outbox `pending` (queued), held (P-15),
  `processed`, `failed`; deliveries `pending` due, retrying (later
  `nextAttemptAt`), leased, `failed`, `succeeded`, `canceled`.
- After `crmDeleteContact` and after `crmEraseContact`: no outbox payload
  contains the e-mail, phone or name; all pending deliveries `canceled`; the
  next dispatch sends nothing containing them; retry → `409
  WEBHOOK_EVENT_ERASED`; `contact.deleted` recorded in the same transaction
  (R-14). Out-of-scope events unchanged.
- Concurrency: erasure between claim and payload read (fake adapter hook, as
  in `contact-link-outbox.test.ts`): no send; erasure after the pre-send
  check: outcome discarded, no retry.
- **M-3 (a):** an in-scope event written for the contact after the erasure's final pass (best-effort and missed-row residual) is never sent and is redacted by the next dispatch.
- **M-3 (b):** erasure while a fan-out holds its lease on an in-scope row: the fan-out rolls back and nothing is sent.
- AQ-02: erasure after the pre-send check: outcome discarded, no retry.
- **AUD-015-A01:** with fake adapter hooks (as in
  `contact-link-outbox.test.ts`), commit an in-scope event between the
  in-transaction re-scan and the erasure commit, and fan it out inside that
  window. After the erasure commits: no send contains the data, the event is
  redacted, its deliveries are canceled. Every adapter kind, both modes.
- Isolation: another contact's events, and the same id in another scope, untouched.
- Inverted audit evidence (AUD-015-D03(b)): round 0 "AUD-015-P01"
  (`tests/audit/privacy-erasure-evidence.test.ts:74`); round 1 "AUD-015-P01
  (extended)", both tests (`tests/audit/privacy-round1-evidence.test.ts:80,
  96`), and "AUD-015-P08" (`:174`). Each runs in both outbox modes and on
  every adapter kind in CI. P02, P05 and P06 stay until R-06, R-02 and R-12
  are decided.
- **Classification test (AUD-015-A02, W1):** all 34 event types of
  `CRM_EVENT_SOURCES` (`src/core/events.ts:306`) are classified exactly as
  in legal §16.6. It fails when a type is added without a classification,
  and checks the matcher's in/out decision for each type with a sample
  payload.

Effort **M** (routine, dispatcher changes, tests on the matrix).

## 4. Erasure of activity records (R-06, Q-L-01)

Closes TGAP-09. Requirements: R-06, LEG-003 (G-1), AUD-015-P02.

| Option                                                                                            | Verdict                                                                          |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Schema `cascade` on `crmActivityRecord.contactId`                                                 | **Infeasible** (C5, `tags/schema.ts:100`) and breaking                           |
| Input option on HTTP `crmDeleteContact`                                                           | conflicts with Q-L-07 and audit §5.2 (erasure server-only)                       |
| **`crmEraseContact({ scopeId?, contactId, activityRecords?: "erase" \| "keep" })`** (recommended) | server-only; default `"erase"` (a new call has no compatibility default to keep) |

`"erase"` follows Q-L-01 per linked record:

- contact is its **only** subject → delete (its tag links cascade;
  `activity.deleted` recorded);
- a company or deal link remains → `title` ← `"[erased]"` (the field is
  required, `activities/schema.ts:70`), `description` ← null, `contactId` ←
  null, through `updateCrmRecordIf` (C7); `activity.updated` recorded with
  the changed field names only.

`"keep"` = today's detach, for a statutory retention exception (OQ-04); the
deployer documents the exception.

Hooks: activity `beforeDelete`/`beforeUpdate` hooks run per record; a veto
aborts the whole erasure (all-or-nothing, inside the transaction).
Authorization: none at the policy level (trusted server code, C3).

**Accepted by Legal (§16.1 AQ-04)** that R-06 ("option on contact delete") is
satisfied by this server-only call rather than an HTTP option.

Effort **S–M** on top of §3.

## 5. R-05: export (access and portability)

Closes TGAP-10. Requirements: R-05, LEG-002, DSR-01/02, AUD-015-P04;
Q-L-02 (outbox content included), Q-L-07 (server-only).

```ts
crmExportContactData({ scopeId?, contactId }) → {
  format: "better-auth-crm/contact-export", version: 1, exportedAt, scopeId,
  contact,          // incl. custom attribute values
  notes,            // subject = this contact only
  timeline,         // entries of this contact
  activityRecords,  // currently linked to this contact
  deals: [{ dealId, role }], tags: [{ tagId, name }],
  webhookEvents: [{ eventId, event, createdAt, status, data,  // §3.2 in-scope events, markers excluded
    recipients: [{ webhookId, url, description, deliveryStatus, deliveredAt }] }], // M-1, Art. 15(1)(c)
}
```

- **Other subjects (audit §5.3).** Only records whose subject is this
  contact are included; deals contribute only `dealId` and `role`, never
  deal content; notes on a deal or company are excluded even if they
  mention the person (the library cannot detect that; LEG-002 "uncertainty":
  the deployer searches). A linked activity record or a contact note can
  mention third parties: it is included whole, and R-13 tells deployers to
  review exports for others' data (GDPR Art. 15(4)). **Open legal question
  AQ-06.**
- Reads by indexed equality and keyset pages; the outbox part reuses §3.4's
  discovery scan. Join tables are read by `contactId` only after the contact
  passed the scope check.
- **No silent truncation:** `maxRecords` per section, configurable by the caller (default 10 000; M-6); exceeding it throws `413 EXPORT_TOO_LARGE`. The docs give the manual fallback (per-section list APIs), so an access request can always be answered.
- Fields that reference other people (`ownerUserId`, `authorUserId`, `actorUserId`, ids in timeline `properties`) stay separate fields so the deployer can filter them (AQ-06). The docs call the export raw material for the deployer's review, not a ready response.
- Cross-scope `contactId` → `404 CONTACT_NOT_FOUND` (C4).
- Tests: completeness (each section populated), excludes a second contact's
  and another scope's data, no HTTP route, JSON round-trip, every adapter.

Effort **M** (less once §3's matcher exists).

## 6. Retention defaults

Closes TGAP-11, 17. Requirements: R-07, LEG-004, AUD-015-P03; Q-L-06.

- **Fact.** Prune age 30 d, `includeFailed: false` (`maintenance.ts:28-33,
  124`); nothing scheduled by the library (ADR 0034); prune never touches
  pending or retrying rows (`maintenance.ts:235-237`, AUD-015-P08).
- **Options.** (a) flip `includeFailed`'s default: silent deletion of dead
  letters, rejected by Q-L-06 ("do not delete silently"); (b)
  **recommended:** additive `failedOlderThanSeconds` (unset = today's
  behaviour) so failed and canceled rows get their own maximum age; (c) docs
  only.
- **Documented suggestion** (maintainer decides, Q-L-06): daily prune,
  finished rows 30 d, `failedOlderThanSeconds` 90 d. Timeline pruning stays
  backlog (BL-03).
- After §3, erased contacts' rows hold no personal data, which lowers the
  urgency of (b) but does not replace it (rows of live contacts).

Effort docs **S**, option **S**.

## 7. Ids-only webhook payloads (TGAP-22, LEG-008 BP, F-4)

Opt-in `webhooks.payload: "full" | "ids"`, applied before the outbox write,
envelope marker `payload: "ids"`; second type variant of `CrmWebhookEvent`
(ADR 0017). Effort **M**. **Backlog (BL-02)**: not required by any R-item.

## 8. Migration, compatibility, egress

| Item                 | Schema                  | Data migration                | API change                                                                            | Breaking                                          | Better Auth 1.6 / 1.7 |
| -------------------- | ----------------------- | ----------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------- |
| §3 outbox erasure    | none                    | none                          | `crmDeleteContact` now redacts events (behaviour, documented); `WEBHOOK_EVENT_ERASED` | no (ADR 0038 records the at-least-once exception) | unaffected            |
| §2 `reason` field    | none                    | none                          | optional payload field on `contact.deleted`                                           | no (C6)                                           | unaffected            |
| §4 `crmEraseContact` | none                    | none                          | new server-only function                                                              | no                                                | unaffected            |
| §5 export            | none                    | none                          | new server-only function, `EXPORT_TOO_LARGE`                                          | no                                                | unaffected            |
| §6 retention option  | none                    | none                          | new optional prune input                                                              | no                                                | unaffected            |
| BL-01 subject column | nullable column + index | legacy rows `NULL`, scan kept | none                                                                                  | no                                                | nullable per C7       |

- **Rollback:** no schema change, so a downgrade to 0.1.4 needs no
  migration; redacted payloads stay redacted (intended).
- **Egress (C10):** no new outbound transmission. Fewer sends than today.
  Export returns data to the calling server code only.
- **Semver:** new public API in 0.x is conventionally a minor; the
  maintainer decides (Q-W2-1).
- **ADRs:** 0038 "Erasure of outbox payloads" (at-least-once exception,
  redaction states); 0039 "Contact erasure and export" (server-only, Q-L-01
  rules).

## 9. Open decisions

| ID    | Decision                                                         | DX recommendation | Owner                                                                 |
| ----- | ---------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------- |
| AQ-01 | Redact vs delete outbox rows (OQ-02)                             | redact (§3.3)     | **Accepted** (legal §16.1); marker keeps subject                      |
| AQ-02 | Check-to-send window (§3.3)                                      | accept            | **Accepted with conditions** (legal §16.1)                            |
| AQ-03 | `lifecycle.stageChanged` out of R-01 scope                       | out               | **Accepted** (legal §16.1)                                            |
| AQ-04 | R-06 via server-only `crmEraseContact`                           | yes               | **Accepted**; `"keep"` is a retention exception, never called erasure |
| AQ-05 | `reason: "erasure"` on `contact.deleted` vs a new event (Q-L-05) | optional field    | Maintainer                                                            |
| AQ-06 | Export of records mentioning third parties                       | include whole     | **Accepted**; docs: raw material, deployer reviews                    |
| AQ-07 | Patch vs minor (Q-W2-1); W5–W7 in v0.1.5 or not                  | maintainer        | Maintainer                                                            |

## 10. WP-06 legal review: conditions on this design

Legal reviewed this design (register §16, 2026-12-06): **no new veto**. W1 +
W2 (erasure part) + W3 would lift VETO-LEG-001 if built as designed plus the
items below. Final R-01 wording: register §16.2; §3.3–§3.5 here meet it.

| Item        | Condition                                                                                                                                                                                                                                                                                    | Where                                                                                                       | Package          |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------- |
| AQ-01 / M-2 | Marker keeps `subject { type, id }`                                                                                                                                                                                                                                                          | §3.3                                                                                                        | W1               |
| AQ-02       | No awaited I/O after the pre-send check; outcome discarded, never retried; ADR 0038 and R-02 state the window; test                                                                                                                                                                          | §3.3, §3.6                                                                                                  | W1, W2           |
| AQ-04       | `"keep"` is a documented retention exception (Art. 17(3)(b)/(e)), never called erasure; a hook veto fails the whole call                                                                                                                                                                     | §4                                                                                                          | W5               |
| AQ-06       | Export is raw material; references to other people stay separate fields                                                                                                                                                                                                                      | §5                                                                                                          | W6               |
| M-1         | Export lists recipients per event (webhook id, URL or description, delivery status, `deliveredAt`)                                                                                                                                                                                           | §5                                                                                                          | W6               |
| M-3         | Two more tests: late in-scope event after the final pass; erasure during a fan-out lease                                                                                                                                                                                                     | §3.6                                                                                                        | W1               |
| M-4         | R-02 lists: out-of-scope events incl. `lifecycle.stageChanged`; the AQ-02 window; the residuals, recommending transactional mode; delivered data; G-1 if W5 does not ship; other subjects' text; segment filters and their outbox copies (legal §16.6 conditions 1–2); H-4; linked user kept | docs                                                                                                        | W2               |
| M-5         | The changeset's erasure wording is a named deliverable, reviewed by Legal                                                                                                                                                                                                                    | release material                                                                                            | W1               |
| M-6         | `maxRecords` configurable, with a documented manual fallback                                                                                                                                                                                                                                 | §5                                                                                                          | W6               |
| M-7         | Matrix rows for LEG-010 and LEG-016                                                                                                                                                                                                                                                          | `22` TGAP-34, 35                                                                                            | —                |
| AUD-015-A01 | Missed row fanned out inside the commit window                                                                                                                                                                                                                                               | Attempt-time subject check in the final pre-send check; contact delete before the re-scan; concurrency test | §3.3, §3.4, §3.6 | W1  |
