# v0.1.5 — Release Readiness Report (Mission 002, deliverable 11)

> **Status:** DRAFT, as of D-107 (2026-12-06). Owner: Orchestrator. It is
> updated at each gate and finalised only on the release-candidate commit.
> This report is not a legal certification, and v0.1.5 makes no claim of
> compliance with any law.

## Verdict

**NOT READY. Release not recommended.**

The maintainer has authorised a draft PR only (D-100): no merge into `main`,
no v0.1.5 tag, no npm publish, no announcement. Even with authorisation, the
release would still be blocked by the items in §1.

## 1. Blocking items

| #   | Item                                                                                              | Owner               | What closes it                                                                     |
| --- | ------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| B-1 | VETO-LEG-001 ACTIVE on condition (4); Legal also requires the Q-05 "No migration" text resolved   | Legal & Privacy     | T-CLAIMS and T-EGRESS pass on the release commit; Legal issues the lift decision   |
| B-2 | `PENDING` markers (D-47): now to be resolved by implementation per D-100 (IMP-15, IMP-17, IMP-18) | DX → Legal, Auditor | Zero markers; text matches the approved design; Legal and Auditor acceptance       |
| B-3 | ~~AUD-015-D10 (MEDIUM)~~                                                                          | —                   | CLOSED (§R26, D-99)                                                                |
| B-4 | ~~Re-audit of IMP-11-R1, IMP-09-F2/F3, IMP-12-F1~~                                                | —                   | CLOSED: approved (§R26, §R27, D-99)                                                |
| B-5 | AUD-015-Q01 / D02: evidence on the release commit and in CI                                       | Auditor             | CI on PR #41 green on the release commit; IMP-14 run on the release commit         |
| B-6 | IMP-15 outbox index and migrations: the 11 Q-05 evidence items; RR-21 (D-107)                     | DX → Auditor        | Independent review of every item (D-100); maintainer view on RR-21                 |
| B-7 | IMP-04 `reason: "erasure"`; IMP-16 re-enable warning; IMP-18 ADR 0038 Accepted                    | DX → Legal, Auditor | Implementation, tests, Legal acceptance, independent audit (AUD-015-A04 re-review) |
| B-8 | Release authorisation                                                                             | Maintainer          | Explicit authorisation to merge, tag and publish (not given)                       |

## 2. Maintainer decisions (resolved, D-100)

| Question                      | Decision                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| Q-01                          | Release candidate stays on `feature/v0.1.5-privacy-compliance` (base `2533f41`)              |
| Q-02                          | Draft PR approved, never merged: PR #41 (D-101)                                              |
| Q-03 A                        | `crmDeleteContact` change ships as a patch, with the documented delivery consequences        |
| Q-03 B                        | 30 / 90 days as recommended documentation values, not plugin defaults                        |
| Q-03 C                        | No first-class consent storage in v0.1.5 (future backlog BL-06)                              |
| Q-03 D                        | Optional `reason?: "erasure"` on `contact.deleted`, only from `crmEraseContact`              |
| Q-04                          | Keep the warning; add a re-enable warning; advisory only                                     |
| Q-05                          | Add an outbox index; amended to `crmOutbox (scopeId, createdAt)` (D-104); migration required |
| ADR 0038                      | Approved in principle; Accepted once updated                                                 |
| F-14                          | Open, non-blocking release step (tag-pinned links)                                           |
| `blank_issues_enabled: false` | Orchestrator ruling (D-87), not reversed by the maintainer                                   |

## 3. What is done (with evidence)

Packages approved by both reviewers: IMP-01, 02, 03, 05, 06, 07, 08, 09,
10, 11, 12, 13. IMP-04 is partial: latency is tested, and the `reason` field is
unblocked by D-100 and in progress. Per-requirement detail:
[`80-requirement-traceability.md`](80-requirement-traceability.md).

Test evidence (Orchestrator's local Docker matrix, IMP-14; see `impl/IMP-14.md`):

| Run | Commit    | PostgreSQL 16            | MySQL 8.4 | MongoDB 7 |
| --- | --------- | ------------------------ | --------- | --------- |
| 13  | `75f9a40` | 2799 passed / 21 skipped | same      | same      |
| 14  | `f25c129` | 2831 / 21                | same      | same      |
| 15  | `1e494c3` | 2861 / 21                | same      | same      |

The 21 skips are the same in every run: 16 are gated on `CRM_PERF`, and 5
were already skipped in v0.1.4. CI on draft PR #41: first run `47685858535` at `cd3824a` started (D-101).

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
