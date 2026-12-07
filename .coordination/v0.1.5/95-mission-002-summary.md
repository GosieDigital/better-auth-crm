# v0.1.5 — Mission 002 summary: implementation, architecture, Mission 003

> **Status:** as of D-156 (2026-12-07). Owner: Orchestrator. Release
> candidate `5f1773d46131b146788bbb72560c835a1bbc5aa2`. Not a legal
> certification; v0.1.5 makes no claim of compliance with any law. Nothing
> here authorises a merge, tag, publish or announcement.

## 1. Implementation summary

All twenty packages are approved by Legal & Privacy and the Independent
Auditor ([`70-implementation-backlog.md`](70-implementation-backlog.md)).

| Area                     | Packages           | What ships                                                                                                                                                                                                                                          |
| ------------------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Erasure of stored events | IMP-02, 03, 04, 20 | `crmDeleteContact` erases or redacts the contact's stored webhook events; dispatch re-checks the subject before sending; `contact.deleted` in every erasure path; hooks and handlers run after a failure past the delete, also without transactions |
| Server-only DSR calls    | IMP-05, 06         | `crmEraseContact` (completes or repeats an erasure; activity records erased or kept) and `crmExportContactData`                                                                                                                                     |
| Erasure signal           | IMP-04 (Q-03 D)    | Optional `reason?: "erasure"` on `contact.deleted`, only from `crmEraseContact`                                                                                                                                                                     |
| Webhook warnings         | IMP-16 (Q-04)      | Advisory warning when a webhook does not subscribe to `contact.deleted`, also on re-enable; never rejects, never auto-adds                                                                                                                          |
| Retention                | IMP-07             | Additive prune option `failedOlderThanSeconds`; defaults unchanged                                                                                                                                                                                  |
| Outbox index             | IMP-15 (Q-05)      | `crmOutbox (scopeId, createdAt)`; a migration is required (manual on Better Auth 1.6)                                                                                                                                                               |
| Documentation            | IMP-08–13, 17, 18  | Erasure, privacy, retention, scope-purge and upgrading guides; data inventory; ADR 0038 Accepted; six changesets with upgrade notes                                                                                                                 |
| Guards                   | IMP-01, 19         | T-CLAIMS (no compliance claims; "No migration is needed" banned in the newest CHANGELOG section), T-EGRESS                                                                                                                                          |
| Evidence                 | IMP-14             | CI on PG 16, MySQL 8.4, Mongo 7 and Better Auth 1.6.0 to 1.8 beta; local Docker runs 1–16                                                                                                                                                           |

Not shipped, by decision: consent storage (Q-03 C, BL-06), plugin defaults
for retention (Q-03 B), automatic subscription changes (Q-04).

## 2. Architecture update

The proposal in [`30-privacy-architecture.md`](30-privacy-architecture.md)
was written before implementation. As built, the differences that matter:

- **Erasure contract.** ADR 0038 (`docs/adr/0038-contact-erasure-contract.md`)
  is the source of truth for delete versus erase, the check-to-send window,
  erasure precedence over at-least-once delivery and the meaning of `reason`.
- **Failure model.** In transactional outbox mode the delete and the erasure
  of stored events commit together. In best-effort mode they run before and
  after the delete. Any failure after the contact row is gone returns
  `500 CONTACT_ERASURE_FAILED` after running `afterDelete` hooks, and running
  in-process handlers where `contact.deleted` was recorded (IMP-20). A repeat
  call completes the CRM's own erasure and never runs hooks or handlers again.
- **Adapters without transactions** (for example Better Auth 1.6 Kysely
  without `transaction: true`, or custom adapters without transactions):
  `crm()` refuses to start with the transactional outbox on them
  (`src/plugin.ts:198-209`); the deployer must configure `"best-effort"`, and
  the plugin does not switch by itself. The memory adapter does run
  transactions on Better Auth 1.6 and 1.7 (Auditor R43.2, corrected D-159).
  The residual edge is RR-34.
- **Index.** Declared through the plugin schema API. Better Auth 1.6 ignores
  plugin indexes, so it is created by hand there (`docs/guides/upgrading.md`).
- **Architecture docs** updated in place: `docs/architecture/contacts.md`,
  `webhooks.md`, `security.md`, `activities.md`, `query.md`,
  `better-auth-compatibility.md`.

## 3. Residual risks carried into the release

See [`40-risk-register.md`](40-risk-register.md). Those a deployer should
know about: RR-20 (erasure and export cost grows with the retained outbox),
RR-31 (MySQL first migrated by Better Auth 1.6), RR-32 (tie-group reads),
RR-33 (scope ids over 191 characters on MySQL), RR-34 (record-failure edge),
RR-21 (legal citations not verified against official text).

## 4. Mission 003 recommendation

In order of priority:

1. **Release decision (maintainer).** Decide whether to merge PR #41, tag
   v0.1.5 and publish. Before publishing, follow Legal's recommendation:
   counsel review of the [u] citations and Q-L-01…07 (RR-21).
2. **Open maintainer views.** RR-31 (MySQL 1.6 → 1.7 migrations) and D16/RR-33
   (scope-id length) are handled by documentation today; confirm or choose a
   code change.
3. **Performance.** BL-01 (indexed subject column, removes the outbox scan in
   erasure and export, RR-20) and BL-17 (tie groups in memory, RR-32).
4. **Correctness follow-ups.** BL-16 (scope-id validation on MySQL) and BL-18
   (the RR-34 record-failure edge, needs a design that keeps webhook and
   in-process events consistent).
5. **Test infrastructure.** BL-19: cut the per-test database setup cost so
   the 30 s PG/MySQL test timeout can come back down (RR-35).
6. **Security.** RR-26: a threat model and an external review before any
   claim about security posture.

Each item needs maintainer approval before work starts (no speculative
functionality).
