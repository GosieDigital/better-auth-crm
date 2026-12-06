# Mission 001 — Consolidated privacy & compliance assessment (better-auth-crm v0.1.5)

Owner: Orchestrator · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **submitted for audit review
(exit criterion)**

This is an engineering assessment, not legal advice. It makes **no** claim
that better-auth-crm, or any deployment of it, complies with the GDPR, BDSG,
Austrian DSG, Swiss DSG or CCPA/CPRA. It records what the library does today,
which legal requirements it should help deployers meet, the gaps, and the
plan for v0.1.5.

Evidence conventions: **[F]** verified fact (with source) · **[L]** legal
requirement · **[T]** technical finding · **[A]** assumption · **[R]**
recommendation · **[Q]** open question.

## 1. Executive summary

- **[F]** better-auth-crm is an MIT-licensed npm library (Better Auth plugin)
  running on the deployer's own infrastructure. No telemetry; the only
  outbound traffic is webhook delivery to URLs the deployer configures
  (`10-…` F-01…F-03; legal register §1).
- **[L]** The frameworks bind **deployers**, not the maintainer: GDPR (Art. 3),
  BDSG / Austrian DSG as national supplements by location, Swiss DSG by the
  effects doctrine, CCPA/CPRA only above the § 1798.140(d) thresholds
  (revenue USD 26,625,000 from 2025, verified on cppa.ca.gov). The library's
  job is to make compliant operation possible (legal register §3).
- **[T]** The library has strong controls (deny-by-default authorization,
  structural scope isolation, Zod validation, SSRF-hardened signed webhooks,
  encrypted webhook secrets, no PII in errors) but **one critical privacy
  defect**: a deleted contact's full record stays in the webhook outbox and is
  **re-sent** to receivers (manual retry, automatic retry, events queued
  before deletion), and no existing call can remove pending/retrying payloads
  (AUD-015-P01, P08; reproduced by executable tests in `tests/audit/`).
- **Vetoes:** VETO-LEG-001 (Legal, **active**, blocks release) and
  AUD-015-P01 + P08 (Auditor, **active, conditional**) on that defect;
  VETO-LEG-002 (telemetry/new egress) armed, not triggered.
- **[R]** v0.1.5 = Phase A Musts (W1 outbox erasure code, W2 erasure/retention
  docs, W3 claims and egress tests, W4 integrator privacy guide), effort
  **M–L**, no schema migration; Phase B (export, erase-contact, retention
  option, inventory, scope purge) on maintainer approval.
- **Audit status:** round 2 — deliverables accepted (1–3, 5, 6, 9, 10) or
  accepted with findings (7, 8, 12); legal applicability not assessed on the
  merits by mandate; Mission 001 "acceptable on conditions"; **v0.1.5 release
  not approvable** (no implementation yet).

## 2. Verified current state

| Item                                   | Value                                                                                                                                                          | Evidence                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Baseline                               | tag `v0.1.4` = `origin/main` = `2533f41` (verified twice)                                                                                                      | `00-project-baseline.md`, `01-status.md` |
| Release history                        | 0.1.0 … 0.1.4, tags v0.1.1–v0.1.4; Changesets, maintainer-dispatched publish (ADR 0032)                                                                        | `CHANGELOG.md`, `git ls-remote --tags`   |
| v0.1.5 branch                          | `feature/v0.1.5-privacy-compliance` from `2533f41`; differs only in non-shipped files (`.coordination/`, `docs/legal/`, `docs/README.md` link, `tests/audit/`) | `git diff v0.1.4`                        |
| Quality gate                           | lint, typecheck, build pass; tests 2000 passed / 5 skipped (incl. 8 audit evidence tests) on SQLite + memory; `pnpm audit` clean (Auditor)                     | baseline log, audit R2                   |
| Not re-run locally                     | PostgreSQL 16, MySQL, MongoDB jobs (CI only)                                                                                                                   | AUD-015-Q01                              |
| Production code changed in Mission 001 | **none**                                                                                                                                                       | `git diff v0.1.4 -- src` empty           |

## 3. Data inventory (summary; full: `20-data-inventory.md`, 18 models)

| Store                    | Personal data                                                          | On contact delete                                                                 | On Better Auth user delete                    |
| ------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------- |
| `crmContact`             | first/last name, e-mail, phone, job title, description; `linkedUserId` | row deleted                                                                       | references set null; contact kept (by design) |
| `crmNote`                | free text                                                              | cascade-deleted                                                                   | `authorUserId` set null                       |
| `crmActivity` (timeline) | `properties` JSON (tracked data; ids of contacts/users)                | own timeline cascade-deleted; **contact id persists in deal timelines** (TGAP-18) | **user ids persist in JSON** (H-4, TGAP-19)   |
| `crmActivityRecord`      | title, description (free text)                                         | **kept**, link set null (TGAP-09, documented)                                     | owner set null                                |
| `crmAttributeValue`      | app-defined custom values                                              | cascade-deleted                                                                   | —                                             |
| `crmSegment.filter`      | may contain literal e-mails                                            | **kept** (TGAP-21)                                                                | `createdByUserId` set null                    |
| `crmCompany`             | phone (sole traders), description                                      | —                                                                                 | owner set null                                |
| `crmOutbox.payload`      | **full copies** of contact/note/activity records                       | **kept and re-sendable** (P01, P08)                                               | —                                             |
| `crmWebhookDelivery`     | `lastError` sanitized (no PII, tested)                                 | kept with outbox                                                                  | —                                             |
| Tag/deal join tables     | ids only                                                               | cascade                                                                           | —                                             |
| Logs                     | app-thrown errors from hooks/event handlers may be logged (TGAP-24)    | —                                                                                 | —                                             |

## 4. Data flow analysis (full: `20-…` data flows, `30-…` §3)

- **Inbound:** HTTP `/crm/*` endpoints (session + policy), server-only
  `crmTrackActivity` (trusted code).
- **Internal:** services → events → lifecycle hooks / event handlers
  (server-side config) → transactional or best-effort **outbox**.
- **Outbound:** dispatcher → signed HTTPS POST to deployer-configured webhook
  URLs (only egress; the recipients may be in third countries → deployer's
  transfer assessment, R-09). Retries: automatic with back-off, manual via
  `crmRetryWebhookDelivery`.
- **Erasure gap in the flow:** delete removes the source row but not outbox
  copies; pending, retrying and held deliveries still send them (TGAP-01…05).

## 5. Legal requirements (canonical: `docs/legal/privacy-requirements-v0.1.5.md`)

- LEG-001…LEG-016 (transparency, access/portability, erasure, retention,
  transfers, rectification, restriction/objection, minimisation, security,
  breach support, processor terms, identity linking, user-deletion residue,
  communications, special categories, Austrian protection of legal persons).
- Release requirements R-01…R-17. **Musts:** R-01 (outbox erasure, final
  wording §16.2), R-02 (erasure documentation), R-03 (no compliance claims;
  T-CLAIMS spec §9.1), R-13 (integrator privacy guide), R-14 (erasure signal
  to recipients).
- Legal positions (D-10, D-13): export and erase are server-only;
  `contact.deleted` suffices (distinct signal is best practice); multi-subject
  activity records: delete if only link, else redact + detach; export includes
  outbox payload content and recipients; retention periods are not fixed by
  law (maintainer decides).
- **[Q]** Citations of BDSG (current version), TDDDG, TKG-AT, Fedlex
  DSG/DSV and some Cal. Civ. Code sections are **unverified** (`[u]`,
  OQ-08); no veto depends on them.

## 6. Technical gaps (canonical: `22-technical-gap-matrix.md`)

33 findings (TGAP-01…33) + 10 verified controls. By priority:

- **P0:** TGAP-01…07 (outbox erasure, retry, dispatch, other events, outbox
  modes, test inversion, erasure docs), TGAP-08 (no claims guard), TGAP-29
  (privacy guide); audit A01 (attempt-time subject check).
- **P1:** TGAP-09 activity-record erasure, 10 export, 11 retention of failed
  rows, 12 rectification docs, 13 inventory, 14 scope purge, 15 transfer
  docs, 16 egress guard, 27 adapter coverage, 28 erasure cost, 30 erasure
  signal, 31 security split, 32 user references; audit A02 (event
  classification).
- **P2:** TGAP-17…26, 33 (timeline retention, residues, segments, ids-only
  payloads, restriction/consent recipes, logging, e-mail in GET URLs, user
  cleanup robustness, issue templates).

## 7. Critical findings

| ID                    | Finding                                                                                         | Evidence                                                                                                                                                                                   | Impact                                                                          | Sev.   | Prio | Resp.      | Action                            | Related                                  |
| --------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------ | ---- | ---------- | --------------------------------- | ---------------------------------------- |
| AUD-015-P01           | Deleted contact's PII kept in `crmOutbox` and re-sent (manual + automatic retry, queued events) | `src/modules/contacts/service.ts:793-834`, `webhooks/service.ts:394-435`, `dispatcher.ts:231-327`; tests `tests/audit/privacy-erasure-evidence.test.ts`, `privacy-round1-evidence.test.ts` | Erasure incomplete; erased data sent to third parties after an honoured request | High   | P0   | DX         | W1                                | R-01, R-14, LEG-003, VETO-LEG-001, RR-01 |
| AUD-015-P08           | No call removes pending/retrying payloads; prune skips them                                     | `webhooks/maintenance.ts:235-237`; round-1 test                                                                                                                                            | Docs-only remedy impossible (D-11)                                              | High   | P0   | DX         | W1                                | R-01, RR-02                              |
| AUD-015-A01           | Event fanned out inside the erasure commit window sends after erasure                           | `50-…` §R2, `30-…` §3.4                                                                                                                                                                    | W1 as designed would not meet R-01 point 5                                      | Medium | P0   | DX + Legal | attempt-time subject check + test | R-01, RR-27                              |
| AUD-015-D01 / TGAP-07 | Documented erasure contract omits outbox copies                                                 | `docs/architecture/security.md:27-39`                                                                                                                                                      | Integrators believe erasure is complete                                         | Medium | P0   | DX (docs)  | W2 (R-02)                         | RR-05                                    |
| TGAP-05               | Best-effort mode: clean-up not atomic with delete                                               | `30-…` §3.5                                                                                                                                                                                | Partial erasure possible                                                        | Medium | P0   | DX         | W1 second pass, fail on partial   | R-01, RR-03                              |

## 8. Risk assessment (canonical: `40-risk-register.md`, RR-01…28)

- **P0 (7):** RR-01, RR-02, RR-03, RR-04, RR-05, RR-06, RR-27.
- **P1:** RR-07…RR-15, RR-28. **P2:** RR-16…RR-26.
- Residual deployer-side risks (scope resolver trust, DNS rebinding, secret
  rotation, wiring server-only calls to unauthenticated routes) are
  documented treatments, not library fixes.

## 9. Recommended architecture (canonical: `30-privacy-architecture.md`)

- **Shared erasure routine** inside `crmDeleteContact` (and the server-only
  `crmEraseContact`): structurally match in-scope payloads (contact._, note._,
  activity.* about the contact; id-only events out of scope), **redact** them
  keeping `subject {type, id}`, cancel pending/retrying deliveries, take over
  dispatcher leases; fan-out guard, pre-send lease check, **attempt-time
  subject check** (A01); retry of an erased delivery → `409`; in-flight
  requests complete but are never retried.
- **Outbox modes:** transactional = same transaction (recommended in docs);
  best-effort = second pass, success only when complete, failure on partial,
  idempotent.
- **No schema migration**; discovery scan outside the transaction, bounded
  in-transaction work; indexed subject column deferred (BL-01).
- **Server-only** export (`crmExportContactData`, incl. outbox content and
  recipients, configurable `maxRecords`) and erase; HTTP variants deferred
  (BL-11).
- Guards: T-CLAIMS (allowlist per legal §9.1), T-EGRESS (specifier strings).

## 10. Prioritized v0.1.5 roadmap (canonical: `41-roadmap-v0.1.5.md`)

| Phase     | Packages                                                                                                                                                                    | Prio | Effort   | Status                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------- | ---------------------------- |
| A (Musts) | W3 claims + egress tests → W1 outbox erasure (+A01, +M-3 tests) → W2 docs (R-02 contents M-4, R-07, R-09, R-15, R-16) → W4 privacy guide; changeset reviewed by Legal (M-5) | P0   | M–L      | awaiting maintainer approval |
| B         | W5 `crmEraseContact`, W6 export, W7 inventory + CI check, W8 `failedOlderThanSeconds`, W9 scope-purge procedure                                                             | P1   | S–M each | each needs approval          |
| C         | W10 recipes, issue templates                                                                                                                                                | P2   | S        | optional                     |
| Backlog   | BL-01…BL-14 (`42-future-backlog.md`)                                                                                                                                        | —    | —        | not approved                 |

Release gates: VETO-LEG-001 lifted; P01/P08 (and A01) closed by the Auditor
with inverted tests on all CI adapters and both outbox modes; Musts done; CI
green; T-CLAIMS and T-EGRESS pass; accurate changeset.

## 11. Open questions

| ID    | Question                                                                                                                                                                                                         | Owner                              |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| M-01  | Approve scope: Phase A + which of W5–W10 (recommended: + W5, W6, W8)                                                                                                                                             | Maintainer                         |
| M-02  | Patch 0.1.5 vs minor 0.2.0 (additive server-only APIs)                                                                                                                                                           | Maintainer                         |
| M-03  | Retention values (Legal suggests 30 d finished / ≤ 90 d failed)                                                                                                                                                  | Maintainer                         |
| M-04  | Erasure signal: optional `reason: "erasure"` on `contact.deleted` vs new event                                                                                                                                   | Maintainer                         |
| M-05  | Scope conflicts from the DX draft (TECH-003 consent, -004 retention engine, -005 audit table, -006 ids-only payloads) — `22` §3                                                                                  | Maintainer                         |
| Q-01  | Confirm working branch `feature/v0.1.5-privacy-compliance` (session default was `claude/peaceful-davinci-eblfvn`)                                                                                                | Maintainer                         |
| OQ-07 | CRA / Product Liability Directive status of the maintainer                                                                                                                                                       | Owner / counsel                    |
| OQ-08 | Verify `[u]` citations against official texts                                                                                                                                                                    | Legal / counsel                    |
| A02   | Resolved in legal §16.6 (WP-06b): `segment.*` out of R-01 but a documented residue (R-02 procedure, R-13 recommends id/tag-based filters); attribute/tag/company/deal events out                                 | Legal — done, audit to verify      |
| A01   | Resolved in design: `30` §3.3 attempt-time subject check (guarantee) + §3.4 delete-before-re-scan (narrows window); legal §16.2: attempt-time check implemented and A01 concurrency test passes on every adapter | DX + Legal — done, audit to verify |

## 12. Audit status

| Item           | Status                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rounds         | 0, 1 (+3 addenda), 2 complete (`50-audit-report.md`)                                                                                                                                                         |
| Closed         | G01, D03, D04, Q02, P01-registry correction                                                                                                                                                                  |
| Open HIGH      | P01, P08 (conditional veto, active)                                                                                                                                                                          |
| Open MEDIUM    | A01, P03, D01                                                                                                                                                                                                |
| Open LOW       | A02, D02 (until T-CLAIMS runs in CI), D05 (in correction), P02, P04, P05, P06, Q01                                                                                                                           |
| Mission 001    | acceptable on conditions: (1) this document reviewed — **pending**; (2) A01 in 30 (`95b3de1`), 40/41, legal §16.2 (`3b3150e`) — done; (3) D05 items 1 (`8739fd4`), 2 and 4 (`95b3de1`), 3 (`3b3150e`) — done |
| v0.1.5 release | **not approvable** (no implementation)                                                                                                                                                                       |

## 13. Veto registry (summary of `01-status.md`)

| Veto               | Owner               | Status                                                                                     |
| ------------------ | ------------------- | ------------------------------------------------------------------------------------------ |
| VETO-LEG-001       | Legal & Privacy     | **ACTIVE** — blocks release; lift per legal §10 + §16 (M-3, M-4, M-5)                      |
| AUD-015-P01 (+P08) | Independent Auditor | **ACTIVE, conditional** — blocks erasure/retention/privacy claims and release until closed |
| VETO-LEG-002       | Legal & Privacy     | armed, not triggered                                                                       |

No veto has been overridden.

## 14. Recommended next mission

**Mission 002 — v0.1.5 Phase A implementation (veto-lift track)**, after the
maintainer decides M-01…M-05:

1. DX: W3 (T-CLAIMS, T-EGRESS) first, then W1 with A01 and M-3 tests,
   inverting the three audit tests on all CI adapters and both outbox modes.
2. Legal: classify A02 events; review W1 behaviour and the R-02 text; review
   the changeset (M-5).
3. DX: W2 and W4 docs with `[u]` markers and claims-allowlist section.
4. Auditor: close P01/P08/A01 on evidence; full-branch audit; CI evidence on
   PostgreSQL/MySQL/MongoDB (Q01).
5. Orchestrator: traceability R → TGAP → W → commit → test → AUD; release
   readiness decision (no tag or publish by agents; maintainer-dispatched
   release per ADR 0032).
