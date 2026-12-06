# v0.1.5 — Status, decision log, veto registry

## Mission 001 — Full privacy & compliance gap analysis (started 2026-12-05)

Restriction: no major code changes in this mission. Exit criterion: Auditor
has reviewed the consolidated assessment; all vetoes documented.

| #   | Deliverable                        | File                                                     | Owner                           | Status                             |
| --- | ---------------------------------- | -------------------------------------------------------- | ------------------------------- | ---------------------------------- |
| 1   | Project Baseline                   | `00-project-baseline.md`                                 | Orchestrator (+DX verification) | done                               |
| 2   | Data Inventory                     | `20-data-inventory.md`                                   | DX                              | in progress (WP-02)                |
| 3   | Data Flow Map                      | `20-data-inventory.md` § data flows                      | DX                              | in progress (WP-02)                |
| 4   | Legal Applicability Matrix         | `10-legal-assessment.md`                                 | Legal                           | revision (WP-01b: primary sources) |
| 5   | Legal Requirements Matrix          | `10-legal-assessment.md`                                 | Legal                           | revision (WP-01b)                  |
| 6   | Technical Gap Matrix               | `21-technical-gap-analysis.md` / `02-dx-gap-analysis.md` | DX                              | in progress (WP-02)                |
| 7   | Privacy Architecture Proposal      | `30-privacy-architecture.md`                             | DX (WP-04)                      | pending                            |
| 8   | Security Assessment                | `31-security-assessment.md`                              | DX (WP-04), verified by Auditor | pending                            |
| 9   | Risk Register                      | `40-risk-register.md`                                    | Orchestrator                    | pending                            |
| 10  | Prioritized Implementation Roadmap | `41-roadmap-v0.1.5.md` (+ `42-future-backlog.md`)        | Orchestrator                    | pending                            |
| 11  | Independent Audit Report           | `50-audit-report.md`                                     | Auditor (WP-05)                 | pending                            |
| 12  | Decision Log                       | this file                                                | Orchestrator                    | ongoing                            |
| —   | Consolidated assessment            | `60-mission-001-assessment.md`                           | Orchestrator                    | pending                            |

Baseline re-verified for Mission 001: `origin/main` = tag `v0.1.4` = `2533f41`;
branch differs from the tag only under `.coordination/`.

## Phase status

| Phase                             | Status                                                         |
| --------------------------------- | -------------------------------------------------------------- |
| 1 Repository discovery & baseline | done (WP-00)                                                   |
| 2 Legal assessment                | done (WP-01, `10-legal-assessment.md`); pending audit in WP-03 |
| 3 Technical gap analysis          | in progress (WP-02, DX Engineer)                               |
| 4 Requirements review             | pending (WP-03, Auditor + Orchestrator)                        |
| 5 Implementation planning         | pending — **requires maintainer scope approval**               |
| 6–9                               | not started                                                    |

## Decision log

| ID   | Date       | Decision                                                                                                                                                                                                                                                                                                                                   | Rationale                                                                    |
| ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| D-01 | 2026-12-05 | v0.1.5 branch `feature/v0.1.5-privacy-compliance` cut from `v0.1.4` (`2533f41`), not from `next`                                                                                                                                                                                                                                           | `next` holds v0.1.4 integration history; v0.1.4 tag is the released baseline |
| D-02 | 2026-12-05 | Shared context lives in `.coordination/v0.1.5/` (not shipped: `package.json#files`)                                                                                                                                                                                                                                                        | Traceable in git, reviewable in PR                                           |
| D-03 | 2026-12-05 | No tag, publish, version bump or merge to `main` by agents; release is maintainer-dispatched (ADR 0032)                                                                                                                                                                                                                                    | Existing release process                                                     |
| D-05 | 2026-12-05 | DX Engineer pushed WP-02 files directly (brief said no push). Accepted: doc-only, under `.coordination/`. Future briefs keep commits with the Orchestrator                                                                                                                                                                                 | Single committer keeps history linear                                        |
| D-06 | 2026-12-05 | The maintainer's dedicated sessions "Legal & Privacy", "DX Engineer", "Independent Auditor" are the agents of record. Their branches `claude/epic-albattani-anhs4q` (legal) and `claude/dreamy-feynman-pffxz3` (audit round 0) merged into the shared branch. Orchestrator subagent outputs (`10-…`, `20-…`, `21-…`) are supporting inputs | One shared context, no parallel registers                                    |
| D-07 | 2026-12-05 | Canonical registers: legal requirements = `docs/legal/privacy-requirements-v0.1.5.md` (LEG-xxx, R-xx); audit findings = AUD-015-xxx; technical findings to be consolidated by the DX session into one matrix mapped to LEG/R/AUD ids                                                                                                       | Traceability (AUD-015-G01)                                                   |
| D-08 | 2026-12-05 | Supersedes D-05: each specialist session may commit to `feature/v0.1.5-privacy-compliance`, only under `.coordination/`, `docs/legal/`, `tests/audit/`; fetch + merge before push, never force-push, never touch `main`                                                                                                                    | Sessions run in separate containers                                          |
| D-09 | 2026-12-06 | Helper WP-01b (citation re-verification of `10-legal-assessment.md`) stopped by a usage limit, unfinished and unreviewed; not resumed. Superseded by WP-01c in the Legal & Privacy session. `10-legal-assessment.md` stays a supporting input with its own verified/unverified marks                                                       | Avoid two legal registers (D-07)                                             |
| D-04 | 2026-12-05 | Implementation does not start before maintainer approves the v0.1.5 scope (after WP-03)                                                                                                                                                                                                                                                    | "No speculative functionality without approval"                              |

## Veto registry

| ID                       | Owner                                               | Scope                                                                                     | Evidence                                                                                                                                               | Status                                                                                                                                 |
| ------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| VETO-LEG-001             | Legal & Privacy (session "Legal & Privacy")         | `crmDeleteContact` + webhook outbox/deliveries; any compliance claim in release materials | `docs/legal/privacy-requirements-v0.1.5.md` §10; `deleteContact` writes no outbox delete; payloads embed full contact                                  | **ACTIVE — blocks v0.1.5 release** until R-01+R-02+R-03 (or interim: R-02 disclosure + supported procedure + R-03) and review by Legal |
| AUD-015-P01              | Independent Auditor (session "Independent Auditor") | same as above, plus `crmRetryWebhookDelivery` re-sending erased PII                       | `.coordination/v0.1.5-independent-audit.md`; executable evidence `tests/audit/privacy-erasure-evidence.test.ts` (passes on v0.1.4 = defect reproduced) | **CONDITIONAL audit veto** — blocks any erasure/retention/privacy claim until closed per its acceptance criteria                       |
| V-1…V-3 (subagent WP-01) | Legal (supplementary)                               | V-1 = VETO-LEG-001; V-2 = R-03 (claims); V-3 = telemetry / new outbound transmission      | `10-legal-assessment.md`                                                                                                                               | V-1, V-2 merged into the above; **V-3 armed, not triggered**                                                                           |

Code is not blocked for analysis; implementation of the affected scope is
blocked only until the maintainer approves the scope (D-04).

## Open questions (for the maintainer)

| ID        | Question                                                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-L-01…07 | Legal open questions — see `10-legal-assessment.md` (multi-subject activity erasure, export of outbox payloads, AT §1 DSG for legal persons, CRA/PLD status, erasure event name, default retention, server-only vs HTTP for export/erasure) |
| Q-01      | Branch: the session's default branch is `claude/peaceful-davinci-eblfvn`; work is on `feature/v0.1.5-privacy-compliance` as instructed. Confirm.                                                                                            |
