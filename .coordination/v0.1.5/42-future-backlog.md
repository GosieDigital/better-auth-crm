# Future backlog (out of the proposed v0.1.5 scope)

Owner: DX Engineer (technical items; the Orchestrator owns the final
roadmap, `41-roadmap-v0.1.5.md`) · Date: 2026-12-06.

Items here are **not approved** and not planned. Each lists why it is out of
v0.1.5 and what it would need. Legal future items F-1…F-8 are from
`docs/legal/privacy-requirements-v0.1.5.md` §13.

| ID    | Item                                                                                            | Source                 | Why not v0.1.5                                                      | Needs                                     | Effort |
| ----- | ----------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------- | ----------------------------------------- | ------ |
| BL-01 | Indexed subject column on `crmOutbox` (fast erasure without a scan)                             | 30 §2.3 R-01-C         | Schema migration; R-01-B meets R-01 without one                     | ADR, migration note, legacy-row scan kept | M      |
| BL-02 | Ids-only webhook payload mode                                                                   | TGAP-22, F-4, 30 §6    | Best practice only; second event type variant                       | ADR, type tests                           | M      |
| BL-03 | Timeline pruning `crmPruneTimeline`                                                             | TGAP-17, F-2           | PROD decision (LEG-004); needs an `occurredAt` index or a type scan | ADR, index                                | M      |
| BL-04 | Server-only `crmPurgeScope`                                                                     | TGAP-14, F-3           | 0.1.5 minimum is a documented procedure (R-08)                      | bounded batches, never HTTP               | M      |
| BL-05 | Scrub Better Auth user ids from timeline JSON on user deletion                                  | TGAP-19, F-6, LEG-013  | COND/BP for 0.1.5; rewrites immutable entries                       | ADR exception to timeline immutability    | M      |
| BL-06 | First-class consent and communication-preference records                                        | TGAP-23, F-1, LEG-014  | No library messaging; docs recipe suffices now (§7.2)               | ADR, new optional module, migration       | L      |
| BL-07 | Processing-restriction flag enforced by services                                                | TGAP-23, F-7, LEG-007  | Recipe with attributes + hook veto suffices                         | ADR, every write/list/event path          | L      |
| BL-08 | `sensitive` marker on custom attribute definitions, excluded from webhooks                      | F-5, LEG-015           | BP                                                                  | column on definitions, event filter       | M      |
| BL-09 | Privacy audit log (export, erase, retention runs) that outlives the contact                     | 02 TECH-005            | Not required by any LEG/R item                                      | Legal input on content and retention      | M      |
| BL-10 | Indexes on `actorUserId`, `authorUserId`, `createdByUserId`; retry API `crmClearUserReferences` | TGAP-26                | Robustness, not a privacy requirement                               | additive indexes                          | S      |
| BL-11 | Export over HTTP with `contact:export`                                                          | 30 §3.1 R-05-B, Q-L-07 | Server-only first; catch-all policies would auto-grant it (S-R7)    | permission design note                    | S      |
| BL-12 | Deprecate `email` on `GET /contact/list`                                                        | TGAP-25                | Breaking for HTTP clients                                           | major/minor with deprecation period       | S      |
| BL-13 | `contact.erased` event distinct from `contact.deleted`                                          | Q-L-05                 | Not needed while every delete erases (30 §2.4)                      | only if erase and delete diverge          | S      |
| BL-14 | Threat model, external review, pentest                                                          | F-8, S-R9              | BP, organizational                                                  | owner budget                              | —      |
