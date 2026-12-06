# IMP-18 — ADR 0038 to Accepted (D-100)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **submitted for review**
(Legal and Auditor acceptance of the final text required). Docs only; no
changeset (D-24).

| D-100 / Legal §31.7 item                          | ADR 0038                                                                                                                                                                                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status Accepted, marker removed                   | Status line; `<!-- PENDING: ADR-0038 -->` removed; `docs/adr/README.md` row → Accepted                                                                                                                                                                                          |
| Delete/erase distinction (Q-03 A)                 | Decision 1: `crmDeleteContact` erases stored events but is not a complete erasure (keeps activity-record text); decision 3: `crmEraseContact` is the complete operation                                                                                                         |
| Check-to-send window and erasure precedence       | Decision 2 (unchanged AQ-02 text) plus "after a contact is deleted or erased, its pending events may not be delivered" and `contact.deleted` without earlier events                                                                                                             |
| `reason` semantics, R-31-M1 in substance (Q-03 D) | New decision 6: only `crmEraseContact`; absent elsewhere; absence ≠ data may be kept or no request; Art. 19 duty stays with the controller, field is a help; case 2 (second event, both orders); repeat after pruning (D18); case 3 (unsubscribed receivers); no new event type |
| Index and migration (Q-05)                        | Constraints (no new table, no altered column, MySQL fresh `varchar(191)` side effect, IMP-15-F2); new decision 7 (1.7 migration / MongoDB start / 1.6 by hand; works but not faster before)                                                                                     |
| Q-04 warning                                      | New decision 8: advisory; subscription never changed, request never rejected                                                                                                                                                                                                    |
| Limitations and deployer duties                   | Consequences: full scan also with the index, tie dependence (worded neutrally, pending the D-122 follow-up), duplicate `contact.deleted`, MySQL column; new list of deployer responsibilities with guide links                                                                  |
| Alternatives                                      | Added: `contact.erased` event (rejected, Q-03 D); automatic subscription or rejection (rejected, Q-04)                                                                                                                                                                          |

No compliance claim. Checks: lint 0 (1 pre-existing size warning), default
suite 2939 passed / 21 skipped. Source unchanged since `7cc1611`.

## IMP-18-F1 (Legal §36 R-36-S1, R-36-S2)

Docs only.

- R-36-S1: decision 1 now says "`crmEraseContact` (decision 3) is the
  CRM's complete erasure operation, within the limits stated there";
  decision 3's title is "the CRM's complete erasure operation", followed by
  "It does not reach what decision 5 lists, and with `activityRecords:
  "keep"` it keeps the activity records' text". No other "complete" in the
  ADR names `crmEraseContact`.
- R-36-S2: deployer responsibilities gain "never expose `crmEraseContact`
  or `crmExportContactData` on a route without your own authentication,
  authorization and, for requests from data subjects, identity
  verification", linking privacy guide §4.

Checks: lint 0, unit 1450, default suite 2945 passed / 21 skipped.
