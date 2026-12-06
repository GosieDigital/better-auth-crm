# v0.1.5 — Release Readiness Report (Mission 002, deliverable 11)

> **Status:** DRAFT, as of D-96 (2026-12-06). Owner: Orchestrator. It is
> updated at each gate and finalised only on the release-candidate commit.
> This report is not a legal certification, and v0.1.5 makes no claim of
> compliance with any law.

## Verdict

**NOT READY. Release not recommended.**

v0.1.5 must not be released or published without the maintainer's explicit
authorisation (Mission 002). Even with that authorisation, the release would
still be blocked by the items in §1.

## 1. Blocking items

| #   | Item                                                                                                                                     | Owner               | What closes it                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| B-1 | VETO-LEG-001 ACTIVE on condition (4)                                                                                                     | Legal & Privacy     | T-CLAIMS and T-EGRESS pass on the release commit; Legal issues the lift decision                                           |
| B-2 | Seven `PENDING` markers (D-47): Q-03 ×2 (`retention.md:70`, `privacy.md:186`), Q-05 ×4 (three changesets, `erasure.md:299`), ADR-0038 ×1 | Maintainer          | Answers to Q-03, Q-05 and confirmation of ADR 0038; then the marked text is made true or corrected, and Legal re-checks it |
| B-3 | AUD-015-D10 (MEDIUM): doc recipes read at most 100 rows                                                                                  | DX → Auditor        | Fixed in `fd5f304`; Auditor re-audit pending                                                                               |
| B-4 | Re-audit of IMP-11-R1, IMP-09-F2/F3, IMP-12-F1 (D11, D12, D13)                                                                           | Auditor             | Approval in the audit report                                                                                               |
| B-5 | AUD-015-Q01 / D02: evidence on the release commit and in CI                                                                              | Auditor, Maintainer | IMP-14 run on the release commit; CI needs a draft PR (Q-02)                                                               |

## 2. Maintainer decisions needed

| Question                      | Decides                                                                                                                                          | Blocks                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Q-01                          | Confirm that work stays on `feature/v0.1.5-privacy-compliance` (the session default branch differs)                                              | Where the release candidate is cut                    |
| Q-02                          | Whether a draft PR may be opened so CI runs the suite                                                                                            | Q01 / D02 CI evidence                                 |
| Q-03                          | D-18..D-21: patch vs. minor for the `crmDeleteContact` behaviour change, retention values, consent as data, the optional `reason` field (IMP-04) | B-2 (2 markers), AUD-015-P03, IMP-04 `reason`         |
| Q-04                          | Keep the A04-S1 warning for webhooks not subscribed to `contact.deleted`                                                                         | AUD-015-A04; one changeset and an upgrade-note bullet |
| Q-05                          | Whether the library adds an outbox index `(scopeId, createdAt[, id])`                                                                            | B-2 (4 markers: "No migration is needed")             |
| ADR 0038                      | Accept the contact erasure contract (status "Proposed")                                                                                          | B-2 (1 marker)                                        |
| F-14                          | Tag-pinned absolute links in the CHANGELOG                                                                                                       | Non-blocking; release step                            |
| `blank_issues_enabled: false` | Orchestrator ruling (D-87) on the issue config                                                                                                   | Non-blocking; maintainer may revert                   |

## 3. What is done (with evidence)

Packages approved by both reviewers: IMP-01, 02, 03, 05, 06, 07, 08, 09,
10, 12, 13. IMP-04 is partial: latency is tested, and the `reason` field is
blocked on Q-03. IMP-11 is waiting on re-audit. Per-requirement detail:
[`80-requirement-traceability.md`](80-requirement-traceability.md).

Test evidence (Orchestrator's local Docker matrix, IMP-14; see `impl/IMP-14.md`):

| Run | Commit    | PostgreSQL 16            | MySQL 8.4 | MongoDB 7 |
| --- | --------- | ------------------------ | --------- | --------- |
| 13  | `75f9a40` | 2799 passed / 21 skipped | same      | same      |
| 14  | `f25c129` | 2831 / 21                | same      | same      |
| 15  | `1e494c3` | 2861 / 21                | same      | same      |

The 21 skips are the same in every run: 16 are gated on `CRM_PERF`, and 5
were already skipped in v0.1.4. No CI evidence exists yet (Q-02).

## 4. Known limitations shipped in the release text

From `.changeset/upgrade-notes-0-1-5.md`, reviewed by Legal (§28) and the
Auditor (§R22, §R23):

- best-effort outbox mode can leave erased events early after a failure (A08);
- the export scans the scope's whole outbox (O-1 / RR-20);
- recipient history is bounded by retention and webhook deletion (F-11);
- data already delivered to receivers is outside the CRM (A04-M1);
- `crmDeleteContact` keeps the text of activity records.

## 5. Process notes

- Messages between sessions crossed several times. Each submission was
  checked against the tree before it was routed (D-79 caught a missing Legal
  Must).
- IMP-14 run 13 had one invalid first attempt: the Docker daemon was down
  and no tests ran. It was recorded as invalid and repeated (D-82).
- The Orchestrator's own coordination commit `837157d` broke `pnpm lint`
  (formatting); DX fixed it in `45ea36f`. Coordination files are now
  formatted before every commit.
