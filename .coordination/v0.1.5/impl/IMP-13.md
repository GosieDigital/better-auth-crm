# IMP-13: release text (changesets, upgrade notes)

Orchestrator D-72 Task 2. Scope: changesets and upgrade notes only. No
version bump, no tag, no publish. Docs/test-only package (D-24): no
changeset of its own.

## Deliverables

| Item                                 | Where                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-13 second half: split into bullets | `.changeset/contact-delete-erases-webhook-events.md`: lead line plus 10 bullets; the activity-record rules are sub-bullets. The wording Legal reviewed (§18.4 C-1..C-3, §18.5, IMP-05 text) is kept; only the "best-effort" sentences were regrouped under "Outbox modes" and "Failures"                                   |
| F-8 upgrade notes                    | `.changeset/upgrade-notes-0-1-5.md`: `crmDeleteContact` behaviour change (redact + cancel, `contact.deleted` for a contact never received); new error codes; erasure marker for code that reads outbox rows; new server-only APIs and prune option; R11 warning log; transactional recommendation; legacy residue; pruning |
| Known limitations                    | same file: A08 best-effort residue (bullet "Use the transactional outbox mode"), export/erasure scan cost (O-1, RR-20), recipient history bounded by retention (F-11), delivered data outside the CRM (A04-M1, subscription-qualified), `crmDeleteContact` keeps activity-record text (G-1)                                |
| F-9                                  | "No migration is needed." carries `<!-- PENDING: Q-05 -->` and the visible "pending maintainer confirmation" in all three changesets that say it: contact-delete, contact-data-export, upgrade-notes. Not resolved                                                                                                         |
| Citations                            | every bullet links a doc section; the doc sections cite tests (checked by `tests/unit/erasure-contract-docs.test.ts`). The links are checked by the new `tests/unit/changeset-citations.test.ts`                                                                                                                           |
| Other changesets                     | `prune-failed-older-than.md`, `webhook-erasure-subscription-warning.md`: one doc link each appended; wording unchanged                                                                                                                                                                                                     |

## Claim → doc section → test

| Claim                                                         | Doc section                      | Test (cited in that section, or here)                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| redact + cancel in-scope events, keep the rest                | erasure §3                       | `tests/integration/contact-erasure.test.ts` › "T-ERASE-OUTBOX: redacts every in-scope event, cancels pending deliveries, keeps the rest"                                                                                                                                                                                                                                                     |
| in-scope set                                                  | erasure §3                       | `tests/unit/erasure-classification.test.ts` › "matches the legal register §16.6 exactly"                                                                                                                                                                                                                                                                                                     |
| retry refused `409 WEBHOOK_EVENT_ERASED`                      | erasure §3                       | `tests/audit/privacy-erasure-evidence.test.ts` › "redacts a deleted contact's name/email/phone and refuses a retry"                                                                                                                                                                                                                                                                          |
| dispatcher never sends an erased contact's event              | erasure §3, ADR 0038 Decision 2  | `tests/integration/contact-erasure.test.ts` › "M-3 (a): an event written for the contact after the final pass is never sent and is redacted"; › "AQ-02: erasure after the final pre-send check: the outcome is discarded and never retried"                                                                                                                                                  |
| `500 CONTACT_ERASURE_FAILED`, no DB message, repeat completes | erasure §7                       | `tests/integration/contact-erasure.test.ts` › "failure injection: a database error during the erasure is a fixed 500 without PII, and a repeat completes"                                                                                                                                                                                                                                    |
| best-effort failure after pre-check leaves the contact        | erasure outbox modes             | `tests/audit/imp05-activity-erasure-probes.test.ts` › "a 409 RECORD_CONFLICT leaves the contact; a repeated call completes the erasure"                                                                                                                                                                                                                                                      |
| hooks run once on a failed final pass                         | erasure §7                       | `tests/integration/contact-erasure.test.ts` › "H-1 (legal §18.3): a failed final pass still runs afterDelete hooks and in-process handlers, once"                                                                                                                                                                                                                                            |
| recovery after a failed final pass                            | erasure §7                       | `tests/integration/contact-erasure.test.ts` › "(c) completes an erasure whose final pass failed after the contact delete"                                                                                                                                                                                                                                                                    |
| unknown id succeeds, not proof                                | erasure §7                       | `tests/integration/contact-erasure.test.ts` › "§18.5: an id that matches nothing succeeds and says so"                                                                                                                                                                                                                                                                                       |
| server-only, `authorize` not consulted                        | contacts › Completing an erasure | `tests/integration/contact-erasure.test.ts` › "is server-only and does not consult the authorize policy"; `tests/integration/contact-export.test.ts` › "server-only (RR-11): no HTTP route"                                                                                                                                                                                                  |
| activity records: erase / redact / keep, veto, late records   | erasure §6                       | `tests/integration/contact-erasure-activity-records.test.ts` › "default (erase): deletes sole-subject records, redacts and detaches shared ones"; › "a %s veto fails the whole call before anything is written"; › "a record created after the pre-check is erased too, without a before-hook"; › "keep: records stay with their text, detached; their outbox copies are still erased (F-3)" |
| counts 0 for an already deleted contact                       | erasure §6                       | `tests/integration/contact-erasure-activity-records.test.ts` › "recovery after crmDeleteContact: records already detached are not found (documented gap, Q2)"                                                                                                                                                                                                                                |
| `crmDeleteContact` keeps activity-record text                 | erasure §1, §2                   | `tests/audit/privacy-erasure-evidence.test.ts` › "crmDeleteContact documented behaviour (AUD-015-P02): activity records are detached and keep their text"                                                                                                                                                                                                                                    |
| legacy residue                                                | erasure §8                       | `tests/integration/contact-erasure.test.ts` › "(e) legacy residue: redacts a contact deleted before 0.1.5 and records contact.deleted"                                                                                                                                                                                                                                                       |
| warning log, id + event names only                            | erasure §4                       | `tests/integration/webhook-erasure-warning.test.ts` › "warns once with the webhook id and the in-scope event names only"                                                                                                                                                                                                                                                                     |
| recipient history lost on webhook delete                      | erasure §4, privacy §4           | `tests/integration/contact-export.test.ts` › "deleting a webhook deletes its delivery rows: it is no longer listed as a recipient (documented)"                                                                                                                                                                                                                                              |
| export `500 CONTACT_EXPORT_FAILED`                            | contacts › Exporting             | `tests/integration/contact-export.test.ts` › "an unexpected failure is 500 CONTACT_EXPORT_FAILED; nothing of the data or the database message is logged"                                                                                                                                                                                                                                     |
| scan cost (O-1, RR-20)                                        | erasure §9                       | measurement in §9 (one run per row, not a benchmark); no test asserts timing                                                                                                                                                                                                                                                                                                                 |
| prune loop, nothing pruned unless scheduled                   | retention                        | `tests/integration/webhooks.test.ts` › "prunes in bounded batches and reports whether more remain"; › "unset: today's behaviour (failed rows kept without includeFailed)"                                                                                                                                                                                                                    |

## Checks

- `tests/unit/changeset-citations.test.ts` (new): every link in
  `.changeset/*.md` names an existing `docs/` file and, with a fragment, an
  existing heading (GitHub anchor rules); every top-level bullet of the two
  release-text changesets has a link. Mutations: an anchor changed to
  `#8-contacts-deleted` and a bullet's link removed → 2 failures; restored →
  green.
- T-CLAIMS (`tests/unit/claims-guard.test.ts`) scans `.changeset/*.md`:
  passes. The A04-M1 guard in `erasure-contract-docs.test.ts` scans
  `.changeset/*.md`: passes (the receiver sentences say "subscribes").
- One correction found while writing: `500 CONTACT_ERASURE_FAILED` is not
  specific to `"best-effort"` mode (`erasing()` also wraps the discovery
  step that runs before the transaction in both modes,
  `src/modules/contacts/service.ts`), so the upgrade notes name it without
  a mode.

## Open

- Q-05 (index): decides whether "No migration is needed" stays; three
  PENDING markers.
- Q-04: the maintainer may veto the A04-S1 warning; the warning changeset
  and the upgrade-notes bullet go with it.

## R1 (D-76 Legal §28 I-13-M1; D-77 Auditor R22)

- I-13-M1 MUST: upgrade-notes, after the server-only APIs sentence, Legal's
  clause verbatim ("Never expose them on a route …"). SHOULD: the same
  clause in contact-data-export.md and contact-delete-erases-webhook-events.md,
  with "them" → "it" because each names one call.
- R22 (a): upgrade-notes warning bullet adds "Existing webhooks are not
  checked: …" (anchor `#4-receivers` exists; changeset-citations).
- R22 (b): contact-delete "Outbox modes" bullet: "In either mode, the call
  fails with `500 CONTACT_ERASURE_FAILED` …".
- R22 (c): upgrade-notes: the marker is found "inside the same
  `{ json: "…" }` wrapper as every stored payload".
- Links stay relative (F-14).
