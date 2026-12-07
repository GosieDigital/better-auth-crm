# v0.1.5 — Independent Audit Report, Rounds 1–2 (Mission 001, WP-05 / WP-05b)

- **Auditor:** Independent Security, Privacy & Quality Auditor
- **Date:** 2026-12-06
- **Audited revision:** `feature/v0.1.5-privacy-compliance` at `674718a`.
  It differs from `v0.1.4` (`2533f41`) only in documentation and audit
  tests. **No source change.**
- **Round 2:** 2026-12-06 at `991fa83`; see the section "ROUND 2" (it supersedes round 1 and its addenda where they differ).
- **Round 0:** `.coordination/v0.1.5-independent-audit.md`. Its finding IDs
  are kept.
- **Not yet available at round 1:** `22-technical-gap-matrix.md`,
  `30-privacy-architecture.md`, `31-security-assessment.md`, `40-…`,
  `41-…`, `60-…`. They will be audited in round 2.

## 1. Summary

1. **The documents so far are accurate.** I re-checked the data inventory
   and the technical findings against the code. Every claim I sampled is
   correct, and three were confirmed by running them.
2. **AUD-015-P01 is worse than round 0 showed.** Re-sending erased data
   needs **no operator action**: a delivery that is already retrying sends
   the deleted contact's PII on the next scheduled dispatcher run, and so
   does an event still queued at deletion time.
3. **New, release-path relevant (AUD-015-P08).** VETO-LEG-001 offers an
   interim lift: "a documented server call that removes the payloads". **No
   such call exists in v0.1.4.** `crmPruneWebhookEvents` never deletes
   pending or retrying rows, even with `includeFailed` and
   `olderThanSeconds: 0`. So the interim path also needs a code change.
4. **Traceability is not yet in place (G01 still open).**
   - There are two technical registers: `T-01…T-17` in `21-…` and
     `TECH-001…006` in `02-…`.
   - Neither cites LEG or R IDs, and the legal register cites neither.
   - They disagree on scope: `02-…` proposes a consent table and a
     retention engine; `21-…` recommends documentation only for those
     topics.
5. **R-03 (compliance claims):** verified. No document claims compliance
   or certification. The specified T-CLAIMS test is defective, though
   (D02).
6. **The shared branch fails `pnpm lint`.**
   `.coordination/v0.1.5/10-legal-assessment.md` is not Biome-formatted,
   which breaks rule D-08 (Q02).

**Mission 001 assessment: not yet acceptable.** The conditions are in §7.

## 2. Verdict per deliverable (from `01-status.md`)

| #   | Deliverable                   | Verdict                        | Basis                                                                                                                                                                                                                                                                            |
| --- | ----------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Project Baseline              | **Accepted**                   | I reproduced it independently: same commit, same tags; `pnpm test` gives 72 files, 1992 passed, 5 skipped, 0 failed; typecheck and lint pass at `2533f41`.                                                                                                                       |
| 2   | Data Inventory                | **Accepted with comments**     | All 18 `CRM_MODELS` are covered (`crmCompanyTag` and `crmDealTag` only implicitly). I sampled 12 claims against the code; all are correct. §3.1, §3.2 and the outbox retention claim were confirmed by execution (P05, P06, P01). One refinement: the webhook-delete row (§4.2). |
| 3   | Data Flow Map                 | **Accepted with comments**     | Add the flow "delivery after erasure" (pending or retrying deliveries of a deleted subject), shown by P01-ext.                                                                                                                                                                   |
| 4   | Legal Applicability Matrix    | **Not assessed on the merits** | The auditor makes no binding applicability decision (mandate §7). One time-sensitive citation spot-checked against official and secondary sources: DPF Decision 2023/1795 and appeal C-703/25 P, pending, are correct. The file fails formatting (Q02).                          |
| 5   | Legal Requirements Matrix     | **Accepted with findings**     | R-01…R-12 are testable and map to LEG. Findings D02 (T-CLAIMS test), D03 (R-01 acceptance gaps) and P08 (the interim lift is impossible without code).                                                                                                                           |
| 6   | Technical Gap Matrix          | **Conditional**                | Content verified: T-03, T-04, T-05, T-06, T-09 and T-11 checked in code, and T-03, T-04 and T-05 by execution; the severities match mine. The consolidated, LEG/R-mapped matrix (`22-…`) is missing, and the registers in `02-…` and `21-…` conflict (G01).                      |
| 7   | Privacy Architecture Proposal | **Not submitted**              | Round 2. Input in §5.                                                                                                                                                                                                                                                            |
| 8   | Security Assessment           | **Not submitted**              | Round 2. I will verify it independently, not adopt it.                                                                                                                                                                                                                           |
| 9   | Risk Register                 | **Not submitted**              | —                                                                                                                                                                                                                                                                                |
| 10  | Roadmap                       | **Not submitted**              | —                                                                                                                                                                                                                                                                                |
| 11  | Independent Audit Report      | This document                  | —                                                                                                                                                                                                                                                                                |
| 12  | Decision Log / veto registry  | **Accepted with correction**   | The AUD-015-P01 entry should state the round-1 extension and P08 (§3).                                                                                                                                                                                                           |

## 3. Veto status

| Veto                         | Status                     | Note                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUD-015-P01 (audit)          | **ACTIVE, conditional**    | Unchanged in principle. The registry entry is accurate, but please extend its scope text: "erased PII is re-sent by a manual retry **and automatically** by pending or retrying deliveries; no existing server call removes it (AUD-015-P08)". Also add: if v0.1.5 makes no privacy claim, P01 stays HIGH and must be fixed before the next regular release that ships webhooks. |
| VETO-LEG-001 (legal)         | Active (Legal's authority) | Audit observation for the Legal session, not an override: its interim lift condition (a) cannot be met with v0.1.4 calls (P08). Either an R-01 implementation or a new server-only purge call is needed. Documentation alone is not enough.                                                                                                                                      |
| V-3 (telemetry/new outbound) | Armed, not triggered       | Confirmed: no source change on the branch.                                                                                                                                                                                                                                                                                                                                       |

No new veto is raised in this round.

## 4. Findings register (round 0 + round 1)

| ID          | Sev.     | Status                       | Title                                                                                                          |
| ----------- | -------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| AUD-015-G01 | MEDIUM ↓ | Open (partly addressed)      | Requirement register exists; consolidated LEG/R ↔ T ↔ AUD matrix missing; two conflicting technical registers  |
| AUD-015-P01 | **HIGH** | Open, **extended**, veto     | Erased PII is kept in the outbox and re-sent by a manual retry **or automatically**                            |
| AUD-015-P08 | **HIGH** | New                          | No existing operation removes a pending or retrying event's payload, so VETO-LEG-001's interim path needs code |
| AUD-015-D03 | MEDIUM   | New                          | R-01 acceptance gaps (best-effort mode, retrying and queued deliveries)                                        |
| AUD-015-P03 | MEDIUM   | Open (= T-06, R-07)          | No automatic retention                                                                                         |
| AUD-015-D01 | MEDIUM   | Open (= R-02)                | Erasure contract in `security.md` omits outbox copies                                                          |
| AUD-015-P02 | LOW      | Open (= T-02 / G-1, R-06)    | Activity records survive a contact deletion, unlinked                                                          |
| AUD-015-P04 | LOW      | Open (= T-01, R-05)          | No data-subject export                                                                                         |
| AUD-015-P05 | LOW      | New, confirmed (= T-04)      | Deal timeline keeps a deleted contact's id                                                                     |
| AUD-015-P06 | LOW      | New, confirmed (= T-05, H-4) | Timeline JSON keeps a deleted user's id                                                                        |
| AUD-015-D02 | LOW      | New                          | T-CLAIMS test as specified is defective                                                                        |
| AUD-015-Q01 | LOW      | Open                         | Only SQLite and memory run locally; PostgreSQL, MySQL and MongoDB evidence needed                              |
| AUD-015-D04 | LOW      | Closed (addendum 3)          | Unverified (OQ-08) sources cited without a marker; DSV Art. 18(1) labelled verified                            |
| AUD-015-Q02 | LOW      | Closed (addendum)            | Shared branch fails `pnpm lint` (`10-legal-assessment.md`)                                                     |

### AUD-015-P01 — extension (round 1)

- **Evidence:** `tests/audit/privacy-round1-evidence.test.ts`, the
  "AUD-015-P01 (extended)" tests. Both pass on the baseline.
  1. **Automatic retry.** A delivery fails once, so its status is pending
     with a retry scheduled. The contact is deleted. The next scheduled
     dispatch sends `erika@example.com`. No operator acts.
  2. **Queued event.** `contact.created` is still undispatched when the
     contact is deleted. The first dispatch sends the PII.
- **Impact:** This happens in normal operation, not only on manual retry.
  Severity stays HIGH: the data stays in the same tenant and goes to the
  tenant's own configured receiver. The veto stays conditional.
- **Added acceptance criteria:** the existing ones, plus both scenarios
  inverted on every adapter kind and in both outbox modes.

### AUD-015-P08 — No operation removes a pending or retrying event's payload (HIGH)

- **Requirement:** VETO-LEG-001 §8(a) (interim path), R-01, LEG-003.
- **Evidence:**
  - `src/modules/webhooks/maintenance.ts:235-237`: prune considers only
    `succeeded`, plus `failed` and `canceled` with `includeFailed`.
  - Outbox events with a remaining delivery are kept (`:190-195`).
  - Test "AUD-015-P08": after the contact is deleted, a prune with
    `includeFailed: true, olderThanSeconds: 0` still leaves the email in
    `crmOutbox`.
  - Disabling the webhook cancels the pending deliveries
    (`service.ts:211-226`), and a later prune with `includeFailed` then
    removes them. That is a workaround that stops **all** deliveries of the
    webhook. It is not an erasure procedure.
- **Impact:** A documentation-only interim lift of VETO-LEG-001 would
  describe a procedure that does not work. The release plan must budget for
  code: R-01, or a server-only "purge events of subject X" call.
- **Required action:** The Orchestrator and Legal decide which path. The
  roadmap (`41-…`) must not plan a docs-only lift.
- **Acceptance:** The P08 test is inverted, using the chosen mechanism.

### AUD-015-D03 — R-01 acceptance gaps (MEDIUM)

- R-01 says "deleted or redacted **in the same transaction**". In
  `webhooks.outbox: "best-effort"` mode there is no transaction. R-01 must
  say what is guaranteed there, and T-ERASE-OUTBOX must run in both modes.
- T-ERASE-OUTBOX lists "pending/failed/succeeded". It must also name
  "retrying (pending with a later `nextAttemptAt`)", "queued, not yet fanned
  out", and "held" (the P-15 hold from 0.1.4). Every state of a delivery
  and of an outbox row must be covered.
- Payloads that refer to the contact without being `contact.*` events
  (`note.*`, `activity.*`, `tag.assigned` and `deal.contactLinked` with a
  `contactId`) must be in scope, or explicitly excluded in R-02.
- Concurrency: an erasure that runs while a dispatcher holds a lease on the
  same row. Required: no send after the erasure has committed. Specify what
  happens to an attempt already in flight, at-least-once delivery included.

### AUD-015-D02 — T-CLAIMS test as specified is defective (LOW)

1. The regex in the R-03 table cell contains `|`, which splits the markdown
   table. The cell renders broken (privacy-requirements §9, row R-03).
2. The regex `\b(GDPR|DSGVO|CCPA|DSG)[- ]?(compliant|konform)\b` misses
   "compliant with the GDPR", "GDPR compliance", "ensures compliance" (which
   R-03 forbids by name) and "certified" (forbidden by
   `10-legal-assessment.md:199`).
3. If `docs/` is grepped, the test fails on the legal register itself
   (`docs/legal/privacy-requirements-v0.1.5.md:50` quotes
   `"GDPR-compliant"`). It needs an allowlist of the documents that quote
   the prohibition.

- **Acceptance:** a test whose positive fixtures (forbidden phrases) fail
  it, whose negative fixtures (the register's quotations) pass it, and which
  runs in CI.

### AUD-015-P05, P06 — confirmed by execution (LOW)

- I agree with T-04 and T-05: the data left behind is pseudonymous, and the
  ids no longer resolve.
- Legal must confirm that documentation (R-12) is enough. Evidence: the
  round-1 tests "P05" and "P06".
- P06 shows that the declared FK `ownerUserId` is cleared while the JSON
  copy in `crmActivity.properties` keeps the id.

### AUD-015-G01 — status (MEDIUM, downgraded from HIGH)

Addressed so far: the scope plan (`01-status.md`), the legal register with
LEG and R IDs, and the veto registry. Still required:

- **one** technical register (merge `TECH-xxx` into `T-xx`, or the
  reverse), with a column mapping each item to LEG/R and AUD;
- a mapping from each R to the T items that implement it;
- the scope conflict resolved, by the maintainer under D-04:
  - consent records (TECH-004): does consent history survive erasure? An
    open legal question;
  - the retention engine (TECH-003) versus documentation (T-06 A).

### AUD-015-Q02 — Shared branch fails lint (LOW)

`pnpm lint` reports a Biome format error in
`.coordination/v0.1.5/10-legal-assessment.md`. Any CI run on this branch
fails. The owner (Legal or the Orchestrator) runs
`npx biome format --write` on it. I do not edit another role's deliverable.

## 4.2 Verified claims, including one refuted hypothesis

| Claim                                                 | Source         | Method                      | Result                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | -------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All schema models are inventoried                     | inventory §2   | `CRM_MODELS` vs sections    | 18/18 (two tag join tables implicit)                                                                                                                                                                                                    |
| `crmCompany` has `phone`, `website`, `domain`         | inventory §2.2 | code                        | Correct (`companies/schema.ts:23-42`)                                                                                                                                                                                                   |
| Join tables have no `scopeId`                         | T-09           | code                        | Correct (`tags/schema.ts:28-29`)                                                                                                                                                                                                        |
| `crmListContacts` is `GET` with `email` in the query  | T-11           | code                        | Correct (`contacts/endpoints.ts:92-94`)                                                                                                                                                                                                 |
| Outbox written only when a webhook subscribes         | inventory §3.3 | code (round 0)              | Correct                                                                                                                                                                                                                                 |
| Deal timeline keeps `contactId`                       | §3.1 / T-04    | **execution**               | Correct                                                                                                                                                                                                                                 |
| Timeline keeps deleted user ids                       | §3.2 / T-05    | **execution**               | Correct                                                                                                                                                                                                                                 |
| Pending event delivered after delete                  | T-03           | **execution**               | Correct; also true for retrying deliveries (P01-ext)                                                                                                                                                                                    |
| Logs carry no payloads                                | T-14           | code (round 0)              | Correct for library-generated messages; app-thrown errors are passed through (inventory §2.11, agreed)                                                                                                                                  |
| No compliance or certification claim in docs          | R-03 / F-12    | grep over all `*.md`/`json` | Correct (only prohibitions and quotations)                                                                                                                                                                                              |
| "Webhook delete leaves outbox rows" (inventory §2.10) | inventory      | **execution**               | Correct, but those rows are **removed by a default prune** because no delivery references them any more. My own hypothesis of a further finding was **refuted**; the test now pins the correct behaviour. Suggest adding this to §2.10. |

## 5. Input for deliverables 7 and 8 (round 2 criteria)

The privacy architecture (`30-…`) will be accepted only if:

1. **T-03 option B (scan and match inside the delete transaction):**
   - it states an upper bound on the work done inside the transaction. The
     cost grows with the scope's outbox size, and a long transaction holds
     locks on SQL adapters;
   - it states behaviour against leased or held rows and against a
     concurrent dispatcher (D03);
   - the match is structural (the subject id at known payload paths), not a
     substring match over JSON text.
2. Every new erase, export or purge operation is **server-only**
   (`SERVER_ONLY_METADATA`, C3), confined to its scope (C4), and proven by
   tests: not reachable over HTTP, with no cross-scope effect.
3. An export never includes another subject's data. For example, a note on
   a deal that mentions several contacts: say how that is handled, or record
   it as an open legal question (Q-L-01).
4. Any new outbound transmission is checked against V-3.

The security assessment (`31-…`) must cover, with evidence:

- authorization of every new surface;
- tenant isolation, including the join tables without `scopeId`;
- migration safety on Better Auth 1.6 and 1.7 if any column is added (C7).

I will re-run its tests myself.

## 6. Test evidence (this round)

| Check                                         | Result                                                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `npx vitest run tests/audit` (memory adapter) | 8 passed: round 0 (2) + round 1 (6, including 1 positive verification); type tests clean |
| `npx biome check tests/audit`                 | clean                                                                                    |
| `pnpm lint` on the shared branch              | **fails**: only `10-legal-assessment.md` (Q02)                                           |
| Baseline suite                                | unchanged from round 0 (no source change since): 1992 passed, 5 skipped, 0 failed        |

Authorization and tenant isolation: no source change, so the v0.1.4 suite
(cross-scope and policy tests across all modules) stands as the evidence. A
fresh review is due when a code diff exists.

## 7. What must be true for the Mission 001 assessment to be accepted

1. `22-technical-gap-matrix.md` exists. It is the **single** technical
   register, mapping every T item to LEG/R and AUD, and the scope conflict
   between `02-…` and `21-…` is resolved or marked for a maintainer decision
   (G01).
2. `30-…` and `31-…` are submitted and meet the §5 criteria.
3. The roadmap (`41-…`) plans **code** for the VETO-LEG-001 / P01 lift
   (P08), and carries the D03 acceptance criteria into R-01.
4. R-03's T-CLAIMS specification is corrected (D02).
5. The veto registry wording for P01 is updated (§3).
6. The shared branch passes `pnpm lint` (Q02).
7. A risk register (`40-…`) lists P01/P08 as open until their fixes are
   audited.

I close findings only after reviewing the corrective evidence.

## 8. Addendum: shared branch moved to `031d9b8` during this round

Legal WP-01c and decision D-10 were merged while this report was being
written. I re-checked the affected findings against `031d9b8`:

| Finding           | Re-check                                                                                                                                                                                                                                                                                                                                                                              | Status                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Q02               | `pnpm lint` passes on the merged branch.                                                                                                                                                                                                                                                                                                                                              | **Resolved (verified)**. Closed.         |
| D02               | The R-03 cell no longer breaks the table. The phrase list now includes "certified" and "guarantees compliance" (§14.3). **Still open:** no allowlist. T-CLAIMS over `docs/` would match the register's own quotations (§14.3, line ~50) and the R-13 privacy guide, which must quote the forbidden wording.                                                                           | Partly resolved; stays open (LOW)        |
| D03               | R-01 now covers both outbox modes, manual retry, and payloads embedding contact fields, and inverts the round-0 test. **Still open:** "in the same transaction" has no defined meaning in best-effort mode. Retrying, queued and held states are not named, and in-flight attempts are not addressed. T-ERASE-OUTBOX should also invert the round-1 tests "P01 (extended)" and "P08". | Partly resolved; stays open (MEDIUM)     |
| P08               | The Legal register §0.5 now says the minimum lift is "documentation plus an **erasure path** for outbox payloads". That is consistent with P08. The veto text in §10 still lists the interim "supported procedure", which must be a new call (P08).                                                                                                                                   | Open (HIGH) until the roadmap plans code |
| §3 (P01 registry) | Re-checked at `f65927e`: the AUD-015-P01 (+ P08) row now states the manual and automatic re-send and that any lift needs code; D-11 commits the roadmap to code. Accurate. (Minor omission: the fallback "HIGH even without a privacy claim" is stated only in this report, §3.)                                                                                                      | **Resolved (verified)**                  |

Not re-audited in this addendum: the new requirements R-13…R-17 and
LEG-016, and the legal positions in §15. They will be traced in round 2
against `22-…`. The legal register itself marks TDDDG, the current BDSG
version, TKG-AT and the Fedlex DSG/DSV texts as unverified (OQ-08). I
record this as an open evidence gap, to be closed by the Legal session.

## 9. Addendum 2: verification status of legal sources (OQ-08)

The Orchestrator asked me to check that no deliverable presents an OQ-08
source as verified. The OQ-08 sources are TDDDG, the current BDSG version,
DSG-CH and DSV, TKG-AT, and the UWG texts. I checked at `031d9b8`.

**No deliverable states outright that an OQ-08 source is verified.**
Register §2 marks each one "not verified" or "not fetched", and
`10-legal-assessment.md` uses a V/K legend. Two exceptions, recorded as
**AUD-015-D04 (LOW)**:

1. **DSV is presented as verified.** `10-legal-assessment.md:25` cites
   "DSV Art. 18(1) implements it … (**V**, secondary)". Register §2 lists
   DSV-CH as "Not fetched", and its secondary verification covers only
   DSG-CH Art. 25(7) and Art. 28. Mark DSV Art. 18(1) **K**, or verify it.
2. **Citations carry no per-item status.** Example: the "Legal source"
   fields of VETO-LEG-001 and VETO-LEG-002 (register §10).
   - They cite DSG-CH Art. 6(4), 32(2)(c), 6(2) and 16, and UWG-DE § 5,
     with no "unverified" marker, and §2's blanket caveat is far away.
   - **UWG-DE § 5 is not in the §2 source table at all**, neither as
     verified nor as unverified.
   - The same applies to the LEG-00x "Law" rows: BDSG §§ 34, 35, TKG-AT
     § 174, UWG-DE § 7. Cells in `10-legal-assessment.md` §2 that carry
     neither V nor K are ambiguous under its own legend.

**Impact:** limited. Both vetoes also rest on GDPR and CCPA provisions,
which are not OQ-08 items, so neither veto depends on an unverified
source. The risk is downstream: a reader, or the R-13 privacy guide, may
copy an unmarked citation as settled.

**Acceptance:**

- Every citation of an OQ-08 source in the register, the vetoes,
  `10-legal-assessment.md` and any public guide (R-13) carries an
  "unverified" marker until OQ-08 is closed.
- UWG-DE § 5 is added to §2 with its status.
- DSV Art. 18(1) is re-labelled or verified.

This is a source-discipline check. I make no statement about the legal
substance.

## 10. Addendum 3: re-check of WP-01d and the D04 fixes (`35b8419`)

Verified against the files, not the Orchestrator's summary.

| Finding | Evidence checked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Status                                                                                                                                                                                                                                                                         |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D04     | UWG-DE § 5 is now in register §2, marked unverified (line ~100). `[u]` markers are on the OQ-08 citations, including both vetoes (§10). `10-legal-assessment.md:25` now reads "DSV Art. 18(1) … **K, unverified**".                                                                                                                                                                                                                                                                                                                                                                                   | **Closed (verified)**                                                                                                                                                                                                                                                          |
| D02     | Register §9.1 puts the patterns in a code block (the table is no longer broken) and adds an allowlist (`docs/legal/**` and `claims-allowlist` markers) plus fixtures. **Dry run by the auditor:** the five patterns over the 74 scanned files (README, CHANGELOG, `.changeset`, `docs/**` without `docs/legal/`, `package.json` description and keywords) give **0 hits**. All 6 positive fixtures are caught; "helps you meet GDPR obligations" and "TLS certificate" are not.                                                                                                                       | Spec **resolved**. Stays open (LOW) until the T-CLAIMS test is implemented and runs in CI.                                                                                                                                                                                     |
| D03     | Register §9.2 defines the payloads in scope (contact, note and activity events of the contact). It explicitly excludes id-only events (`deal.contactLinked`, `tag.assigned` and their counterparts, and `contact.deleted`), to be stated in R-02. It names every outbox and delivery state, including held, queued, retrying, leased and canceled. On in-flight attempts: no send may start after the erasure, there is no retry with erased data, and erasure wins over at-least-once. Best-effort mode: success only when complete, failure on a partial run, idempotent, and tested in both modes. | **Legal part resolved.** Open (MEDIUM) for (a) the DX mechanism (`22-`/`30-`), and (b) the R-01 test spec (§9 row), which names only the round-0 test to invert. It must also invert `tests/audit/privacy-round1-evidence.test.ts` "AUD-015-P01 (extended)" and "AUD-015-P08". |
| P08     | VETO-LEG-001 item 7 now says that documentation alone cannot lift the veto, and that the only reduced scope is a new server-only outbox-erasure call meeting R-01; item 8 has the matching lift conditions. Consistent with D-11.                                                                                                                                                                                                                                                                                                                                                                     | **Planning resolved.** Stays open (HIGH) until the code exists and the P08 test is inverted.                                                                                                                                                                                   |

Open findings after this addendum:

- **HIGH:** P01 (veto), P08.
- **MEDIUM:** G01, D03, P03, D01.
- **LOW:** P02, P04, P05, P06, D02, Q01.

## ROUND 2 (WP-05b, 2026-12-06)

The sections from here on are the **round 2** audit at `991fa83`, which
contains every Mission 001 deliverable. Sections 1–10 above are round 1 and
its addenda, kept unchanged as the record. Where they differ, round 2
supersedes them.

## R2.1 Summary

- **Scope audited.** `22-`, `20-` (corrected), `30-`, `31-`, `40-`, `41-`,
  `42-`, and `01-` (status, decisions, vetoes). Outside `.coordination/`,
  the branch still differs from `v0.1.4` in only 4 files (the legal
  register, `docs/README.md` and the two audit tests). **There is no source
  change**, so this round audits analysis and design, not an
  implementation.
- **Method.** I verified each document's factual claims myself:
  - I sampled code citations in `22-` and `31-`: payload paths in
    `events.ts`, `lifecycle.stageChanged`, the dynamic import in the
    transport, `hooks.ts:614`, `outbox.ts` (124 lines), and the deal types.
  - All 15 test files that `22-` and `31-` cite as evidence exist.
  - I ran `pnpm audit` (`31-` lists it as not assessed), the full suite,
    lint and typecheck (§R2.7).
- **Result.** The documents are accurate and now traceable. **G01 is
  closed.** Two new design findings concern the planned erasure
  (A01 MEDIUM, A02 LOW), plus one documentation-accuracy finding (D05
  LOW). Nothing is implemented, so P01 and P08 stay open and the
  conditional veto stays active.
- **Mission 001 assessment: acceptable on conditions** (§R2.6). The
  consolidated assessment `60-mission-001-assessment.md`, which the exit
  criterion names, does not exist yet; I must review it before Mission 001
  closes.
- **v0.1.5 release: not approvable.** There is no implementation.

## R2.2 Verdict per deliverable (1–12)

| #   | Deliverable                     | Verdict                        | Basis                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Project Baseline                | **Accepted**                   | Unchanged since round 1. D05 item 1: a stale sentence in `01-` says the branch differs only under `.coordination/`.                                                                                                                                                                                                                                           |
| 2   | Data Inventory                  | **Accepted**                   | Covers all 18 models. The wrong `outbox.ts` line citations are corrected (`:33-34`, `:86-111`, verified). Round-1 comment still open (LOW, D05): `crmCompanyTag` and `crmDealTag` are only implicit.                                                                                                                                                          |
| 3   | Data Flow Map                   | **Accepted**                   | The post-erasure delivery flow is now covered (TGAP-03; `30-` §3.3).                                                                                                                                                                                                                                                                                          |
| 4   | Legal Applicability Matrix      | **Not assessed on the merits** | Mandate §7: no binding applicability decision by the auditor. Source discipline verified (D04 closed). Status row in `01-` is stale (D05).                                                                                                                                                                                                                    |
| 5   | Legal Requirements Matrix       | **Accepted**                   | R-01…R-17 are testable and mapped to LEG IDs. §9.1 and §9.2 resolve D02 (spec) and the legal part of D03. Event classification is incomplete (A02, pending WP-06).                                                                                                                                                                                            |
| 6   | Technical Gap Matrix (`22-`)    | **Accepted**                   | One register (TGAP-01…33, W1…W10), a supersession map from `02-` and `21-`, R → TGAP → W → test (§3.1), and scope conflicts listed for a maintainer decision (§3). Facts sampled and correct. **Closes G01.**                                                                                                                                                 |
| 7   | Privacy Architecture (`30-`)    | **Accepted with findings**     | Meets round-1 §5 criteria 1–4: bounded in-transaction work (§3.4), lease and best-effort behaviour (§3.3, §3.5), structural matching (§3.2), server-only, scope taken from the loaded row, export excludes other subjects (AQ-06 to Legal), no new egress. Findings A01 (missed-row window) and A02 (unclassified events). AQ-01…AQ-06 depend on Legal WP-06. |
| 8   | Security Assessment (`31-`)     | **Accepted with comments**     | Authorization of every new surface, tenant isolation including the join tables without `scopeId`, and migration safety (no schema change) are covered with evidence. The dependency audit it skipped was run by the auditor: clean. S-R4 understates the leak (D05). A01 is not in its risk list.                                                             |
| 9   | Risk Register (`40-`)           | **Accepted**                   | Every open AUD finding traces to an RR row; P0 ordering matches severity. Add A01 and A02 (§R2.6).                                                                                                                                                                                                                                                            |
| 10  | Roadmap (`41-`)                 | **Accepted**                   | Release gates require P01 and P08 closure through the inverted round-0 and round-1 tests, CI on all adapters, T-CLAIMS and T-EGRESS. No docs-only lift (D-11). Maintainer decisions M-01…M-04 are explicit; nothing speculative is scheduled without approval (D-04).                                                                                         |
| 11  | Independent Audit Report        | This document                  | Status in `01-` still reads "pending" (D05).                                                                                                                                                                                                                                                                                                                  |
| 12  | Decision Log / veto registry    | **Accepted with comments**     | D-11 and D-12 are accurate; the P01/P08 registry row was verified in round 1. Stale status rows (D05).                                                                                                                                                                                                                                                        |
| —   | Consolidated assessment (`60-`) | **Not submitted**              | Required by the Mission 001 exit criterion (§R2.6, condition 1).                                                                                                                                                                                                                                                                                              |

## R2.3 Veto status (round 2)

| Veto                | Status                  | Note                                                                                                                                                                                                                                                                   |
| ------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUD-015-P01 (+ P08) | **ACTIVE, conditional** | Unchanged. There is no implementation. The planning is sound: the roadmap's W1 and release gates 1–2 match the acceptance criteria. Closure needs the code, the inverted P01, P01-extended and P08 tests on every adapter kind in both outbox modes, and A01 resolved. |
| VETO-LEG-001        | Active (Legal)          | Lift condition (d), the best-effort wording, depends on WP-06.                                                                                                                                                                                                         |
| VETO-LEG-002        | Armed, not triggered    | Verified: no source change and no new egress planned (`30-` §8). T-EGRESS must match the **specifier strings** (TGAP-16: the transport uses a dynamic `import(specifier)`, so a static-import check would pass vacuously). `22-` already specifies this.               |
| New audit veto      | **None**                | A01 is a design-stage finding. It becomes release-blocking only if W1 is implemented without resolving it.                                                                                                                                                             |

## R2.4 Findings: round-2 status and new findings

### Status changes

| ID          | Sev.   | Round-2 status                                                     | Evidence                                                                                                                                                                                                                                  |
| ----------- | ------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUD-015-G01 | —      | **Closed (verified)**                                              | `22-` §1–§4: single register, supersession map, R → TGAP → W → test, scope conflicts routed to M-01.                                                                                                                                      |
| AUD-015-D03 | MEDIUM | (b) **resolved**; (a) design **resolved subject to A01** and AQ-02 | `22-` §3.1 and `30-` §3.6 require inverting round-0 P01, round-1 P01-extended and P08 in both modes on every adapter. `30-` §3.3–§3.5 define states, leases and best-effort semantics. The legal R-01 row still names only round-0 (D05). |
| AUD-015-P01 | HIGH   | Open (veto); planning resolved                                     | W1, gates 1–2.                                                                                                                                                                                                                            |
| AUD-015-P08 | HIGH   | Open; planning resolved                                            | W1 (redaction, cancellation, retry guard `409 WEBHOOK_EVENT_ERASED`).                                                                                                                                                                     |
| AUD-015-D01 | MEDIUM | Open; planned W2 (R-02)                                            | —                                                                                                                                                                                                                                         |
| AUD-015-P03 | MEDIUM | Open; planned W2 docs + W8 (needs M-01, M-03)                      | `30-` §6 rejects a silent default flip (Q-L-06); additive `failedOlderThanSeconds`.                                                                                                                                                       |
| AUD-015-D02 | LOW    | Open until T-CLAIMS runs in CI (W3)                                | —                                                                                                                                                                                                                                         |
| AUD-015-P02 | LOW    | Open; W5 if approved (AQ-04 Legal)                                 | —                                                                                                                                                                                                                                         |
| AUD-015-P04 | LOW    | Open; W6 if approved (AQ-06 Legal)                                 | —                                                                                                                                                                                                                                         |
| AUD-015-P05 | LOW    | Open; documented as residue (W2)                                   | —                                                                                                                                                                                                                                         |
| AUD-015-P06 | LOW    | Open; W10 (R-12)                                                   | —                                                                                                                                                                                                                                         |
| AUD-015-Q01 | LOW    | Open; release gate 4 (CI on all adapters)                          | —                                                                                                                                                                                                                                         |

### AUD-015-A01 — The missed-row guard runs only at fan-out, leaving a send-after-erasure window (MEDIUM, design)

- **Requirement:** R-01, legal §9.2 ("no send of erased data may start
  after the erasure has completed"), `30-` §3.4 ("a missed row is never
  sent").
- **Affected design:** `30-` §3.4, "Missed rows" and the fan-out guard;
  `30-` §3.3, dispatcher changes 1–2.
- **Sequence (design analysis; no code exists to run):**
  1. The erasure transaction runs its in-transaction re-scan (§3.4 step
     2a).
  2. A concurrent write W records an in-scope event R about the same
     contact (for example `contact.updated` or `note.created`) and commits
     **after** that re-scan statement and **before** the erasure commits.
     The re-scan cannot see R: under snapshot isolation (MongoDB, MySQL
     `REPEATABLE READ`), or because the statement ran earlier (PostgreSQL
     `READ COMMITTED`).
  3. A dispatcher fans R out **before** the erasure commits. The fan-out
     guard finds the contact still present, so deliveries are created.
  4. The erasure commits. R was never matched, so its payload is not the
     marker and its deliveries are not canceled.
  5. A later attempt passes the marker check (no marker) and the pre-send
     lease check (own lease), then **sends the erased data after the
     erasure completed.** A retrying delivery keeps doing so until it
     succeeds.
- **Precondition likelihood:** low. It needs a concurrent write on the same
  contact and a dispatcher run inside the erasure's commit window. It is
  most plausible on adapters without foreign keys (MongoDB, memory, SQLite
  without FK enforcement), where a `note.created` insert does not conflict
  with the contact delete. This is **not** the AQ-02 / S-R10 window, which
  concerns an attempt already past its pre-send check.
- **Required corrective action (in `30-` before W1 starts), either:**
  - (a) Extend the subject guard to **attempt time**: immediately before
    sending a delivery of an in-scope event, check that the event's contact
    exists (one indexed `findOne`), and apply the §3.3 redaction if it does
    not. Or:
  - (b) Show that the window cannot occur on any supported adapter, for
    example by writing the contact row (delete or version bump) **before**
    the in-transaction re-scan so that concurrent writers serialize, **and**
    covering the adapters without foreign keys.

  Recommendation: (a), as defence in depth, with (b) where it is cheap.
- **Acceptance:** a concurrency test, with fake adapter hooks as in
  `contact-link-outbox.test.ts`, that commits an in-scope event between the
  re-scan and the erasure commit and fans it out in that window. After the
  erasure commits, no send contains the data, and the event is redacted.
  Run on every adapter kind. Add the risk to `31-` §6 and `40-`.

### AUD-015-A02 — Some event types are classified neither in nor out of R-01 scope (LOW; depends on Legal WP-06)

- **Evidence:** `30-` §3.2 and legal §9.2 classify `contact.*`, `note.*`,
  `activity.*`, `deal.contactLinked/Unlinked`, `tag.assigned/unassigned`
  and `lifecycle.stageChanged`. They do not classify:
  - `segment.created/updated`, whose payload includes `filter`
    (`events.ts:126-130`). A filter can hold the erased contact's literal
    email (TGAP-21, inventory §2.9);
  - `attribute.*`;
  - `tag.created/updated`.
- **Assessment:** `30-` proposes a classification test over
  `CRM_EVENT_SOURCES`, so nothing can escape silently, but the decision is
  missing. Segments are the only real question: their stored row is a
  documented residue (R-02), and Legal should say whether the outbox copy
  is treated the same way. A structural match on a contact cannot find an
  email inside a filter, so "in scope" would need a different mechanism.
- **Acceptance:** Legal classifies `segment.*`; `30-` §3.2 lists every
  event type; the classification test passes.

### AUD-015-D05 — Stale or understated statements in the deliverables (LOW)

1. `01-status.md`:
   - The sentence "branch differs from the tag only under `.coordination/`"
     is wrong: `docs/legal/`, `docs/README.md` and `tests/audit/` differ.
   - Deliverables 4 and 5 show "revision (WP-01b)" although Legal is at
     WP-01d.
   - Deliverable 11 shows "pending".
2. `31-` §3 and §6 (S-R4) describe the leak as "re-sent by retry" only.
   They omit the automatic re-send (P01-extended) and P08, which `40-` RR-01
   and RR-02 state correctly.
3. Legal register R-01 row (§9): the test column names only the round-0
   test. `22-` and `30-` carry the full list, but the canonical row should
   reference it.
4. `20-` §2.7: `crmCompanyTag` and `crmDealTag` are still only implicit
   (round-1 comment).

**Acceptance:** each corrected.

### Auditor's correction to round 1

Round 1, §4.2, reported "sampled 12 claims, all correct" for the inventory.
The **substance** of those claims was correct. But the inventory's
`outbox.ts` line citations (`:195-197`, `:255-285`, `:262-266`) pointed past
the end of a 124-line file, and my sample did not check those references.
The DX Engineer found and fixed this (`22-` §5); I verified the fix in this
round. From this round on, I check line references as well as substance.

## R2.5 Security review (round 2)

- **Authorization and tenant isolation.**
  - No source change. The v0.1.4 controls in `22-` TGAP-40…49 are backed
    by tests that exist and pass (§R2.7).
  - The design keeps every new bulk operation server-only.
  - It takes the scope from the loaded contact row, never from input.
  - It reads join tables only after the parent passed its scope check.
  - These are required tests in `30-` §3.6 and §5, and `31-` §1.2.
- **New attack surface introduced by the design.**
  - The HTTP `crmDeleteContact` gains an outbox discovery scan, so its cost
    grows with the scope's retained outbox (S-R8 / RR-20). It is bounded by
    rate limiting and pruning, and must be measured in W1 (TGAP-28).
  - `409 WEBHOOK_EVENT_ERASED` is scope-checked like the retry it guards
    and carries a fixed message. It reveals only that this scope's own
    delivery was erased.
- **Dependencies.** `pnpm audit` and `pnpm audit --prod` at `991fa83`: **no
  known vulnerabilities**. That covers the advisory database only, not a
  supply-chain review.
- **Not assessed (unchanged):** penetration test, threat model (RR-26 /
  BL-14), cryptographic review of the secret derivation, and the Better
  Auth core.

## R2.6 Can the Mission 001 assessment be accepted?

**Yes, conditionally.** The deliverables are accurate, traceable and
evidence-based enough to serve as the Mission 001 assessment and as the
basis for the maintainer's scope decision (M-01…M-04). Acceptance becomes
final when:

1. **`60-mission-001-assessment.md` exists and I have reviewed it.** This
   is the stated exit criterion. It must report:
   - the open findings with their severities as in §R2.4;
   - the active conditional veto;
   - the Legal-dependent items (AQ-01…AQ-06, A02, VETO-LEG-001 (d));
   - that no implementation has been audited.
2. **A01** is added to `30-` §3.4 as a design change, or to `41-` W1 and
   `40-` as an open design item that must be closed before W1 is accepted.
3. **D05** is corrected.
4. **Legal WP-06** outcomes are recorded. Until then, the items that depend
   on them stay open and are not counted as resolved.

This acceptance concerns the **assessment** only. It approves no
implementation and says nothing about v0.1.5 release readiness, which
stays **not approvable**.

## R2.7 Test evidence (round 2, at `991fa83` merged into the audit branch)

| Check                             | Result                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                       | pass                                                                                                                                                    |
| `pnpm typecheck`                  | pass                                                                                                                                                    |
| `pnpm test` (SQLite + memory)     | 74 files, **2000 passed, 5 skipped, 0 failed**, type tests clean. That is the 1992 baseline tests plus 8 audit tests, consistent with no source change. |
| `tests/audit`                     | 8 passed: the defects P01, P01-extended, P02, P05, P06 and P08 still reproduce, plus 1 positive verification                                            |
| `pnpm audit`, `pnpm audit --prod` | no known vulnerabilities                                                                                                                                |
| PostgreSQL, MySQL, MongoDB        | not run by the auditor (Q01)                                                                                                                            |

## R2.8 Findings that depend on Legal WP-06

- A02 (classification of `segment.*`).
- D03(a) residual (AQ-02, the check-to-send window).
- P02 (AQ-04).
- P04 (AQ-06).
- The outbox redaction design choice (AQ-01).
- `lifecycle.stageChanged` out of scope (AQ-03).
- VETO-LEG-001 lift condition (d).

I will re-check these once WP-06 is merged.

## R2.9 Addendum: Legal WP-06 (`ae30aa9`) and D-13 (`105058f`)

WP-06 was merged while round 2 was being written. I re-checked the
WP-06-dependent items (§R2.8) against `docs/legal/privacy-requirements-v0.1.5.md`
§9.2, §15 and §16, `41-` §1.1 and `01-` D-13.

| Item                | WP-06 outcome                                                                                                                                                                                                      | Audit status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AQ-01 redact        | Accepted. Should: the marker keeps `subject {type, id}` (M-2).                                                                                                                                                     | Recorded. M-2 does not conflict with R-01 ("marker holds no personal data"): Legal treats the opaque id as acceptable (§14.2 point 2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| AQ-02 window        | Accepted with conditions (no awaited I/O after the check; outcome discarded; documented; tested).                                                                                                                  | Recorded. Covers only the window **after** a successful pre-send check, so it does not cover A01.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| AQ-03, AQ-04, AQ-06 | Accepted.                                                                                                                                                                                                          | Recorded. P02 → W5 (not needed for the lift). P04 → W6 with M-1 (recipients) and M-6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| AUD-015-D03         | Final R-01 wording §16.2.                                                                                                                                                                                          | **Closed (verified).** Legal part §16.2; acceptance spec `22-` §3.1 and `30-` §3.6, plus M-3. The remaining design gap is tracked only as **A01**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| VETO-LEG-001 (d)    | Done for the design; to be re-checked against the code.                                                                                                                                                            | Recorded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **AUD-015-A01**     | §16.2 point 4 relies on the fan-out guard ("a row missed by step 1 … is never sent"). §16.2 states that "the design in `30` §3.3–§3.5 meets this wording". M-3(a) tests an event written **after** the final pass. | **Open; finding sharpened.** The A01 sequence (a missed row fanned out **before** the erasure commits, then attempted after) breaks §16.2 **point 5**, "no delivery attempt of an in-scope event starts after the call has returned". So, on that point, the design does **not** meet the final R-01 wording. M-3(a) would not detect it: the row must be fanned out inside the commit window. The required action and acceptance in §R2.4 stand. In addition, M-3(a) must include the variant "fanned out before the erasure commits, attempted after". **Legal should correct the "meets this wording" statement, or condition it on A01.** If W1 is implemented without resolving A01, I will treat it as a release-blocking veto finding under P01. |
| **AUD-015-A02**     | WP-06 does not classify `segment.*`, `attribute.*` or `tag.created/updated`.                                                                                                                                       | **Open (LOW).** Still needs a Legal classification of `segment.*`; the R-02 list (M-4) includes stored segment filters but not their outbox copies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| §R2.6 condition 4   | WP-06 recorded in D-13 and `41-` §1.1.                                                                                                                                                                             | **Met.** Conditions 1–3 remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| M-7 (Legal)         | `22-` lacks rows for LEG-010 and LEG-016.                                                                                                                                                                          | Agreed. I verified that `22-` §3.1 maps R-items only and has no LEG-010 or LEG-016 row. Traceability stays closed (G01) because both are documentation-only, but the DX Engineer should add the rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**Updated open findings.**

- **HIGH:** P01 (veto), P08.
- **MEDIUM:** A01, D01, P03.
- **LOW:** A02, D02, D05, P02, P04, P05, P06, Q01.
- **Closed:** G01, D03, D04, Q02.

## R3. Exit-criterion review of `60-mission-001-assessment.md` (WP-05c, `b2e262d`)

Reviewed at `b2e262d`, which contains `60-` (`b615e88`) and the DX WP-04d
revision (`95b3de1`). Production code is unchanged:
`git diff 2533f41 -- src package.json pnpm-lock.yaml` is empty (verified).

### R3.1 Accuracy, evidence and claims discipline of `60-`

- **Accuracy.** I checked every status and figure in §1, §2, §6, §8, §12 and
  §13 against `22-`, `40-`, `41-`, `01-`, this report and the repository:
  test counts, RR-27 and RR-28 present, veto states, the no-source-change
  claim, and the 33 + 10 TGAP rows. They are correct, apart from D06 below.
- **Evidence.** Every [F] item names its source. The [L] items point to the
  canonical legal register. The open citations are marked unverified (§5,
  OQ-08), and no veto depends on them.
- **No compliance claim.** The §9.1 T-CLAIMS patterns run over `60-` give
  **0 hits**. The document states explicitly that it is not legal advice and
  makes no compliance claim. The vetoes are reported as active, and none is
  overridden.

### AUD-015-D06 — Editorial corrections to `60-` (LOW)

1. §11, M-05 swaps the TECH IDs: TECH-003 is the retention engine and
   TECH-004 is consent records (`02-` §4; `22-` §3).
2. §9: Markdown escaping turned `contact.*, note.*` into
   `contact._, note._`. Write them as code spans.
3. §1 calls P01 "one critical privacy defect", and §7 is headed "Critical
   findings". In the audit severity scale, P01 and P08 are **HIGH**, not
   CRITICAL. Use "high-severity".
4. §7: the A01 row has no severity. It should read MEDIUM, with status
   "design resolved (WP-04d), open until implemented".
5. §12 predates WP-04d. A01 is now resolved in `30-`, and D05 items 2 and 4
   are fixed (see R3.2).
6. Minor: §3 says the join tables hold "ids only", but `crmDealContact.role`
   is short free text (`20-` §2.3).

### R3.2 Status of the round-2 conditions (§R2.6)

| Condition                       | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                     | Status                                                                                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. `60-` exists and is reviewed | R3.1                                                                                                                                                                                                                                                                                                                                                                                                                         | **Met.** D06 corrections required (LOW, non-blocking).                                                                                                     |
| 2. A01 in `30-` and `40-`/`41-` | `30-` §3.3 item 2(iii): attempt-time subject check inside the final pre-send check, which redacts and cancels when the contact is gone. §3.4: the contact row is deleted before the in-transaction re-scan, explicitly only _narrowing_ the window, with the attempt-time check as the guarantee. §3.6: a test that fans out inside the commit window on every adapter, in both modes. `31-` S-R12; `40-` RR-27; `41-` §1.2. | **Met (design).** A01 now meets legal §16.2 point 5 by design. **A01 stays open (MEDIUM)** until it is implemented and its test passes, together with P01. |
| 3. D05 corrected                | Item 1 (`01-` branch sentence and status rows), `8739fd4`. Item 2 (`31-` S-R4 now covers the automatic re-send and P08), `95b3de1`. Item 4 (`20-` §2.7 lists `crmCompanyTag` and `crmDealTag`), `95b3de1`. Item 3 (legal R-01 test cell) is not yet changed (Legal WP-06b).                                                                                                                                                  | **Mostly met.** Item 3 is outstanding (LOW).                                                                                                               |
| 4. WP-06 recorded               | D-13                                                                                                                                                                                                                                                                                                                                                                                                                         | Met (§R2.9).                                                                                                                                               |

A02: the DX Engineer classified every remaining event type in `30-` §3.2,
which I verified against `events.ts`. Only `segment.created/updated` remains
for Legal (WP-06b). A02 stays open (LOW).

### R3.3 Verdict

**The Mission 001 assessment is ACCEPTED.** Its findings, vetoes, risks and
roadmap are accurate and evidence-based, and they agree with this audit. No
compliance claim is made. The items still open are LOW and editorial or
Legal-pending (D06; D05 item 3; A02), and they do not change any
conclusion. They carry into Mission 002, and I will verify them at its
first audit.

This acceptance:

- approves **no implementation** (none exists);
- lifts **no veto**: AUD-015-P01 (+ P08) stays **ACTIVE, conditional**, and
  VETO-LEG-001 is Legal's;
- says nothing about release readiness. **v0.1.5 stays NOT APPROVABLE.**

**Open findings.**

- **HIGH:** P01 (veto), P08.
- **MEDIUM:** A01 (design resolved), D01, P03.
- **LOW:** A02, D02, D05 (item 3), D06, P02, P04, P05, P06, Q01.
- **Closed:** G01, D03, D04, Q02.

### R3.4 Re-check of Legal WP-06b and the `60-` update (`3b3150e`, `fe99bff`, `f9d1c12`)

**AUD-015-A02.** I checked legal §16.6 against `CRM_EVENT_SOURCES` in
`src/core/events.ts`, which defines 34 event types. All 34 are classified.

- `contact.created/updated/linked/unlinked` are in scope.
- `note.*` and `activity.*` are in scope when they carry the contact's id.
- The id-only events, the deal, company, tag and attribute events, and
  `lifecycle.stageChanged` are out of scope.
- `segment.*` is "out of R-01, documented residue". Three conditions under
  R-02 / VETO-LEG-001 item 7 cover it: R-02 names the residue, including the
  outbox copies; R-02 gives the update/delete-then-prune procedure; and the
  R-13 guidance recommends filters on ids, tags or attributes.

This is the Legal decision A02 asked for. I make no applicability judgement
on it.

Two of the three acceptance criteria remain:

1. `30-` §3.2 (lines 108-112) still reads "Legal to classify `segment.*`".
   It must cite §16.6. The M-4 row (line 407) must say "segment filters
   **and their outbox copies**".
2. The classification test over `CRM_EVENT_SOURCES` must pass (W1).

**A02 stays open (LOW)** until both are met. The open item is
documentation and test only. No design decision is outstanding.

**AUD-015-D05 item 3.** The legal §9 R-01 row (line 434) now names:

- all three audit tests: round 0 "AUD-015-P01"; round 1 "AUD-015-P01
  (extended)" and "AUD-015-P08";
- T-ERASE-OUTBOX (`30-` §3.6), the M-3 tests and the A01 concurrency test;
- every adapter kind, in both outbox modes.

Items 1, 2 and 4 were verified in R3.2. **D05 is CLOSED.**

**AUD-015-A01 (legal part).** Legal §16.2 point 5 now allows only an
attempt already past its final pre-send check (AQ-02). This matches the
`30-` §3.3 design. **A01 stays open (MEDIUM)** until it is implemented and
its concurrency test passes.

**`60-` after `f9d1c12`.** Rows A01/A02 in §11 and the Mission-001 row in §12
are updated. The D06 items are not yet applied:

- TECH-003/004 are still swapped in M-05.
- §12 still says "2 complete" and "D05 (in correction)".

D06 stays open (LOW, non-blocking). The R3.3 verdict is unchanged.

**Open findings after R3.4.**

| Severity | Findings                                                    |
| -------- | ----------------------------------------------------------- |
| HIGH     | P01 (veto ACTIVE, conditional), P08                         |
| MEDIUM   | A01 (design and legal resolved), D01, P03                   |
| LOW      | A02 (docs and test only), D02, D06, P02, P04, P05, P06, Q01 |
| Closed   | G01, D03, D04, D05, Q02                                     |

**v0.1.5 stays NOT APPROVABLE.**

### R3.5 Re-check of D06 (`d0c9a52`)

I checked `60-` at `d0c9a52` against `22-` and the code.

- **§11 M-05:** TECH-003 is now "retention engine" and TECH-004 is now
  "consent records". This matches `22-` lines 111-112.
- **Event families:** they are proper code spans, for example
  `` `contact.*` `` at line 143.
- **Wording:** there are no "critical" remnants.
- **A01 row:** it carries "Medium (design resolved; open until
  implemented)".
- **§12:** it lists rounds 0–3, D05 as closed, A02 with DX, and Mission 001
  as accepted.
- **`crmDealContact.role`:** it is noted as short free text (line 71).

**AUD-015-D06 is CLOSED.**

| Severity | Open findings                       |
| -------- | ----------------------------------- |
| HIGH     | P01 (veto ACTIVE, conditional), P08 |
| MEDIUM   | A01, D01, P03                       |
| LOW      | A02, D02, P02, P04, P05, P06, Q01   |

**Closed:** G01, D03, D04, D05, D06, Q02.

**v0.1.5 stays NOT APPROVABLE.**

### R3.6 Re-check of A02 (DX WP-04e, `ef1ec36`)

**Verified.**

- `30-` §3.2 now cites legal §16.6. It names the in-scope types correctly:
  `contact.created/updated/linked/unlinked`, plus `note.created/updated`
  and `activity.created/updated/tracked` for the contact. It describes the
  `segment.*` residue, the R-02 procedure and the R-13 recommendation.
- The M-4 row in §10 now says "segment filters and their outbox copies
  (legal §16.6 conditions 1–2)".
- §3.6 specifies the classification test over all 34 types of
  `CRM_EVENT_SOURCES`. The line reference `src/core/events.ts:306` is
  correct. The test fails on an unclassified type and checks each type's
  in/out decision.
- `42-` BL-15 records segment-aware erasure as future work.

**Correction required (trivial).** `30-` §3.2 says "(AUD-015-A02,
closed)". A02 is not closed. Its third acceptance criterion is that the
classification test passes, and that test is not implemented yet (W1).
Only the Auditor closes an AUD finding. The text should say
"classification final; AUD-015-A02 open until the W1 classification test
passes".

**Status.** A02 stays **open (LOW)**. Its documentation criteria are met.
What remains is the W1 classification test and the one-word correction
above. All other findings and the veto are unchanged. **v0.1.5 stays NOT
APPROVABLE.**

## R4. WP-A2: traceability and test-requirement check of `70-implementation-backlog.md` (`c65a24b`)

Mission 002 has started (D-17).

- **D-04 is met for scope only.** The maintainer's Mission 002 brief is the
  basis of D-17. I have not seen it, and I rely on the Orchestrator's record.
- **D-18 to D-21 are not maintainer approvals.** Following the D-23
  correction, they are Orchestrator decisions awaiting maintainer
  confirmation (Q-03).
- **Reversibility.** Until Q-03 is answered, any package whose acceptance
  depends on D-18 to D-21 must stay reversible: the changeset type, the
  documented retention values, the `reason` field and the backlog
  exclusions. I will not treat those choices as approved scope.

`01-status.md` line 23 (phase 5) still says "requires maintainer scope
approval". This is editorial and must be updated.

### R4.1 Traceability of open findings

Every open AUD finding maps to at least one IMP package:

| Finding  | IMP            |
| -------- | -------------- |
| P01      | IMP-02, IMP-03 |
| P08      | IMP-02, IMP-03 |
| A01      | IMP-03         |
| A02      | IMP-04         |
| D01      | IMP-08         |
| D02      | IMP-01         |
| P02      | IMP-05         |
| P03      | IMP-07, IMP-08 |
| P04      | IMP-06         |
| P05, P06 | IMP-08, IMP-12 |
| Q01      | IMP-04, IMP-14 |

**Traceability is complete.** The closing evidence I will accept is set out
in R4.2. Where it is stricter than a package's "Acceptance criteria" cell,
R4.2 governs for closing the AUD finding.

### R4.2 Closing evidence per finding

All of the following hold unless a row says otherwise:

- **Matrix.** Every database-backed test passes on `memory`, `sqlite`,
  `postgres`, `mysql` and `mongodb`. Where the outbox is involved, it also
  passes in both modes (`transactional`, `best-effort`).
- **Evidence file.** `impl/IMP-xx.md` records the command, commit, adapter
  and pass/skip counts. I re-run the same commands (R4.4).
- **Audit tests.** They are inverted in place or renamed. They are never
  deleted, and an assertion is never weakened into a tautology.

| Finding              | Closing evidence required                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P01** (HIGH, veto) | (1) Round-0 "AUD-015-P01" inverted. After `crmDeleteContact`, no `crmOutbox` row in any state contains any of the contact's field values (assert on serialized rows, every field set in the fixture, including custom attribute values and phone). `crmRetryWebhookDelivery` on the redacted event returns `409 WEBHOOK_EVENT_ERASED`, and neither the response body nor the error message contains payload content. (2) Round-1 "P01 (extended)" both cases inverted: the automatic retry and the queued-before-dispatch event send nothing containing the PII, and the transport receives no request for them. (3) The marker keeps `subject {type,id}` and nothing else from the payload. (4) The same tests pass in both modes and on every adapter. (5) D01 is closed (P01 criterion 4). (6) The changeset and upgrade note (IMP-13) describe the behaviour change without a forbidden claim. |
| **P08** (HIGH)       | Round-1 "AUD-015-P08" inverted. A retrying, pending or P-15-held delivery's event is redacted by the erasure itself, not by prune, and its deliveries are `canceled`. A later `prune({ includeFailed: true, olderThanSeconds: 0 })` then removes the row. Neither the redacted row nor a canceled delivery is ever dispatched (transport request count asserted).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **A01** (MEDIUM)     | A deterministic interleaving test, not timing-based: a fan-out or attempt begins, the erasure commits, then the attempt reaches its final pre-send check. The transport is never called with the PII; the event is redacted and the delivery canceled. Code review confirms no awaited I/O between the final pre-send check and the `transport(...)` call (AQ-02). The test runs in both modes on every adapter. The M-3 tests (late in-scope event after the final pass; erasure during a fan-out lease) pass.                                                                                                                                                                                                                                                                                                                                                                                    |
| **A02** (LOW)        | The classification test (IMP-04) derives its list from `Object.keys(CRM_EVENT_SOURCES)` at run time, so a hard-coded copy cannot drift. It fails on an unclassified type (a negative test, or an explicit guard proving that). Its in/out table equals legal §16.6, and it checks the matcher's decision with one sample payload per type.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **D01** (MEDIUM)     | The erasure contract (IMP-08) lists every store from `20-` with its behaviour: contact, attribute values, notes, timeline (deal and contact), activity records, tag and deal links, outbox, deliveries, segments and their outbox copies, and external receivers. Each row cites the test that proves it. I check every citation by running it. T-CLAIMS passes on the result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **D02** (LOW)        | Covered by IMP-01. The extra requirements are in R4.3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **P02** (LOW)        | A `crmEraseContact` test with `"erase"`: an activity record whose only subject is the contact is deleted. A multi-subject record has its free text redacted and the contact detached. Test "AUD-015-P02" is **not** inverted, because `crmDeleteContact` still uses `set null` by design. It is renamed to a documented-behaviour test, and the docs cite it. A `"keep"` test proves the documented retention exception. A hook veto fails the whole call, with no partial erasure (AQ-04).                                                                                                                                                                                                                                                                                                                                                                                                        |
| **P03** (MEDIUM)     | An IMP-07 test: with `failedOlderThanSeconds`, failed deliveries older than the age are removed, together with their outbox rows once nothing references them. Pending and retrying rows and newer failed rows are untouched. Without the option, behaviour is byte-identical to v0.1.4 (the existing prune tests are unchanged). The guide (IMP-08) states the recommended periods (D-19) and cites the test.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **P04** (LOW)        | IMP-06 tests: completeness (R4.3 item 4), truncation (an explicit flag, never silent), isolation (another scope's same e-mail and another contact are absent), server-only (no HTTP route), and an export after erasure (marker only, no PII).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **P05, P06** (LOW)   | These are residues and are not fixed. Tests "AUD-015-P05" and "AUD-015-P06" stay as documented-behaviour tests (renamed, not inverted). The IMP-08 "user-reference footprint" (R-16) cites them, and the IMP-12 H-4 scrub recipe is type-checked. Legal confirms that R-12 and R-16 documentation suffice. I close on that confirmation, not on the code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Q01** (LOW)        | IMP-14 evidence for the final release commit on PostgreSQL 16, MySQL 8.4 and MongoDB 7 (replica set), recorded with counts, **and** my independent re-run (R4.4). CI on the PR is supplementary when the maintainer allows it (Q-02).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### R4.3 Test requirements of the brief: gaps in `70-`

These are amendments to `70-` that DX should target up front. None is a new
finding, but I will not set APPROVED on a package that misses the item for
it.

1. **Matrix includes `memory`** (all packages). §1 lists
   `sqlite,postgres,mysql,mongodb`. The audit tests run on `memory`, and the
   memory adapter has no transactions, so best-effort paths behave
   differently there. Use `matrixKinds()`, or add `memory` explicitly.
2. **T-EGRESS (IMP-01).**
   - `transport.ts:47-48` builds the specifier at run time
     (`` `node:${name}` ``), so a literal-string scan alone would not catch
     the same pattern copied elsewhere.
   - The test must also flag, outside `transport.ts`:
     - any `import(` or `require(` whose argument is not a string literal;
     - bare specifiers (`http`, `https`, `net`, `tls`, `dns`, `dgram`, and
       their `node:` forms);
     - `undici`;
     - `globalThis.fetch` / `fetch(`;
     - `WebSocket`, `XMLHttpRequest`, `EventSource`, `navigator.sendBeacon`;
     - `child_process`.
   - Each pattern needs a positive fixture.
3. **T-CLAIMS scope (IMP-01).** Name the scanned set:
   - `README.md`, `docs/**` (excluding `docs/legal/**`), `CHANGELOG.md`
     and `.changeset/*.md`;
   - the `package.json` `description` and `keywords`;
   - JSDoc in `src/**`, which ships in the `.d.ts` files.

   Use all five §9.1 patterns, with case-insensitive matching and a positive
   fixture for each. The allowlist markers must not nest or span files. The
   test must run in `pnpm test`, and therefore in CI.
4. **Export completeness (IMP-06)** must be derived, not hand-listed. The
   test enumerates every model in the plugin schema whose fields can
   reference a contact, or can hold contact data, as inventoried by IMP-10.
   It fails if one is missing from the export. Order IMP-10 before IMP-06,
   or have IMP-06 consume the inventory.
5. **Authorization (IMP-05, 06 and any new operation).**
   - **Server-only:** the operation is absent from `auth.api` HTTP routing,
     and a request to the would-be path returns 404.
   - **Scope:** called with a `contactId` of another scope (or an unknown
     id), the operation returns not-found and makes **no** side effect
     (outbox, deliveries and records unchanged).
   - **Trusted input:** scope is never taken from a client field.
6. **Lifecycle (IMP-02, 03, 05, 07).** One end-to-end test per mode:
   1. create → event pending;
   2. erase → marker plus canceled deliveries;
   3. retry → `409`;
   4. dispatch → no request;
   5. prune → row gone;
   6. a second erase → idempotent success.

   Best-effort mode also needs failure injection: an adapter error mid-erase
   returns a fixed error code with no PII in the message, and a re-run
   completes (§16.2).
7. **Migration (all packages).** "No schema change" must be evidenced, not
   just asserted:
   - a test or script diffs the plugin schema (`getSchema` / CLI `generate`
     output for each adapter) at the package commit against tag `v0.1.4`,
     with zero differences;
   - the marker fits the existing `payload` column on MySQL.

   If a schema change does become necessary, the §1 stop rule applies, and
   I need a migration test from a v0.1.4 database with data.
8. **Errors and logs (all packages).** The library has no logger in
   `src/`, so the control is the errors. Tests assert that the error codes
   and messages of erase, export, retry and prune contain none of the
   fixture's PII values.
9. **API compatibility (IMP-04, 13).**
   - `pnpm test:types` (`tests/type-tests`) shows that the existing public
     types are unchanged except for additive optional fields.
   - `contact.deleted` without `reason` still type-checks for consumers.
   - `pnpm check:package` (`publint --strict` and `attw`) passes.

### R4.4 Database evidence: my own runs

I can run the databases myself. In my container:

- I started `dockerd` and pulled `postgres:16`, `mysql:8.4` and `mongo:7`
  from `mirror.gcr.io`, because Docker Hub rate-limited the pulls.
- I started them with the exact CI flags from `ci.yml`, including the
  MongoDB `rs0` replica set.

Run at `24faaee` (full suite per adapter): **in progress**. The results follow in §R4.7. I discarded a first run at `c65a24b` because I merged into the tree under test while it was running.

I will re-run the matrix myself on each audit submission. The Orchestrator's
recorded runs are supporting evidence, not a substitute. If my container
loses Docker, I will say so and rely on the recorded runs plus CI, and Q01
stays open until I have an independent run.

### R4.5 Verdict

- `70-` is **traceable and accepted as the Mission 002 plan**, subject to the
  R4.3 amendments. Each amendment must land in `70-` or the package's
  evidence file before that package is submitted.
- The closing evidence in R4.2 is binding for closing AUD findings.
- No veto is lifted. **v0.1.5 stays NOT APPROVABLE.**

### R4.6 Audit of IMP-01 (T-CLAIMS, T-EGRESS; `9146a1e`, verified at `24faaee`)

**Verified.**

- My run of the two guard files gives 76/76 passing.
- Both DX mutation checks fail as intended when I repeat them:
  - a planted `fetch(...)` in `src/core/events.ts`;
  - "GDPR compliant" in `docs/README.md`.
- `pnpm lint` and `pnpm typecheck` pass.
- No `src/` or package change.
- The five §9.1 patterns are verbatim, with `giu` flags.
- The allowlist checks reject unpaired, nested and same-line markers, and
  pairs spanning an ATX heading.
- The positive control on `transport.ts` stops the egress guard from going
  blind without failing.
- The AST approach correctly ignores comments and member names.

**Bypasses.** All 14 cases below are found by neither guard. They are
reproduced in `tests/audit/imp01-guard-bypass.test.ts`, where each case
asserts that no finding is produced.

T-EGRESS (R-10, VETO-LEG-002):

1. `globalThis["fetch"](…)`: element access is not inspected.
2. `const g = globalThis; g.fetch(…)`: an alias of a global object.
3. `process.getBuiltinModule("node:" + n)`: Node ≥ 22.3 loads built-ins
   without `import` or `require`.
4. `import … from "node:child_process"` with `execFileSync("curl", …)`.
5. `eval("fetch")(…)`.
6. `new Function("return fetch")()`.
7. `module.require(n)` with a non-literal argument.
8. `Reflect.get(globalThis, "fe" + "tch")`.

T-CLAIMS (R-03, D02):

9. `[GDPR](https://gdpr.eu) compliant`: a Markdown link, which is a common
   README form.
10. `GDPR<br>compliant`.
11. `GDPR&nbsp;compliant`.
12. `GDPR‑compliant` with U+2011.
13. `GDPR – compliant` with an en dash.
14. An allowlist pair spanning a **setext** heading (`===`), which the
    span check does not recognise.

Scanned-set gaps:

- `SECURITY.md` and `CONTRIBUTING.md` are published, and IMP-12 edits
  `SECURITY.md`, but neither is scanned.
- JSDoc in `src/**` ships in the `.d.ts` files and is not scanned
  (R4.3 item 3).

**Assessment.** No real egress or claim exists today. The repository scans
pass, and my probes are fixtures. These are gaps in a regression guard,
not leaks, so the severity is LOW. But VETO-LEG-002 and R-03 rely on these
guards being the automated control. Items 1, 2, 4 and 9 are ordinary
coding or writing patterns, not adversarial ones, and the fixes are small.

**New finding AUD-015-Q03 (LOW): T-EGRESS misses egress paths.**

- **Requirement:** R-10, VETO-LEG-002.
- **Evidence:** cases 1–8 above.
- **Impact:** a contributor could add network egress outside
  `transport.ts` without the guard failing.
- **Corrective action:** flag, outside `transport.ts`:
  - element access (`[...]`) on `globalThis`, `window`, `self` and
    `global`;
  - any use of those objects other than `X.<name>`, for example aliasing
    one or passing it as an argument. `src/` today uses only
    `globalThis.crypto` and, in `transport.ts`, `globalThis.fetch`;
  - `child_process` (all forms);
  - `process.getBuiltinModule` and `process.binding`;
  - `eval` and `Function` / `new Function`;
  - `.require(` with a non-literal argument on any receiver;
  - `Reflect.get` / `Reflect.apply` whose target is a global object.
- **Re-audit:** each of cases 1–8 becomes a positive fixture in
  `egress-guard.test.ts` and is inverted in the audit test. The repository
  scan still passes.

**AUD-015-D02 (LOW) stays open.**

- **Corrective action:**
  - normalise Markdown links (`[text](url)` and `[text][ref]` → `text`);
  - strip HTML tags;
  - decode `&nbsp;` and numeric entities;
  - map U+00A0, U+2010–U+2015 and U+2212 to a space or `-`, and collapse
    spaces around `-`;
  - detect setext headings in the span check;
  - add `SECURITY.md` and `CONTRIBUTING.md` to the scan;
  - scan JSDoc and comments in `src/**/*.ts`, or show that the build
    strips them from the published `.d.ts` files.
- **Re-audit:**
  - cases 9–14 become positive fixtures and are inverted in the audit
    test;
  - the scanned-set test lists the new files;
  - D02 then closes except for "runs in CI", which needs Q-02 or a CI run
    on the branch.

**R4.3 items 2 and 3** have the same content. They apply to IMP-01 itself.

**IMP-01 verdict: REJECTED.** The fixes are small, and I will re-audit as
soon as they are submitted. I accept these deviations:

- No changeset for a test-only package. Nothing shipped changes, and
  IMP-13 covers the release text.
- `http2` and the HTTP client packages are added to the guard.

My acceptance of the deviations does not depend on D-18.

### R4.7 My database matrix run (AUD-015-Q01 evidence)

I started the databases with the CI flags from `ci.yml`:

- `dockerd` in my container;
- images from `mirror.gcr.io`, because Docker Hub rate-limited the pulls;
- MongoDB as the `rs0` replica set, with the CI WiredTiger option and its
  data on tmpfs. Without tmpfs, MongoDB panicked twice on directory sync
  in this VM (WT_PANIC in `__posix_directory_sync`, exit 14). That is an
  environment fault, not a code fault, so I discarded both of those runs.

Command: `CRM_TEST_ADAPTERS=<adapter> pnpm vitest run`, in a clean worktree
at `24faaee`.

| Adapter                    | Files | Passed | Skipped | Failed | Note                                         |
| -------------------------- | ----- | ------ | ------- | ------ | -------------------------------------------- |
| PostgreSQL 16.16           | 76    | 2076   | 5       | 0      |                                              |
| MySQL 8.4.13               | 76    | 2076   | 5       | 0      |                                              |
| MongoDB 7.0.48 replica set | 76    | 2076   | 5       | 0      | 11,567 inserts, 4,125 committed transactions |

The audit evidence tests are in this run, so P01, P01-extended and P08
reproduce on every database. This independently confirms the
Orchestrator's IMP-14 run 0. **Q01 stays open** until the same holds for
the release commit, with the erasure tests inverted.

### R4.8 Re-audit of IMP-01 (rework `ef41663`)

**Against my criteria (§R4.6):**

- **Audit test inverted in place.** All 14 cases in
  `tests/audit/imp01-guard-bypass.test.ts` now expect a finding. The
  fixtures are unchanged. The setext case counts the span error as a
  finding.
- **Positive fixtures.** Each case is also a positive fixture in
  `egress-guard.test.ts` or `claims-guard.test.ts`.
- **Scanned set.** It now lists `SECURITY.md`, `CONTRIBUTING.md` and the
  comments of `src/**/*.ts` (TypeScript scanner).
- **My mutation checks.** Each of these fails the guard, then is reverted:
  - a JSDoc "GDPR compliant" in `src/core/events.ts` (T-CLAIMS);
  - `globalThis["fetch"]` in `src/core/events.ts` (T-EGRESS);
  - "GDPR compliant" in `SECURITY.md` (T-CLAIMS).
- **Runs at `ef41663`:**
  - guard and audit files: 130/130;
  - `pnpm lint` and `pnpm typecheck`: pass;
  - full suite (SQLite and memory): 79 files, 2217 passed, 5 skipped.

**Second-round probes.** I ran fresh cases, not the ones the rework
targeted, to check for overfitting.

Caught:

- destructuring from `globalThis`;
- `self?.fetch`;
- `GDPR-<em>compliant</em>`;
- "fully **erased**" wrapped over two lines.

Not caught:

- the `Function` constructor through `.constructor` (sync or async);
- an alias of `process`, or `globalThis.process.getBuiltinModule`;
- `import("data:text/javascript,…")`;
- `node:vm` and `node:worker_threads` with `eval: true`;
- text inside an HTML comment between "GDPR" and "compliant";
- `{@link GDPR} compliant`.

All of these are deliberate obfuscation. They are not patterns a
contributor writes by accident. A static scan cannot be complete against
them, and code review stays part of the R-10 control.

**Recommendations (non-blocking, cheap).**

- Add `vm` and `worker_threads` to the module list.
- Flag `data:` and `blob:` specifiers in `import()`.
- Flag identifiers aliasing `process`.
- Drop HTML comment content rather than only the delimiters.
- State in `impl/IMP-01.md` known limitations that T-EGRESS is a
  regression guard, not a sandbox.

**Verdicts.**

- **AUD-015-Q03 is CLOSED.** All of its re-audit criteria are met.
- **AUD-015-D02** is met except "runs in CI". It stays open (LOW) only
  until T-CLAIMS runs in CI on the branch (Q-02).
- **IMP-01: APPROVED.** The approval covers the test-only package at
  `ef41663`.

This approval lifts no veto. VETO-LEG-002 is Legal's.

## R5. Audit of IMP-02+03 (erasure routine and dispatch guards; `5fb4a57`, src = `d103453`)

Scope (D-26): `src/core/erasure.ts`, `src/modules/webhooks/erasure.ts`,
`dispatcher.ts` guards, retry `409`, `deleteContact`, server-only
`crmEraseContact` (D-27 recovery path), the classification test and the
schema baseline. Evidence file: `impl/IMP-02.md`.

### R5.1 Code review

- **Matcher.** One structural path per type:
  - `contact.id` for `contact.created/updated/linked/unlinked`;
  - `note.contactId`;
  - `activity.contactId`.

  I checked these against the payload types in `events.ts:60-109`. Every
  in-scope payload carries the contact at exactly that path, and none
  carries a second contact. The marker is
  `{erased:true, subject:{type:"contact", id}}` (AQ-01). `satisfies
  Record<CrmEventName, …>` turns an unclassified event into a build error.
- **Routine.** The order of steps:
  1. `discover` runs outside the transaction (keyset scan per scope; ties
     on `createdAt` are broken by id in `findCrmPage`, which my 250-row
     probe confirms).
  2. In best-effort mode, the discovered rows are redacted before the
     delete.
  3. Inside the delete transaction, the contact row is deleted and
     `contact.deleted` recorded, **then** the rows since `T0 − leaseMs` are
     re-scanned and redacted (A01 (b)).
  4. In best-effort mode, a final pass runs after the commit.

  Every write is scoped by `scopeId`, and redaction takes over leases with
  a fresh `lockToken`. Only `pending` deliveries are canceled. Delivery
  rows stay, as the Art. 19 record. A step failure becomes the fixed
  `500 CONTACT_ERASURE_FAILED`, and the log line carries only the error
  class and a sanitised code.
- **Contact deletion sites.** `deleteContact` is the only path that
  deletes a contact. The other `trx.delete` on contacts
  (`service.ts:366`) is the P-15 undo of a failed create, which also
  discards its held outbox rows. No schema cascades into contacts: they
  only reference `user` and `company`, both with `set null`.
- **Dispatcher.**
  - The fan-out guard runs after the claim and **before** the subscription
    filter, so a gone subject is redacted even when nothing subscribes.
  - The attempt path checks, in this order: (1) the marker; (2) after the
    request is built and the secrets decrypted, that the subject exists;
    (3) that the lease is still held and the delivery still `pending`.
    Then it sends.
  - Step (3) is an awaited read after step (2). This is sound: an erasure
    takes over the delivery's `lockToken` and cancels it in the same unit
    as the contact delete (the transaction, or in best-effort mode the
    pre-delete redaction), so an erasure committing between (2) and (3)
    is seen by (3). Nothing is awaited between (3) and the `transport(...)`
    call (AQ-02).
- **Retry.** An erased event returns `409 WEBHOOK_EVENT_ERASED`. An
  erasure that commits after this check is caught by the attempt-time
  check.
- **No schema change.** I ran `impl/schema-diff.sh` myself. The plugin
  schema of `v0.1.4` and of the tree are identical (SHA-256 `468d5ddb…`
  for both), and the committed fixture equals the regenerated `v0.1.4`
  schema.
- **Changeset wording.** It matches the code. The final wording is Legal's
  under M-5.

### R5.2 Independent tests

I wrote `tests/audit/imp02-erasure-probes.test.ts`: 4 probes for every
adapter kind and both modes.

1. **Pagination ties.** 250 in-scope rows share one `createdAt`, and
   `crmDeleteContact` erases them all.
2. **Legacy residue.** A dead letter of a contact deleted the v0.1.4 way
   (contact row only) is retried: nothing with PII is sent, and the row is
   redacted.
3. **Recovery, Q2.** A pending PII row written after `crmEraseContact`
   returned is redacted by the dispatcher and never sent.
4. **Recovery, Q1.** An id that never existed returns `success` and emits a
   delivered `contact.deleted`.

**Mutation check.** I made `subjectState` always return `"live"`. Probes 2
and 3 then fail on every kind and mode (8 of 16 runs). So the probes do
exercise the dispatcher guard. I reverted the mutation.

**Database matrix.** I ran it myself at `5fb4a57` with `impl`-equivalent
CI flags. The data directories are on tmpfs (R4.7). The command is
`CRM_TEST_ADAPTERS=<adapter> pnpm vitest run`.

| Adapter                    | Files | Passed | Skipped | Failed | Probes (`imp02-erasure-probes`) |
| -------------------------- | ----- | ------ | ------- | ------ | ------------------------------- |
| SQLite + memory (default)  | 80    | 2250   | 5       | 0      | 16/16                           |
| PostgreSQL 16.16           | 80    | 2250   | 5       | 0      | 16/16                           |
| MySQL 8.4.13               | 80    | 2250   | 5       | 0      | 16/16                           |
| MongoDB 7.0.48 replica set | 80    | 2250   | 5       | 0      | 16/16                           |

- MongoDB recorded 12,236 inserts and 4,441 committed transactions.
- The skip count is the pre-existing 5 on every adapter. So the
  transactional-mode erasure tests, and my probes, ran on every database,
  not only best-effort mode.
- The inverted audit tests (P01, P01-extended ×2, P08) pass on every
  adapter.

### R5.3 The Orchestrator's three questions

**(1) Recovery records `contact.deleted` for an id that never existed in
the scope.**

- **Confirmed** by probe 4.
- No confidentiality impact. The call is server-only and trusted, nothing
  is read from another scope, and receivers holding no such id do nothing.
- The cost is a false erasure signal, for example from a typo. Without a
  contact row the library cannot tell "never existed" from "deleted, and
  its history pruned", and legal §17.6 (e) forbids a _missing_ signal. So
  emitting is the safe side.
- Whether that trade-off is acceptable is Legal's decision. **No finding.**
- **Recommendation:** add an additive `erasedEvents: number` to the
  response, so the caller can see that nothing matched, and document the
  unknown-id behaviour in IMP-08.

**(2) In transactional mode, the recovery path redacts outside a
transaction.**

- **Acceptable.** No contact row exists, so no transaction could serialize
  writers against it.
- A row committed after `discover` is either `pending`, and caught by the
  fan-out guard (probe 3), or reached only through fan-out, which runs the
  same guard. Each chunk is idempotent, and a failure is a fixed `500`
  that a repeat completes (DX test (f)).
- **Recommendation (non-blocking):** run the same final re-scan
  `since T0 − leaseMs` as best-effort mode, so a late row does not keep PII
  in storage until the dispatcher next runs.

**(3) `eraseContact` swallows `CONTACT_NOT_FOUND` from a concurrent delete.**

- **Acceptable**, and it falls into the recovery path, which is correct
  when the contact is gone.
- The residual case is a `CONTACT_NOT_FOUND` raised while the contact
  still exists, for example by a `beforeDelete` hook that throws that
  code. The recovery would then redact a live contact's events and emit
  `contact.deleted` for it.
- **Recommendation (LOW, non-blocking):** after catching, re-read the
  contact in the scope and rethrow if it exists. This is one indexed read.

### R5.4 Minor

- The header comment of `tests/integration/contact-erasure.test.ts` says
  transactional mode is skipped on non-atomic kinds "(… memory adapter do
  not …)". On memory and SQLite both modes ran (77 and 103 verbose lines;
  0 skipped).
- On the database adapters, the skip count is the pre-existing 5 (R5.2), so
  no erasure test is skipped. The comment is stale: editorial.

### R5.5 Legal §18 H-1 (reported during this audit)

I confirm H-1 from the code at `d103453`.

- In `deleteContact`, a failing best-effort `finalPass()` throws through
  `erasing` before `runCrmAfterHooks(… "afterDelete" …)` and before
  `events.emit()`.
- `eraseContact` calls `emit()` only when it records a new
  `contact.deleted`.
- So after a final-pass failure followed by a recovery, the outbox holds
  `contact.deleted`, and webhook receivers get it. But in-process
  `CrmEventHandlers` and `afterDelete` hooks are never told.

This is Legal's finding (R-14 signal). I record no separate AUD id.

**Re-audit requires a test:** after a final-pass failure and a recovery,
the in-process handler receives `contact.deleted` at least once on every
kind. A duplicate is acceptable, a missing one is not.

### R5.6 Interim verdict (`5fb4a57`; binding verdict on the IMP-02-R1 resubmission)

**No package verdict yet.** A rework (IMP-02-R1: H-1, H-2, C-1…C-3) has
been announced. My binding verdict will be on that commit.

What the evidence at `5fb4a57` shows:

| Finding              | Status at `5fb4a57`                                                                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P01** (HIGH, veto) | R4.2 criteria (1)–(4) are **met in code and tests on every adapter and in both modes**. Criteria (5), D01 closed (IMP-08), and (6), the changeset and upgrade note (IMP-13 / Legal M-5 and C-1…C-3), are outstanding. **Open; the veto stays ACTIVE.** |
| **P08** (HIGH)       | Criteria met: the inverted test passes, deliveries in any pending state are canceled by the erasure, and nothing is ever dispatched (probes 2 and 3). **To be closed on the R1 commit** once the matrix is repeated.                                   |
| **A01** (MEDIUM)     | Criteria met: the deterministic interleaving test, M-3 (a)/(b), the AQ-02 window test and code review (R5.1). **To be closed on the R1 commit.**                                                                                                       |
| **A02** (LOW)        | Criteria met: the classification test derives its list from `Object.keys(CRM_EVENT_SOURCES)`, `satisfies` fails the build on an unclassified type, and the table equals legal §16.6. **To be closed on the R1 commit.**                                |
| **Q01** (LOW)        | My independent run on PostgreSQL, MySQL and MongoDB exists for this commit. **Open until the release commit.**                                                                                                                                         |

**R1 must keep the following, or I will not close the findings above:**

- `src/core/erasure.ts` and the redaction routine unchanged, or each
  change covered by a test;
- the inverted audit tests and `imp02-erasure-probes` passing;
- the R5.3 recommendations, which are welcome but not required.

## R6. Binding audit of IMP-02+03 after IMP-02-R1 (`e6d700f`, code `c0c4576`)

R1 supersedes `5fb4a57`. R5.1 to R5.4 still apply, because the erasure
routine, matcher and dispatcher are unchanged. The only change to
`webhooks/erasure.ts` is that it now tracks the ids it has redacted
(`erasedCount`).

### R6.1 Review of the R1 changes

- **H-1 fix (`deleteContactErasing`).** A failed best-effort final pass is
  caught. `afterDelete` hooks run (an error from one is logged by class
  name only), then `events.emit()`, then `CONTACT_ERASURE_FAILED` is
  rethrown.
  - DX tests "H-1 … once" and "H-1: a throwing afterDelete hook …" check
    the order (hook, then event), that recovery does not notify a second
    time, and that the hook's PII-bearing message stays hidden.
  - This meets my R5.5 criterion.
- **Orchestrator question (1): can `emit()` throw and replace the
  error?** No. `emitCrmEvent` and `emitCrmAccessEvent`
  (`core/events.ts:354-398`) catch handler errors, and failures of the
  logger itself. The original `CONTACT_ERASURE_FAILED` always reaches the
  caller.
- **Orchestrator question (2): is `deletedEventRecorded` accurate?** It is
  not. `enqueueCrmOutboxEvent` (`webhooks/outbox.ts:93-104`) writes a row
  only when an enabled webhook in the scope subscribes to the event.
  - The live path sets `deletedEventRecorded = webhooks !== undefined`, and
    the recovery path sets it to `!recorded`.
  - When no webhook subscribes to `contact.deleted`, both report `true`,
    yet the outbox holds nothing.
  - Because recovery decides "already recorded" from the outbox, every
    repeat call emits `contact.deleted` to in-process handlers again.
  - Reproduced: see AUD-015-A03 below.
- **Orchestrator question (3): `eventsErased` counts earlier erasures.**
  Confirmed, and documented in `CrmEraseContactResult`. It counts the ids
  passed to the redaction, so a row pruned between discovery and redaction
  is counted although no row was updated. This is negligible, but the
  JSDoc should say "matched", not "hold the marker".
- **R5.3 recommendations** (final re-scan in recovery; re-check the
  contact before falling through on `CONTACT_NOT_FOUND`) were not adopted.
  They stay non-blocking.

### R6.2 New findings

**AUD-015-A03 (LOW): `crmEraseContact` result misreports `contact.deleted`
recording.**

- **Requirement:** legal §18.5 (the result says what was found), R-14.
- **Affected code:** `src/modules/contacts/service.ts`, `eraseContact`
  (live path and recovery path).
- **Evidence:** in `tests/audit/imp02-erasure-probes.test.ts`, "AUD-015-A03/A04":
  - the only webhook subscribes to `contact.created`;
  - three `crmEraseContact` calls each return
    `deletedEventRecorded: true`;
  - the outbox holds only `contact.created`;
  - the in-process handler is called 3 times.
- **Impact:**
  - The caller is told an erasure signal was stored when it was not.
  - The documented idempotency does not hold for in-process handlers. This
    is at least once, so there is no privacy harm.
- **Corrective action:** derive the flag from the result of the write
  (`enqueueCrmOutboxEvent` returns `null` when gated). Either:
  - report it as "stored in the webhook outbox", and document that
    in-process handlers are notified on every recovery call; or
  - make recovery idempotent for handlers by another marker.
- **Re-audit:** the reproduction is inverted. The flag is `false` when
  nothing was stored, and the documentation states the handler semantics.

**AUD-015-A04 (LOW, needs legal input): receivers not subscribed to
`contact.deleted` never learn of an erasure.**

- **Requirement:** R-14 and legal §14.2, which say recipients are notified
  through `contact.deleted`.
- **Evidence:** the same probe. A webhook subscribed to `contact.created`
  received the contact's data, but no `contact.deleted` is ever enqueued for
  it, because of the subscription gate.
- **Impact:** Art. 19 notification to that recipient depends on the
  integrator choosing the right subscriptions. The library neither enforces
  nor warns about this.
- **Corrective action:** for Legal and DX to decide between:
  - IMP-08 and the R-13 guide stating that every webhook receiving
    `contact.*`, `note.*` or `activity.*` must also subscribe to
    `contact.deleted`;
  - `crmCreateWebhook` / `crmUpdateWebhook` warning, or implicitly adding
    `contact.deleted`;
  - erasure enqueuing `contact.deleted` for every webhook that had
    deliveries of an erased event.
- **Re-audit:** the chosen mechanism is documented or tested.

### R6.3 Tests and database matrix (`e6d700f`)

My runs at `e6d700f`:

- the worktree also contained `tests/audit/imp02-erasure-probes.test.ts`
  (16 runs per kind);
- CI flags, data directories on tmpfs (R4.7);
- command `CRM_TEST_ADAPTERS=<adapter> pnpm vitest run`.

| Adapter                    | Files | Passed | Skipped | Failed |
| -------------------------- | ----- | ------ | ------- | ------ |
| SQLite + memory (default)  | 81    | 2295   | 5       | 0      |
| PostgreSQL 16.16           | 81    | 2295   | 5       | 0      |
| MySQL 8.4.13               | 81    | 2295   | 5       | 0      |
| MongoDB 7.0.48 replica set | 81    | 2295   | 5       | 0      |

- 2295 is the DX suite's 2279 plus my 16 probe runs.
- MongoDB recorded 12,894 inserts and 4,515 committed transactions.
- On every adapter the skip count is the pre-existing 5, so the
  transactional-mode tests ran on every database.
- `pnpm lint`, `pnpm typecheck` and `pnpm test:types` (95 passed) pass.
- This agrees with the Orchestrator's IMP-14 run 3 (2279 / 5 / 0 on all
  three).

### R6.4 IMP-01b (`a769913`, included in `e6d700f`)

I re-ran my R4.8 second-round probes:

- **Now caught:** a `process` alias, `globalThis.process.getBuiltinModule`,
  `import("data:…")`, `node:worker_threads`, `node:vm`, text inside an HTML
  comment, and `{@link GDPR} compliant`.
- **Still not caught:** the `Function` constructor reached through
  `.constructor`. I did not recommend a fix for it, and it is covered by
  the new scope statement in `impl/IMP-01.md`:199 ("regression guards, not
  a sandbox").

The guard suites pass in the full runs below. **IMP-01b: APPROVED.**

### R6.5 Verdicts

| Finding                      | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AUD-015-P08** (HIGH)       | **CLOSED.** R4.2 criteria met on every adapter and in both modes: the inverted test passes; held, pending, leased and retrying deliveries are canceled by the erasure itself; nothing is dispatched afterwards (DX T-ERASE, lifecycle; my probes 2–3); prune then removes the row.                                                                                                                                                                                                                         |
| **AUD-015-A01** (MEDIUM)     | **CLOSED.** Criteria met: deterministic interleaving tests (A01 test, M-3 (a)/(b), AQ-02 window) on every adapter and in both modes, and the code review of the pre-send order (R5.1).                                                                                                                                                                                                                                                                                                                     |
| **AUD-015-A02** (LOW)        | **CLOSED.** The classification test is derived from `CRM_EVENT_SOURCES`, an unclassified type fails the build, and the in/out table equals legal §16.6.                                                                                                                                                                                                                                                                                                                                                    |
| **AUD-015-P01** (HIGH, veto) | **Criteria (1)–(4) met** (code and tests, every adapter, both modes, including the custom attribute value; the round-0 and round-1 tests are inverted). **Still open:** (5) D01, the erasure contract in the docs (IMP-08), and (6) the release text (IMP-13: changeset, which Legal has reviewed under §18 C-1…C-3, and the upgrade note). **P01 stays OPEN, and the conditional veto stays ACTIVE** until those two documentation items are submitted and verified. No further code is required for P01. |
| **AUD-015-D03**              | Already closed in round 2. The R1 behaviour matches the final R-01 wording (§16.2).                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **AUD-015-A03** (LOW, new)   | **Open.** See R6.2. Fix it before the release, because `deletedEventRecorded` is new public API and changing its meaning after release would be breaking.                                                                                                                                                                                                                                                                                                                                                  |
| **AUD-015-A04** (LOW, new)   | **Open, needs legal input.** See R6.2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **AUD-015-Q01** (LOW)        | Independent runs exist for `24faaee`, `5fb4a57` and `e6d700f`. **Open until the release commit.**                                                                                                                                                                                                                                                                                                                                                                                                          |

**Package verdicts.**

- **IMP-02+03: APPROVED** at `e6d700f` (code `c0c4576`). The erasure
  routine, dispatch guards, retry refusal, recovery path and schema
  invariance are verified. A03 is a separate LOW item; it is not a defect
  in the erasure.
- **IMP-01b: APPROVED** (R6.4).

Neither approval lifts a veto. VETO-LEG-001 belongs to Legal. My
conditional veto on P01 now waits only on D01 (IMP-08) and the release
text (IMP-13). **v0.1.5 stays NOT APPROVABLE.**

## R7. Re-audit of IMP-02-F1 (AUD-015-A03) and audit of IMP-07 (`653eed2`)

Audited commit: `653eed2`, which contains IMP-07 (`534bb91`). Diff against
the approved `e6d700f`. In `src/`, the diff touches only
`src/core/event-writer.ts`, `src/modules/contacts/service.ts`,
`src/modules/webhooks/maintenance.ts` and
`src/modules/webhooks/validation.ts`.

### R7.1 IMP-02-F1 (AUD-015-A03)

**Code review.**

- `event-writer.ts`: `record()` now returns `Promise<boolean>`, which is
  `true` only when the outbox write stored a row. When the subscription
  gate (`outbox.ts:93-104`) declines, it returns `false`.
- `service.ts`, live path (`deleteContactErasing`, about line 888):
  `deletedEventRecorded` is the result of that write.
- `service.ts`, recovery path (about line 1013): the same, and it no longer
  calls `events.emit()`. In-process handlers are therefore notified once,
  by the delete itself.
- Unchanged against `e6d700f`: the scan, redaction, dispatch guards and the
  H-1 ordering. The `CrmEraseContactResult` JSDoc (`service.ts:946`) and
  `docs/architecture/contacts.md:252-260` state the handler semantics and
  the meaning of `deletedEventRecorded`. `eventsErased` is now described as
  "matched", as R6.1 (3) recommended.

**Inverted reproduction (DX, in my file
`tests/audit/imp02-erasure-probes.test.ts:226-274`).**

- The three calls return `deletedEventRecorded: false` (the first with
  `contactDeleted: true`, the two repeats with `false`).
- The outbox holds only `contact.created`.
- The in-process handler ran exactly once, for the delete.

**The inversion is accepted.**

- It keeps the original scenario: one receiver subscribed only to
  `contact.created`, three calls.
- It asserts the corrected behaviour on all three observables: the flag,
  the outbox and the handler count.
- The positive case (`deletedEventRecorded: true` when the row is stored)
  is covered by `tests/integration/contact-erasure.test.ts:864`, `:1027`
  and `:1165`.

**Trade-off noted, no finding.** Recovery for a contact deleted before
0.1.5 no longer notifies in-process handlers. They were notified by the
v0.1.4 delete, and the change is documented. This was option 2 of the
corrective action.

### R7.2 IMP-07 (`failedOlderThanSeconds`, R-07)

**Code review (`maintenance.ts:235-358`, `validation.ts:105-111`).**

- **Validation.** The input is a Zod integer from 0 to
  `maxPruneAgeSeconds`, the same bounds as `olderThanSeconds`. It adds no
  error code and no personal data; the result holds counts only.
- **Deliveries.** There are two queries that share `limit`: `succeeded`
  rows at `cutoff`, then `failed`/`canceled` rows at `failedCutoff`. Each
  `deleteCounted` repeats its own status and age `where`, so a row that
  changes status in between is not deleted.
- **Outbox.** One keyset scan up to the later of the two cutoffs. `isDue`
  holds each row to its own status's age, and `unreferencedEvents` is
  unchanged (F-4). Deletes are split by status, each with its own `where`.
  `pending` rows are never candidates.
- **Termination.** The cursor advances, and the loop stops on an empty page
  or at `limit`. The DX paging test and my probes confirm it.
- **Scan cost.** With a short dead-letter age, the scan also reads
  `processed` rows that are not yet due. This costs time but does not
  affect correctness. With `cursor`, it is bounded by `limit`.

**Evidence run.**

- `tests/integration/webhooks.test.ts -t "failedOlderThanSeconds|prune"`:
  30 passed (sqlite and memory).
- The IMP-07 commit removes no test line (`git diff` on `tests/`: 0 lines
  removed), so the existing prune tests are unchanged.
- All 8 cases in the `impl/IMP-07.md` table were read and match the claims.
  This includes the shorter-age case (`webhooks.test.ts:1265-1273`).

**My probes (`tests/audit/imp07-prune-probes.test.ts`, `de949fa`).**

| Probe                                                                                                  | Result                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1: `includeFailed` with `limit: 1`. An older `failed` delivery and a newer `succeeded` one, at day 40. | IMP-07 deletes the `succeeded` row first. Repeated calls empty both tables.                                                                         |
| 2: `failedOlderThanSeconds` 1 d against `olderThanSeconds` 30 d.                                       | At day 2 the dead letter goes and its `processed` event, with the payload, stays. At day 31 the event goes. This confirms the documented semantics. |

**Mutation check.** Probe 1 against the pre-IMP-07 `maintenance.ts`
(`534bb91~1`) fails with `expected ['succeeded'] to deeply equal
['failed']` on both kinds. This proves the ordering change below. The file
was restored afterwards, and `git status` was clean.

**AUD-015-A05 (LOW, new): default-path ordering changed under `limit`.**

- **Requirement:** D-19 and the R4.2 P03 criterion ("without the option,
  behaviour is byte-identical to v0.1.4"). `impl/IMP-07.md` makes the same
  claim: "the default behaviour is unchanged".
- **Affected code:** `maintenance.ts`, `deliveryGroups`. With
  `includeFailed: true` and no `failedOlderThanSeconds`, finished rows are
  now queried before dead letters. v0.1.4 used one query ordered by
  `updatedAt`.
- **Evidence:** probe 1 and the mutation check above.
- **Impact:**
  - Within one limited call, older dead letters are deleted after newer
    finished rows.
  - Totals converge, and `hasMore` stays correct.
  - An operator who calls once per run with a small `limit` and ignores
    `hasMore` can keep dead letters (and the payloads of their events)
    past the configured age, while finished rows keep arriving faster than
    `limit`.
  - The existing tests do not exercise this ordering, so they cannot catch
    it.
- **Corrective action, either:**
  - keep the single `updatedAt`-ordered query when `failedOlderThanSeconds`
    is unset; or
  - document the order and the need to loop on `hasMore` (IMP-08), and
    correct the "unchanged" claim in `impl/IMP-07.md`.
- **Re-audit:** probe 1 is inverted (first option), or the documentation
  and the corrected evidence are submitted (second option).

**Shorter dead-letter age: observation, no finding.** The payload of an
event behind a dead letter stays until `olderThanSeconds`. This is tested,
and stated in `docs/api/webhooks.md`. With the recommended 90 d / 30 d
(D-19) it does not arise. IMP-08 should repeat it next to the recommended
periods.

### R7.3 Tests and database matrix (`653eed2`)

My own runs, in a pinned worktree:

| Run                         | Files           | Passed | Skipped |
| --------------------------- | --------------- | ------ | ------- |
| Default (sqlite and memory) | —               | 2340   | 13      |
| PostgreSQL 16               | 82 (+1 skipped) | 2340   | 13      |
| MySQL 8.4                   | 82 (+1 skipped) | 2340   | 13      |
| MongoDB 7 (replica set)     | 82 (+1 skipped) | 2340   | 13      |

The MongoDB transaction counter was non-zero (13,184 inserts, 4,689
transactions), so the transactional mode really ran.

**Skips, listed by name** (PostgreSQL run with `--reporter=verbose`; the
default run matches):

- 8 × `tests/perf/erasure-latency.test.ts`, 4 per kind, gated by
  `CRM_PERF=1` (RR-20, P1).
- 5 pre-existing v0.1.4 skips:
  - `custom-attributes`: one test, memory race;
  - `lifecycle-cas`: two tests, `it.runIf(kind === "memory")`, so they
    skip on every non-memory kind. This corrects my earlier "sqlite"
    wording;
  - `version-counter`: two tests, memory.

**No other skip.** `pnpm -s lint` reports 0 findings, and all audit probes
pass (44 tests).

### R7.4 Verdicts

| Finding                    | Verdict                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AUD-015-A03** (LOW)      | **CLOSED.** The re-audit criteria are met: the reproduction is inverted (inversion accepted), the flag is `false` when nothing was stored, and the handler semantics are documented. It passes on every adapter.                                                                                                                                                     |
| **AUD-015-A04** (LOW)      | **Open**, waiting for the Legal decision (IMP-02-F2).                                                                                                                                                                                                                                                                                                                |
| **AUD-015-A05** (LOW, new) | **Open.** See R7.2.                                                                                                                                                                                                                                                                                                                                                  |
| **AUD-015-P03** (MEDIUM)   | **Code criteria met.** Failed rows older than the age are removed, with their outbox rows once nothing references them; pending, retrying and newer failed rows are untouched. This holds on every adapter, with the A05 caveat about "byte-identical". **P03 stays OPEN** until the IMP-08 guide states the periods (D-19) and cites the test, and A05 is resolved. |

**Package verdicts.**

- **IMP-02-F1: APPROVED** at `653eed2`. The IMP-02+03 approval (R6) is
  maintained.
- **IMP-07: APPROVED WITH FINDING** A05 (LOW). The fix can be a one-line
  restore of the default path, or documentation.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto is still waiting on D01
(IMP-08) and IMP-13. Still to audit: IMP-10, then IMP-04-A, IMP-05,
IMP-06, IMP-08, IMP-12 and IMP-13.

## R8. Audit of IMP-10 (published data inventory, R-04; `31409a9` + `a19c182`)

Audited commit: `a19c182`. Against `653eed2` (R7), it changes only
`docs/legal/data-inventory.md` and `impl/IMP-10.md`. The inventory test
(`31409a9`) is already in `653eed2`, so it ran in my R7 matrix on all three
databases. Legal's re-check of the §21 changes is Legal's, and is not
replaced by this audit.

### R8.1 The test (`tests/unit/data-inventory.test.ts`)

- **Derived, not hand-listed.** It builds `crm()` with every module, all
  lifecycle models and webhooks, and reads `plugin.schema`. It asserts 18
  models, so a new model forces an update.
- **Comparison.** Missing fields, stale fields, stale sections and
  duplicates are each checked. The four fixture tests show the parser is
  not blind to prose or to another model's table.
- **Schema overrides.** `CrmSchemaOverrides` only renames models and fields
  (`modelName`, `fields`); it adds none. Default names are therefore the
  right basis. The inventory does not say that renamed deployments use
  other names. This is a nit, not a finding.
- **Mutation 1.** I added `nickname` to `src/modules/contacts/schema.ts`.
  The test fails with `missing`. I restored the file.
- **Mutation 2.** I blanked the category and both delete-effect cells of the
  `crmContact.jobTitle` row. **All 7 tests still pass.** → AUD-015-A06.

### R8.2 Facts checked against code

- **Reference columns.** A throwaway script compared each of the 36
  `references` in the schema (target model and `onDelete`) with the
  "On contact delete" and "On user delete" columns. All are consistent:
  - every user reference is `set null`, and the doc says "set to `null`";
  - `cascade` contact references match "deleted";
  - `crmActivityRecord.contactId` is `set null`, and the doc says
    "unlinked".
- **User-delete hook** (`plugin.ts:215-224`). It calls
  `clearDeletedUserReferences` → `applyCrmDeleteActions` with
  `scopeId: null`. That is "every scope", derived from the schema, and it
  does not read JSON. Confirmed.
- **Event payload table.** It matches `CRM_EVENT_ERASURE_SCOPE`
  (`core/erasure.ts`): 9 types are erased with the contact and 25 are out,
  34 in all. Every family is listed.
- **Other spot checks, confirmed:**
  - `properties` is limited to 16 KiB (`activities/validation.ts:120`);
  - signing secrets are encrypted with AES-256-GCM (`webhooks/schema.ts:8`);
  - `crmListContacts` is `GET` with an `email` query
    (`contacts/endpoints.ts:97`);
  - the retention text matches `maintenance.ts` after IMP-07;
  - the activity-record caveat (P02), the deal-timeline `contactId` (P05)
    and user ids inside JSON (P06) are stated as residues;
  - the A04 behaviour ("learns of the deletion only if its webhook
    subscribes to `contact.deleted`") is stated twice. This is the Legal
    I-M1 text. Whether it resolves A04 is Legal's decision (IMP-02-F2).
- **Claims.** A case-insensitive scan finds no compliance, GDPR,
  certification or guarantee wording. The "not legal advice" sentence is
  present. `docs/legal/**` is outside T-CLAIMS by design, which is why I
  checked it by hand.

**AUD-015-A06 (LOW): the inventory test does not require a classification.**

- **Requirement:** R-04 / backlog IMP-10: a field added "without inventory
  entry" must fail. An entry without a category or delete effect is not an
  entry.
- **Affected code:** `tests/unit/data-inventory.test.ts`, `tableFields`. It
  reads only the first column.
- **Evidence:** mutation 2 above.
- **Impact:** a future field can be "inventoried" with an empty or made-up
  category, and CI stays green. The published inventory would then
  misinform deployers.
- **Corrective action:**
  - For every per-model row, assert that the category cell starts with
    legend codes (`DI`, `CD`, `FT`, `PR`, `—`, comma-separated, optional
    parenthetical or prefix text such as "a copy of the event:");
  - assert that both effect cells are non-empty;
  - assert that every Common-fields row has a category;
  - add a fixture for each case.
- **Re-audit:** mutation 2 fails.

**AUD-015-A07 (LOW, editorial): two statements in "Data outside the database"
are broader than the code.**

- **Requirement:** R-04 (an accurate inventory). These are facts, not legal
  applicability.
- **Evidence and affected text:**
  1. "Webhook receivers get the payloads above over HTTPS." With
     `webhooks.allowHttp: true` (`webhooks/network.ts:219`), `http:` URLs are
     accepted. A custom `webhooks.transport` sends however it is written.
  2. "The plugin writes … error classes or codes to the Better Auth logger."
     `core/event-writer.ts:147` (releasing held events) and
     `core/mongodb.ts:46` (index preparation) pass the raw error object.
     These operations carry ids and index names, not record values, so the
     "not record values" part holds. "Classes or codes" is too narrow.
- **Impact:** deployers may understate transport exposure when HTTP is
  enabled.
- **Corrective action:** add "(HTTP if you set `webhooks.allowHttp`; your
  own `transport` decides for itself)". Change the log sentence to "ids,
  event names, error classes or codes, and the errors of the plugin's own
  database operations".
- **Re-audit:** the text is changed. Legal should see it, because the
  receiver paragraph is Legal I-M2 text.

### R8.3 Tests

| Run                                                                         | Result                                                                                                                           |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/data-inventory.test.ts` and `claims-guard.test.ts` at `a19c182` | 2 files, 79 passed                                                                                                               |
| Full matrix                                                                 | Not re-run: the diff from `653eed2` is documentation only, and R7.3 covers `653eed2` on all three databases, including this test |

### R8.4 Verdict

- **IMP-10: APPROVED WITH FINDINGS.** A06 and A07 are both LOW and open.
- R-04 (TGAP-13, RR-14) is met in substance:
  - all 18 models and every field are listed;
  - the delete effects are verified against the schema and the hooks;
  - the 0.1.5 erasure behaviour is described correctly.
- Approval of the reader-facing text stays with Legal's §21 re-check.
- IMP-06 may consume the inventory as planned (R4 §2.2 item 3). The A06 fix
  makes it a safer source.

**v0.1.5 stays NOT APPROVABLE** (the P01 veto: D01/IMP-08 and IMP-13).

## R9. Notes: IMP-14 run 5 and Legal §22 on RR-20 (as relayed by the Orchestrator)

**IMP-14 run 5 at `a19c182`** (Orchestrator):

- PostgreSQL 16.16, MySQL 8.4.13 and MongoDB 7.0.48: 2340 passed, 13
  skipped and 0 failed on each, with the same skip names as run 4.
- This corroborates my own R7.3 matrix. It is a second, independent run;
  it does not replace mine.

**RR-20, option D (Legal §22, D-36).** I take note of Legal's position. The
legal acceptability of the timing is Legal's decision, not mine. If the
maintainer chooses D, the audit criteria for closing RR-20 as a documented
residual risk are:

1. **L-M1, L-M2 and L-M3 in IMP-08.**
   - **L-M1:** state the measured growth figures and their source
     (`tests/perf/erasure-latency.test.ts`, `erasure-phases.test.ts`, with
     the command and the `CRM_PERF=1` gate), the super-linear behaviour on
     MySQL and MongoDB, and the 10,000-rows-per-scope tested limit. The
     figures must be reproducible by me.
   - **L-M2:** say that a timeout is not success, and how to repeat the
     call until it succeeds or move it to a background job. This must agree
     with the `500 CONTACT_ERASURE_FAILED` behaviour verified in R5 and R6.
   - **L-M3:** say that scheduled pruning must **loop on `hasMore`**.
2. **L-M3 depends on AUD-015-A05.** A05 is the ordering under `limit`
   (IMP-07-F1). Pruning must still bound the outbox when a caller loops on
   `hasMore`. With F1, the v0.1.4 ordering is restored. I will verify both
   together.
3. **Release record.** RR-20 appears in the release risk register with its
   owner (the maintainer) and the scale limit.

If the maintainer chooses option A, the criteria sent to the Orchestrator
on 2026-12-06 apply instead: declaration, baseline, migration, query plans,
performance, matrix and claims.

## R10. Independent check of the IMP-04-A phase split (in-transaction share)

My question from R6, on the IMP-04-A evidence (`impl/IMP-04.md`), was how
much of the erasure time is spent inside the delete transaction.

**My run.** On the pinned feature head `6001896`:
`CRM_PERF=1 CRM_TEST_ADAPTERS=<db> pnpm vitest run
tests/perf/erasure-phases.test.ts --silent=false` against my own MySQL 8.4
and MongoDB 7 (replica set) containers. The raw lines are in the
scratchpad log `phases-6001896.log`. All 8 tests pass on each database.

| Adapter, 10,000 retained rows         | Total      | Discovery scan, outside the transaction | Delete transaction | In-transaction outbox read |
| ------------------------------------- | ---------- | --------------------------------------- | ------------------ | -------------------------- |
| MySQL, best-effort                    | 6990 ms    | 6935 ms (512 reads)                     | 19 ms              | 1 read, 14 ms              |
| MySQL, transactional                  | 6718 ms    | 6665 ms (486 reads)                     | 22 ms              | 1 read, 14 ms              |
| MongoDB, best-effort                  | 6022 ms    | 5961 ms (481 reads)                     | 28 ms              | 1 read, 20 ms              |
| MongoDB, transactional                | 5679 ms    | 5630 ms (452 reads)                     | 21 ms              | 1 read, 13 ms              |
| 1,000 rows (both databases and modes) | 130–201 ms | —                                       | 6–15 ms            | —                          |

**Assessment.**

- **Reproduced.** The DX and Orchestrator claim holds. More than 99% of the
  time is the discovery scan, which runs outside any transaction. The delete
  transaction lasts tens of milliseconds and is flat to slowly growing in
  N, with one outbox read and three writes.
- **Contention.** Concurrent writers and the dispatcher can therefore wait
  only for that short window. RR-20 is a latency issue for the caller, not
  a locking or availability issue.
- **Memory adapter.** Its transaction is 124–196 ms at 10,000 rows. It is
  in-process and not a production adapter, so this is informational.
- **MySQL lock list** (`data_locks`). The Orchestrator ran it on a scratch
  model with indexes from the v0.1.4 fixture, not on the generated DDL. I
  accept it as **indicative**, consistent with the measured transaction
  times. I did not reproduce it.
- **MongoDB** `executionStats` was not run. The phase split is the
  evidence there.

**Effect.** This settles my R6 question for options A and D. It does not
close RR-20; R9 gives the closure criteria. It does not change any verdict.

## R11. Re-audit of IMP-07-F1 (AUD-015-A05) and audit of A04-S1 (`87051ce`)

Audited commit: `87051ce`, pinned. In `src/` it changes only
`webhooks/maintenance.ts` (`1607080`) and `webhooks/service.ts`
(`9eb3a36`). My probe file was inverted by DX.

### R11.1 IMP-07-F1 (AUD-015-A05)

**Code review.** With `failedOlderThanSeconds` unset (`ownDeadLetterAge`
false), the statements are identical to v0.1.4 (`534bb91~1`):

- **Deliveries:** one group, statuses `succeeded` plus `failed` and
  `canceled` with `includeFailed`, at `cutoff`, sorted by `updatedAt`
  ascending, with `limit`. The `where` element order is the same: status,
  `updatedAt`, scope.
- **Outbox:** `legacyWhere` is used both for the scan and for
  `deleteCounted`. `unreferencedEvents` runs over the whole page, and the
  loop breaks on an empty page.

With the option set, the IMP-07 path is unchanged.

**DX equivalence evidence:** `impl/IMP-07-F1-equivalence.test.ts.txt`,
57 recorded adapter calls identical on 7 inputs. I did not re-run it,
because it needs the v0.1.4 source. My review of the statements reaches
the same result.

**Inversion of probe 1: ACCEPTED.**

- Same scenario. It now expects `["succeeded"]` left after the first
  limited call, so the older dead letter went first, and still requires
  both tables to be empty afterwards.
- **Mutation:** with the pre-F1 `maintenance.ts` (`1607080~1`), probe 1
  fails on both kinds (2 failed). With F1, it passes.
- Probe 2 (the shorter dead-letter age) is unchanged and passes.

### R11.2 A04-S1 (`warnIfErasureNotSubscribed`, AUD-015-A04)

**Code review (`webhooks/service.ts`).**

- **When it warns:**
  - after `createWebhook`, always;
  - after `updateWebhook`, only when `events` was given, including the
    no-op branch.
- **What it checks:** selectors are `CrmEventName | "*"` only, with no
  family wildcards. The check is therefore complete: there is no warning
  with `*` or `contact.deleted`, and otherwise there is a warning if any
  selector is in the §16.6 erasure scope (`isCrmContactSubjectEvent`, the
  same `CRM_EVENT_ERASURE_SCOPE` map verified in R8).
- **Message:** the webhook id and the in-scope event names only. The
  `logger.warn` call is wrapped in `try/catch`. Stored data and deliveries
  are unchanged.

**Tests.** `tests/integration/webhook-erasure-warning.test.ts` asserts
that the line contains no URL, host, description, PII or secret
(lines 83-89).

**My mutation.** I dropped `|| events.includes("contact.deleted")`. Six
tests fail. With the code restored, all pass.

**Gaps (no finding; for the A04 decision):**

1. A webhook created under v0.1.4 never warns. There is no start-up check.
2. A re-enable without `events` does not warn.
3. A warning is advisory only, and it goes to the deployer's log, not to
   the receiver.

Whether S1, together with the I-M1 sentence in the inventory (R8),
resolves A04 is the decision of Legal and the maintainer (Q-04). If they
accept it, I recommend that the upgrade note (IMP-13) tells v0.1.4 users
to check their existing webhooks' subscriptions, because of gap 1.

### R11.3 Tests and matrix (`87051ce`, my own runs)

| Run                         | Files           | Passed | Skipped |
| --------------------------- | --------------- | ------ | ------- |
| Default (sqlite and memory) | —               | 2387   | 21      |
| PostgreSQL 16               | 84 (+2 skipped) | 2387   | 21      |
| MySQL 8.4                   | 84 (+2 skipped) | 2387   | 21      |
| MongoDB 7 (replica set)     | 84 (+2 skipped) | 2387   | 21      |

On MongoDB, the transaction counter is 4,777, so transactions really ran.

**The 21 skips, by name** (default run, `--reporter=verbose`):

- 16 performance tests gated by `CRM_PERF`:
  - `tests/perf/erasure-latency.test.ts`: 4 per kind × 2 kinds;
  - `tests/perf/erasure-phases.test.ts`: 4 per kind × 2 kinds.
- The 5 v0.1.4 skips:
  - custom-attributes ×1, on memory;
  - lifecycle-cas ×2, which run only on memory;
  - version-counter ×2, on memory.

There is no other skip. Audit probes, warning tests and webhook tests at
`87051ce`: 7 files, 177 passed.

### R11.4 Verdicts

| Finding                  | Verdict                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AUD-015-A05** (LOW)    | **CLOSED.** The default path equals v0.1.4, the probe is inverted, and the mutation fails as expected. It passes on every adapter.                                                                                        |
| **AUD-015-A04** (LOW)    | **Open, pending the decision of Legal and the maintainer (Q-04).** The S1 mechanism is implemented and tested as specified (re-audit criterion "documented or tested": met for S1). The gaps above are for that decision. |
| **AUD-015-P03** (MEDIUM) | The A05 caveat is removed. **Still OPEN**, only until IMP-08 states the periods (D-19) and L-M3 (loop on `hasMore`), and cites the test.                                                                                  |

**Package verdicts.**

- **IMP-07-F1: APPROVED.**
- **A04-S1: APPROVED** as implemented. The finding itself awaits Q-04.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto still waits on D01 (IMP-08)
and IMP-13.

## R12. Re-audit of IMP-10-F1 (AUD-015-A06, A07 and the nit; `2ba213c`, head `db69458`)

Audited commit: `db69458`, pinned. Against `87051ce` (R11), nothing in
`src/` changes. The diff touches only the inventory, its test, the Legal
requirements file and coordination files.

**A06: the inventory test.**

- `rowProblems()` checks for every row:
  - the number of cells;
  - a legend code in the category cell, matched as a whole token;
  - that both effect cells are non-empty;
  - that every Common-fields row has a category.
- The codes are pinned to the legend table, and there are fixtures for each
  case. The suite has 19 tests and all pass.
- **My mutations,** applied to the real document and then restored:

| Mutation                                                             | Result                       |
| -------------------------------------------------------------------- | ---------------------------- |
| Original mutation 2: `jobTitle` category and both effect cells blank | **Fails**, naming 3 problems |
| `crmWebhook.secret` category reduced to its parenthetical only       | Fails                        |
| `crmContact.phone` "On user delete" cell blank                       | Fails                        |
| `crmContact.email` category `DI, CD` → `DI, XX`                      | **Passes**                   |

- **Nit, no finding.** The check requires at least one legend code, not
  that every code is one. A garbage code next to a valid one is not caught.
  The re-audit criterion, that mutation 2 fails, is met.
- **Side effect, checked.** The new check found that the four
  `crmAttributeValue.value*` fields were categorised as "any". They are now
  "FT (any data, depending on the attribute definition)". This matches the
  FT legend, which explicitly includes sensitive data.

**A07: "Data outside the database".**

- **Receivers:** "over HTTPS unless you enable `webhooks.allowHttp` or
  supply your own `webhooks.transport`", with the consequence stated. This
  matches `network.ts:219`.
- **Logs:** the two raw-error sites (`event-writer.ts:147`,
  `mongodb.ts:46`) are named, with what they can carry. This matches the
  code I reviewed in R8.
- The Art. 32 reference is a pointer to the deployer's own assessment, not
  a compliance claim.
- The wording of the receiver paragraph remains with Legal's re-check
  (§21.5).

**Nit: schema renames.** The introduction now says that the entries apply
under renamed `modelName`/`fields`. Closed.

**Tests.**

- Default suite at `db69458`: 84 files (+2 skipped), 2399 passed, 21
  skipped. The skip set is the same as in R11.3.
- `pnpm -s lint`: 0.
- No database re-run: there is no `src` change since `87051ce`, which R11.3
  covers on all three databases.

**Verdicts.**

| Finding               | Verdict                                                                |
| --------------------- | ---------------------------------------------------------------------- |
| **AUD-015-A06** (LOW) | **CLOSED.**                                                            |
| **AUD-015-A07** (LOW) | **CLOSED** on accuracy. The text approval stays with Legal's re-check. |

- **IMP-10-F1: APPROVED.**
- **v0.1.5 stays NOT APPROVABLE.** The P01 veto still waits on D01
  (IMP-08) and IMP-13.

## R13. Audit of IMP-05 (`crmEraseContact` activity records; `9b80e48`)

Audited commit: `9b80e48`, pinned. The changes in `src/`:

- `activities/erasure.ts`, new;
- `contacts/service.ts`, +83/−7;
- `contacts/validation.ts`, +2.

Criteria: R4.2 P02, and Legal §23 Q1–Q5 with AQ-04, F-3 and H-2.

### R13.1 Code review

**Approved erasure code touched.**

- `deleteContactErasing` gains an optional third argument. Its three call
  sites (`prepare`, `inTransaction`, `afterCommit`) are optional calls on
  that argument, and `deleteContact` passes none.
- The `crmDeleteContact` path is therefore unchanged, as stated. The
  existing `contact-erasure.test.ts` changes only by the new result fields.
- I did not re-run the DX adapter-log comparison (`.txt`, not a test). The
  code review and the unchanged tests are my evidence.

**Order of steps.**

1. `prepare()`: before-hooks, before any write and before the outbox
   discovery and best-effort redaction. A veto therefore writes nothing.
2. `inTransaction()`: in the delete transaction, after the contact version
   check and before `applyCrmDeleteActions` detaches the records.
3. `afterCommit()`: the after-hooks. `runCrmAfterHooks` catches and logs
   their errors, so the H-1 order (contact `afterDelete`, emit, rethrow)
   cannot be skipped.

**Batch loop.**

- Every handled record leaves the `contactId` set, because it is deleted or
  its `contactId` is set to `null`, so the loop advances.
- The `seen` guard turns a non-advancing loop into an error, not a hang.
- `crmScopeWhere` is always `scopeId eq`, so the `scopeId` skip can never
  hold a record in the batch.

**Fixed change.** `"[erased]"` is a constant, `description` is `null` and
`contactId` is `null`. A hook's returned input is ignored (Q3, Q4).

**Deleting a record.** `applyCrmDeleteActions` cascades the
`crmActivityRecordTag` rows.

**Events.**

- `activity.deleted` carries ids only.
- `activity.updated` carries the written (redacted) record and the field
  names (Q5).
- The earlier `activity.*` copies are erased by the IMP-02 contact-scope
  erasure, because their `activity.contactId` matches.

**Timeline.** No CRM timeline entry type copies activity-record text
(`core/activity-log.ts`), so no other copy of the text is left.

**DX flags, accepted.**

1. `afterUpdate` / `afterDelete` hooks get the previous record in process.
   That is deployer code, as for every hook, and it is documented.
2. With the activities module off, the option is accepted and echoed, with
   no effect.

### R13.2 Probes (`tests/audit/imp05-activity-erasure-probes.test.ts`)

| Probe                                                                                  | Result, every kind and both modes                                                                                                                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 230 records (130 sole-subject, 100 deal-linked; more than 2 batches), 3 of them tagged | `activityRecordsDeleted: 130`, `activityRecordsRedacted: 100`. The 100 left are deal-only with `contactId null`. The secret text is in neither table nor the outbox. No tag rows are left. |
| A veto on the 150th and 200th of 230 records                                           | `VETOED`. The records and **the outbox are byte-identical**, and the contact exists.                                                                                                       |
| One-shot version bump in `beforeDelete`                                                | `409 RECORD_CONFLICT`. The contact stays, and **in best-effort mode its `contact.created` copy is already erased** (see A08). The repeated call completes: deleted 1, no text left.        |

**Mutations.**

- Remove `activities?.prepare()`: 32 DX and probe tests fail.
- Keep `description` in the redaction: my batch probe fails on every kind
  (4).

**AUD-015-A08 (LOW, documentation): in best-effort mode a failed erasure
call leaves a live contact's stored events erased.**

- **Requirement:** R-01 point 4 (no false success; a repeat completes) and
  the accuracy of the documented failure semantics.
- **Affected code:** `deleteContactErasing`. `redactDiscovered()` runs
  before the delete transaction in best-effort mode.
- **Evidence:** probe 3 above.
- **Behaviour:**
  - The call fails with 409, and the contact still exists.
  - Its stored events already carry the erasure marker, and their pending
    deliveries are canceled.
  - This already happened in IMP-02 for a contact-version conflict. IMP-05
    adds a new trigger: any activity record changed after its hook.
- **Impact:** receivers miss events of a contact that is, for now, not
  deleted. There is no privacy harm, because data is erased early, never
  late.
- **Corrective action:** in `docs/architecture/contacts.md` (the
  `crmEraseContact` failure list) and the `crmEraseContact` JSDoc, state
  that in best-effort mode a call that fails after the pre-check may already
  have erased the contact's stored events, and that a repeat completes the
  erasure.
- **Re-audit:** the text is present and cites probe 3.

**Observation (no finding).** A record linked to the contact by a
concurrent transaction after the last in-transaction batch read, but before
the detach, is detached with its text, as with `"keep"`. This is the
pre-existing create/delete race class, and the window is milliseconds. It
does not apply to records created before the call. IMP-08 may mention it
next to "records created after the pre-check".

### R13.3 Tests and matrix (`9b80e48`, my own runs, with my probes)

| Run                         | Files           | Passed | Skipped |
| --------------------------- | --------------- | ------ | ------- |
| Default (sqlite and memory) | —               | 2478   | 21      |
| PostgreSQL 16               | 86 (+2 skipped) | 2478   | 21      |
| MySQL 8.4                   | 86 (+2 skipped) | 2478   | 21      |
| MongoDB 7 (replica set)     | 86 (+2 skipped) | 2478   | 21      |

- The MongoDB transaction counter is 6,015. All four runs exit 0.
- The 21 skips are the same set as in R11.3. IMP-05 and my probes add no
  skip.
- My first run exited 1 because of a type error in my own probe file (a
  cast). I fixed the cast and re-ran. No product test failed in either run.

### R13.4 Verdicts

| Finding                    | Verdict                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AUD-015-P02** (LOW)      | **Code criteria met:** "erase" deletes and redacts, "keep" is proven (DX F-3 test), and a veto writes nothing (DX and my probe). **Still OPEN** for the documentation items in R4.2: the `AUD-015-P02` test in `privacy-erasure-evidence.test.ts:126` is to be renamed to a documented-behaviour test for `crmDeleteContact` (not inverted), and the docs are to cite it (IMP-08 / IMP-13 H-2). |
| **AUD-015-A08** (LOW, new) | **Open.** Documentation only.                                                                                                                                                                                                                                                                                                                                                                   |

**Package verdicts.**

- **IMP-05: APPROVED WITH FINDING** A08 (LOW).
- The IMP-02+03 approval (R6, R7) is maintained.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto still waits on D01
(IMP-08) and IMP-13.

## R14. Audit of IMP-06 (`crmExportContactData`; code `468e91e`, head `6cb30ea`)

Audited commit: `6cb30ea`, pinned. The changes in `src/`:

- `contacts/export.ts`, new, 444 lines;
- `contacts/endpoints.ts`, `contacts/validation.ts`;
- `core/errors.ts`: `CONTACT_EXPORT_FAILED`.

Criteria: R4.2 P04, R4.3 item 4 (derived completeness) and item 5
(authorization), and Legal §24.

### R14.1 Code review

**Server-only and read-only.**

- The endpoint uses `SERVER_ONLY_METADATA` and `crmTrustedAccess`, with no
  `authorize` call, like `crmEraseContact`.
- The client type test (`contacts.test-d.ts:106-111`) shows that the client
  has no export method.
- No write calls exist in `export.ts`.

**Scope.**

- `loadContact` uses `id + scopeId eq` plus a row re-check, so an unknown
  id and an id of another scope give the same `404 CONTACT_NOT_FOUND`.
- Every section (`section`, `webhookSections`, `scopedById`, deliveries)
  filters by scope and re-checks each row.
- The join tables (`contactTag`, `dealContact`, `activityRecordTag`) have
  no `scopeId`. They are read only by the ids of the scope-checked contact
  and records, and the rows they point to (tags, deals) are read with the
  scope again.

**Truncation.**

- Each list section keeps at most `maxRecords + 1` rows and reports
  `truncated`. The top-level `complete` is the AND over all sections.
- `erasedEventCount` counts every erased event, beyond the cap.
- `maxRecords` must be a positive integer; there is no upper cap, which is
  acceptable for a server-only call.

**Errors and logs.**

- An unexpected error becomes `500 CONTACT_EXPORT_FAILED`. The log line
  holds the error's class name only, not the message, content or contact
  id.
- `APIError`s (the 404) pass through unchanged.

**Completeness (R4.3 item 4).** The test pins the store list to the `###`
sections of `data-inventory.md`, so a new store forces an export or
exclusion decision. Each exclusion must appear in the docs. Fields are
exported as raw rows, so new fields appear automatically. Accepted.

**O-1: cost.**

- `webhookSections` pages through the scope's whole outbox (`createdAt`
  ascending) and matches in memory. `maxRecords` does not bound this scan.
  It is the RR-20 cost class.
- This is **acceptable for v0.1.5 under the same D-36 terms**, if IMP-08
  (item 10) states three things:
  - the export reads the scope's whole outbox;
  - `maxRecords` limits the output, not the scan;
  - the call is best run as a background job.
- If the maintainer chooses option A for RR-20, the index also serves this
  scan.

### R14.2 Probes (`tests/audit/imp06-export-probes.test.ts`)

| Probe                                                                                                       | Result, every kind                                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Webhook URL `https://hooks.example.com/services/T0/B0/<token>`                                              | The **token is in the export** (`recipients[].url`). See A09.                                                                  |
| `crmDealContact` and `crmContactTag` rows of this contact pointing at a deal and a tag of **another scope** | Not exported: `deals: []`, `tags: []`, and no foreign text.                                                                    |
| 3 erased events, `maxRecords: 1`                                                                            | `erasedEventCount: 3`, one erased event listed, `sections.erasedEvents` is `{ count: 1, truncated: true }`, `complete: false`. |

**Mutation.** `scopedById` without the scope filter: the join probe fails
(2 failed).

**AUD-015-A09 (MEDIUM, security): webhook credentials carried in the URL
path are exported.**

- **Requirement:**
  - Legal §24 Q8, whose reason for stripping the query is that it "can
    carry secrets";
  - the confidentiality of the deployer's credentials. This is my security
    remit, not a legal applicability question.
- **Affected code:** `crmExportUrl` (`export.ts:203-211`) keeps
  `origin + pathname`.
- **Evidence:** probe 1.
- **Impact:**
  - Common receivers authenticate by a secret in the path, such as
    incoming-webhook URLs of chat tools and catch-hook URLs of automation
    services. The plugin's signature does not protect them, because those
    receivers do not verify it.
  - The export is built to be handed to the data subject. A deployer who
    forwards it, even after review, discloses a working credential: the
    holder can post to that endpoint.
- **Corrective action:**
  - export the **origin only** (scheme, host, port), keeping `webhookId`
    and `description`. §24 Q8 itself says Art. 15(1)(c) asks for recipients
    or categories, not endpoints. Alternatively, export the path only on an
    explicit opt-in.
  - Update the `crmExportUrl` tests and the docs.
  - Legal confirms the narrowed Q8.
- **Re-audit:** probe 1 is inverted (no token, origin only), and the docs
  and Legal's note are present.

### R14.3 The DX items sent to Legal: code-level aspects

1. **A deleted webhook takes its delivery rows with it**
   (`crmWebhookDelivery.webhookId`, `onDelete: cascade`), so past
   recipients are lost.
   - Without a schema change, there are two ways to keep the history:
     - `crmDeleteWebhook` disables instead of deleting;
     - it refuses while delivery rows exist, with an explicit `force`.
   - Keeping the rows after the delete would need `set null` plus a URL
     snapshot, which is a schema change.
   - `crmPruneWebhookEvents` also deletes delivery rows by age, so recipient
     history is bounded by the retention anyway. IMP-08 should say so.
2. **A deleted contact gives 404, so the recipients of its erased events
   cannot be listed.**
   - The erasure markers carry `subject.id`, and the export already matches
     erased rows with the IMP-02 matcher.
   - A "contact not found, erased events only" mode, listing `eventId`,
     event name and recipients for an id, is implementable without a schema
     change, using the same scope filter.
   - Whether it is required is Legal's decision (Art. 15(1)(c) for a person
     already erased).

### R14.4 Tests and matrix (`6cb30ea`, my own runs, with my probes)

| Run                         | Files           | Passed | Skipped |
| --------------------------- | --------------- | ------ | ------- |
| Default (sqlite and memory) | —               | 2532   | 21      |
| PostgreSQL 16               | 88 (+2 skipped) | 2532   | 21      |
| MySQL 8.4                   | 88 (+2 skipped) | 2532   | 21      |
| MongoDB 7 (replica set)     | 88 (+2 skipped) | 2532   | 21      |

All four runs exit 0. The MongoDB transaction counter is 6,126. The totals
are the DX 2514 plus my IMP-05 probes (12) and my IMP-06 probes (6).

The skips are the same 21 as in R11.3.

### R14.5 Verdicts

| Finding                       | Verdict                                                                                                                                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AUD-015-P04** (LOW)         | **Code criteria met:** completeness, truncation (explicit flag), isolation, server-only, and an export after erasure (markers only, verified by the DX erased-events test and my probe 3). **Stays OPEN** until A09 is resolved and IMP-08 documents O-1. |
| **AUD-015-A09** (MEDIUM, new) | **Open.**                                                                                                                                                                                                                                                 |

**Package verdicts.**

- **IMP-06: NOT APPROVED** while A09 is open. The rest of the package is
  sound, and A09 needs only a small change plus Legal's confirmation. This
  is not a veto on the release beyond the open finding.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto still waits on D01
(IMP-08) and IMP-13.

## R15. Re-audit of IMP-05-F1 (AUD-015-A08, P02 rename; code `ea92974`)

Diff against my last pinned head `6cb30ea`: `docs/architecture/contacts.md`,
the `eraseContact` JSDoc (comments only in `service.ts`), the changeset,
`tests/audit/privacy-erasure-evidence.test.ts` and the coordination files.
There is no code change, so no new test run was needed: R14.4 covers the
code.

**A08.**

- The contacts.md failure paragraph names all three failures:
  `500 CONTACT_ERASURE_FAILED`, `409 RECORD_CONFLICT` and the hook veto.
- A new bullet states that in best-effort mode the stored events are erased
  before (and after) the transaction. A call that fails after the
  pre-check can leave the contact and its records in place with the events
  already erased and their deliveries canceled. A repeat completes it.
- It states that the transactional mode rolls back. This matches probe 3,
  which observed `createdErased === (mode === "best-effort")`.
- It states that a veto writes nothing, in both modes.
- The JSDoc and the changeset say the same, and both cite my probe 3.
  **CLOSED.** The changeset wording stays with Legal and IMP-13.

**P02 rename.**

- Only the `describe` title and a 3-line comment changed; the assertions
  are unchanged, checked in the diff.
- It is now a documented-behaviour test of `crmDeleteContact`, not
  inverted, as R4.2 asks. **Accepted.**
- **AUD-015-P02 stays OPEN** only for the citation in the IMP-08 / IMP-13
  (H-2) docs.

**Editorial note for IMP-13.** The changeset entry
`contact-delete-erases-webhook-events.md` is a single very long paragraph.
I recommend splitting it into short points before release, for
readability. This is not a finding.

## R16. Audit of IMP-08-R1 (erasure contract docs; content `3f79491`, merge `a0e141f`, D-53)

Pinned worktree at `3f79491`. The only `src` change against `6cb30ea` is
comments in `src/modules/contacts/service.ts` (checked in the diff), so the
DB matrix at `6cb30ea` (R14.4: 2532 passed, 21 skipped on
sqlite/memory, PostgreSQL 16, MySQL 8.4 and MongoDB 7) still covers the code.

### R16.1 Store table (`docs/guides/erasure.md` §2): every citation read

I read each cited test and compared its assertions with the row's claim.

| Row                                             | Cited test                                                                                                          | Verdict                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| contact row, custom attribute values            | `contacts.test.ts` delete test; `custom-attributes.test.ts` "removes values with their record…"                     | **Proves it.** Contact gone; values of the deleted record 0, of the other record kept.                                                                                                                                                                                                                          |
| notes, timeline entries, tag assignments        | `contacts.test.ts` › "deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes" | **Proves it.** Notes, `crmActivity`, `contactTag`, `dealContact` deleted for the contact and kept for the other one.                                                                                                                                                                                            |
| deal links                                      | `deals.test.ts` › "removes the link, not the deal…"                                                                 | **Proves it.** Link list empty, deal still readable.                                                                                                                                                                                                                                                            |
| activity records linked to the contact          | P02 documented-behaviour test; `contact-erasure-activity-records.test.ts` default (erase)                           | **Proves it** (delete: detached, text kept; erase: deleted or redacted). Also my R13 probes.                                                                                                                                                                                                                    |
| stored events about the contact; delivery rows  | `contact-erasure.test.ts` › "T-ERASE-OUTBOX…"                                                                       | **Proves it.** Every in-scope type, pending and held rows, the other contact and a foreign scope in one fixture.                                                                                                                                                                                                |
| other stored events                             | `erasure-classification.test.ts` › "matches the legal register §16.6 exactly"                                       | **Proves it** (the classification is the rule the store applies; T-ERASE-OUTBOX shows the out-of-scope rows kept).                                                                                                                                                                                              |
| linked user, owner                              | `contacts.test.ts` delete test                                                                                      | **Proves it** (users kept).                                                                                                                                                                                                                                                                                     |
| notes and activity records on a company or deal | `erasure-classification.test.ts` › "notes and activities of other subjects…"                                        | **Weak.** A unit test of event classification; it says nothing about the stored note or record. Cite a store test: `tests/integration/relationships.test.ts` › "deleting a contact applies exactly the declared actions" (only references to the contact are acted on; company, deal and a shared record kept). |
| timeline entries of deals and companies         | `src/core/activity-log.ts` only                                                                                     | **Weak.** A test exists and proves the row's own caveat: `tests/audit/privacy-round1-evidence.test.ts` › "crm.deal.contact_linked still references the contact after crmDeleteContact" (AUD-015-P05). Cite it.                                                                                                  |
| segments and their `segment.*` events           | `erasure-classification.test.ts` › "matches the legal register §16.6 exactly"                                       | **Partly.** Proves the events are kept. The segment row is kept because `crmSegment` has no contact reference (`src/modules/segments/schema.ts`); cite that file for the row.                                                                                                                                   |
| another scope                                   | `contact-erasure.test.ts` › "(d) scope isolation without a contact row…"                                            | **Partly.** Proves the outbox of another scope on the recovery path only. The `contacts.test.ts` delete test ("… and other scopes") proves the store rows for a normal delete; cite both.                                                                                                                       |

The two sentences under the table ("erases nothing when the delete is not
authorized", "is idempotent…") cite tests that assert exactly that.

### R16.2 The evidence checker can be fooled (new AUD-015-D07, LOW)

`tests/unit/erasure-contract-docs.test.ts` checks that a cited file exists
and that some `it`/`test`/`describe` call in it carries the cited title. I
mutated the pinned worktree (restored afterwards; `git status` clean) and
ran it:

| Mutation                                                                                    | Result     |
| ------------------------------------------------------------------------------------------- | ---------- |
| `it(` → `it.skip(` on the cited deals test                                                  | 60/60 pass |
| the same test commented out (`// it("removes the link…`)                                    | 60/60 pass |
| the deals row's evidence cell emptied, and the scope row's `›` removed (malformed citation) | 58/58 pass |

**Finding AUD-015-D07 (LOW).**

- **Requirement:** IMP-08 acceptance, "every statement backed by a test or
  code reference"; D-47 "the new test parses the evidence column".
- **Affected code:** `titles()` (the `(?:\.\w+)?` accepts `.skip`/`.todo`,
  and comments are not stripped); `citations()` (a file name not followed by
  `›` is silently dropped); the per-guide check is only "> 0 citations".
- **Impact:** a cited test that is skipped, commented out or removed from a
  row leaves the docs green. The citations are correct today (R16.1, R16.5);
  the guard does not keep them so. No user-facing defect.
- **Corrective action:** (1) reject `.skip`, `.todo`, `.fails` and
  commented-out titles; (2) require a parsed citation in every non-header
  row of the §2 store table; (3) fail on a `` `tests/….ts` `` reference not
  followed by `›` in the evidence cells; (4) optionally check the
  `describe › it` nesting.
- **Re-audit:** I repeat the three mutations; each must fail the test.
- **Not blocking** on its own (LOW). It can land with the D01 citation fix.

### R16.3 S-R3 and AQ-02, checked in code

- **S-R3 (`security.md` "Secrets").** `signing.ts` derives an AES-256-GCM
  key with HKDF-SHA256 from the Better Auth secret
  (`endpoints.ts:123` passes `ctx.context.secret`); `decryptCrmWebhookSecret`
  throws `CrmWebhookSecretError` for another key, tampered data or a
  non-`v1` value, which the cited test asserts (all three cases). In the
  dispatcher the error is caught at `buildWebhookRequest` and becomes a
  failed attempt: nothing is sent unsigned. `rotateWebhookSecret` encrypts
  a new secret without decrypting the old one, so the documented remedy
  (rotate after changing the secret) works; the unreadable previous secret
  is skipped as a courtesy (`delivery.ts:50`). **Verified.**
- **AQ-02 (ADR 0038, security.md, erasure.md §3).** In `attemptDelivery`
  the order is: erasure marker → `buildWebhookRequest` (secret decrypted)
  → `subjectState` → lease re-read → `sendWebhookRequest`, which calls the
  transport with no await before it. The cited test intercepts exactly the
  lease re-read, deletes the contact after it, and asserts one request,
  no recorded attempt, `canceled`/"subject erased", and no resend after
  two later runs. The three documents state the same window. **Verified.**

### R16.4 Retention guide, RR-20 and the other open items

- **P03.** The guide states the periods (30 days delivered, at most 90
  days dead letters) as a recommendation under `<!-- PENDING: Q-03 -->`
  (D-47 rule), says to **loop on `hasMore`**, and cites the tests,
  including the IMP-07 tests and my probe 2 for the shorter dead-letter
  age. The loop example is compiled (`tests/type-tests/retention-guide.test-d.ts`,
  kept identical by `docs-examples.test.ts`). `failedOlderThanSeconds`
  covers `failed` and `canceled` as the example's comment says
  (`maintenance.ts:29-37`). **The IMP-08 items are met;** P03 closes when
  the Q-03 marker is resolved (the D-47 release gate).
- **RR-20 option D criteria (R9).**
  - **L-M2 met:** §7 says a timed-out call has not succeeded, to repeat it
    or move it to a background job, and the same for the export; this
    agrees with `500 CONTACT_ERASURE_FAILED` (R5, R6).
  - **L-M3 met:** the guide and §9 say to loop on `hasMore`; A05 is closed
    (R11), so a looping caller bounds the outbox.
  - **Risk register met:** RR-20 names the maintainer as owner and the
    10,000 rows per scope limit.
  - **L-M1 not yet met.** §9 gives the command and the `CRM_PERF=1` gate,
    the 10,000-row limit and "more than linear … steeper" on MySQL and
    MongoDB, but no MySQL or MongoDB figures. Those are the slowest
    adapters (R10: 6.7–7.0 s MySQL, 5.7–6.0 s MongoDB at 10,000 rows; the
    register says 7–9 s). A deployer on MySQL reading the table
    underestimates by about five times. This is the same as Legal §26
    L-3; I agree independently. My reproduction of the table's own
    figures: on PostgreSQL 16 the medians are 69–93 ms at 1,000 rows and 1,115–1,373 ms at 10,000 (table: 74–85 and 1,167–1,275), so they are reproduced; SQLite is 39–64 ms and 1,371–1,522 ms (table: 45–77 and 966–1,031), and memory 5,888–6,628 ms at 10,000 (table: 5,585–5,981). My machine is about 1.4 times slower on SQLite at 10,000 rows, which the "one machine, no duration promised" wording covers (`CRM_PERF=1 CRM_TEST_ADAPTERS=sqlite,postgres`, three runs, log `latency-3f79491.log` in my scratchpad).
- **P02.** The renamed documented-behaviour test is cited in the A1
  paragraph (erasure.md line 21) and in the activity-records store row
  (G-1). The citation names the renamed `describe` and the unchanged
  `it`. **AUD-015-P02 CLOSED.**
- **P04, O-1 part.** §9 states that the export reads the whole scope's
  outbox and that `maxRecords` limits what it returns, not what it reads;
  §7 says an export timeout means "repeat". **The O-1 part is met;** P04
  stays open for A09 (IMP-06-R1).

### R16.5 Legal §26 L-1 and L-2, checked independently

- **L-1 confirmed.** `docs/architecture/webhooks.md:196` "Receivers learn
  of the deletion from `contact.deleted`" is unqualified. A receiver
  learns of it only if its webhook subscribes to `contact.deleted` (A04,
  R11).
- **L-2 confirmed.** "Data is erased early, never late" (ADR 0038:63) is
  contradicted by erasure.md §7 itself and its test "(c) completes an
  erasure whose final pass failed after the contact delete": in the
  best-effort mode the contact can be gone while stored copies are still
  unredacted (never sent) until a repeat or the dispatcher redacts them.
  At `contacts.md:280` the sentence sits in the pre-delete failure
  paragraph, where it is true; it should say so ("in this case").
- Both are documentation corrections in the same rework. I re-check them
  with D01.

### R16.6 Test evidence

- `tests/unit/erasure-contract-docs.test.ts` at `3f79491`: 60/60 pass.
- Every test cited in the four guides was run in a full default run with a
  JSON reporter and matched to its result: 43 distinct citations, all **passed**, none skipped (the `it.each` template "a %s veto…" expands to 8 passing tests). The run: 2594 passed, 21 skipped (the same 21 as R14.4), exit 0.
- Lint and typecheck are unchanged from `6cb30ea` apart from docs.

### R16.7 Verdict

**IMP-08-R1: NOT YET APPROVED.** The contract is accurate where I checked
it against code and tests, and most closure criteria are met. Before I
approve:

1. **D01:** fix the four citations in R16.1 (company/deal notes and
   records, deal timeline entries, segments, another scope).
2. **L-M1 / L-3:** add the MySQL 8.4 and MongoDB 7 figures to §9 with
   their source.
3. **L-1, L-2:** the text corrections in R16.5.

**Status after R16:**

| Item                 | State                                                |
| -------------------- | ---------------------------------------------------- |
| AUD-015-P02 (LOW)    | **CLOSED**                                           |
| AUD-015-D01 (MEDIUM) | Open: items 1 (and 2, 3 for the contract's accuracy) |
| AUD-015-P01 (HIGH)   | Open, veto ACTIVE: waits on D01 and IMP-13           |
| AUD-015-P03 (MEDIUM) | IMP-08 items met; open only for the Q-03 marker      |
| AUD-015-P04 (LOW)    | O-1 part met; open for A09                           |
| RR-20 (option D)     | L-M2, L-M3, register met; L-M1 open (item 2)         |
| AUD-015-D07 (LOW)    | **New**, open (R16.2)                                |
| S-R3, AQ-02 text     | Verified                                             |

**v0.1.5 stays NOT APPROVABLE.** The P01 veto still waits on D01 and
IMP-13.

## R17. Re-audit of IMP-06-R1 (AUD-015-A09; content `8c9ab30`, head `0c019e1`, D-56)

Pinned worktree at `8c9ab30`. The `src` diff against `3f79491` is
`export.ts` only: `crmExportUrl` became `crmExportOrigin`, which returns
`new URL(v).origin`, or `null` for an opaque origin (`"null"`), a non-URL
or a non-string. It is the only caller in `webhookSections`; no reference
to the old name is left in `src`, `docs`, `tests` or `.changeset`.

**Tests.**

- `contact-export.test.ts` and my `imp06-export-probes.test.ts`: 56/56 on
  the default kinds, PostgreSQL 16, MySQL 8.4 and MongoDB 7.
- Full default suite at `8c9ab30`: 2598 passed, 21 skipped (the same 21),
  no type errors, exit 0.
- The helper table pins exact values: path, query and fragment, user info,
  a port, `/services/T0/B0/<token>`, a bare origin, `data:` (opaque → `null`),
  invalid input and `undefined`. A separate test checks that no path,
  query, fragment or user-info part survives a URL that has all of them.
  The two end-to-end recipient assertions now expect the bare origin.
- **Mutation, mine.** I put the path back (`origin + pathname`): 14 of 56
  fail, my probe 1 among them on each adapter. This matches DX's figure.

**Probe 1.** DX's inversion (`.not.toContain(PATH_TOKEN)`) would also pass
if the field were `null`. The integration tests pin the exact origin, so
this was not a gap. Still, the probe is mine, so I tightened it in this
commit:

- the title now says the token does not reach the export;
- it asserts `url` is exactly `https://hooks.example.com`;
- it asserts the whole serialized export does not contain the token.

It passes on every adapter (6/6 each).

**Docs (Legal §24.2 Must).** `contacts.md` says the origin only, why the
path is left out (it can carry a receiver's credential), that an origin
alone may not identify the recipient, and that the deployer names the
organization or category. erasure.md §4 says "id, origin and description,
never the full URL". The changeset says the same. **Met.**

**AUD-015-A09 (MEDIUM): CLOSED.** All three re-audit criteria from R14 are
met: origin only in code, probe 1 inverted, and the docs updated.

**AUD-015-P04 (LOW): CLOSED.** The code criteria were met in R14, the O-1
part in R16, and A09 now.

**The field name `url`: my recommendation, not a condition.** I recommend
renaming it to `origin` **before release**:

- The API is new in v0.1.5, so the rename costs nothing now. After the
  release it is a breaking change.
- A field called `url` invites a consumer to treat it as the endpoint,
  which it no longer is.
- My probe accessor can change with it; no assertion changes.

If the maintainer keeps `url`, the docs and JSDoc state "origin only",
which is sufficient. **A09 does not depend on this choice.**

**Nits (no finding).**

- `privacy-requirements-v0.1.5.md:1842` still proposes a future recipient
  record with "origin and path". §24.2 supersedes §24 Q8, so the future
  F-11 record should also keep the origin only. This is for Legal when it
  next touches the section.
- **Residual risk (accepted by Legal §24.2):** a credential carried in the
  host name, such as a per-tenant subdomain token, is still part of the
  origin and is exported. I note it in the residual-risk register; no
  action for v0.1.5.

**ADR 0038.** The `<!-- PENDING: ADR-0038 -->` marker is noted. It is the
third marker under the D-47 gate, with Q-03 and Q-05.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto still waits on D01
(IMP-08-R2: the R16 citations, L-1…L-3) and IMP-13.

## R18. Re-audit of IMP-08-R2 (D01, D07, L-M1, Legal L-1/L-2; content `e737aa6`, merge `91b8f22`, D-59)

Pinned worktree at `e737aa6`. There is no `src` change against `8c9ab30`.

**What changed:**

- docs: `erasure.md`, `webhooks.md`, `contacts.md` and ADR 0038;
- tests: `relationships.test.ts`, with two assertions added and none removed (diff checked);
- the checker, `tests/unit/erasure-contract-docs.test.ts`.

**Test evidence.**

- Full default run with a JSON reporter: 2698 passed, 21 skipped (the same
  21), exit 0.
- All 44 cited tests in the four guides passed, and none was skipped. The
  `it.each` template "a %s veto…" expands to 8 passing tests.
- The changed `relationships.test.ts`: 15/15 on PostgreSQL 16, MySQL 8.4
  and MongoDB 7.

### R18.1 AUD-015-D01 (MEDIUM): CLOSED

The four citations from R16.1 now point at tests that prove their rows.

- **Company/deal notes and records** cite `relationships.test.ts` ›
  "deleting a contact applies exactly the declared actions".
  - The seed creates one note per subject (contact, company, deal).
  - The new assertions require the company note and the deal note to remain
    (count 1).
  - The test already asserted that the shared activity record keeps its
    company and deal, with only `contactId` cleared.
- **Deal/company timeline** cites the AUD-015-P05 test and
  `src/core/activity-log.ts`.
- **Segments** cite `src/modules/segments/schema.ts`. I checked it: its
  only reference is `createdByUserId` → `user`. The classification test
  remains for the `segment.*` events.
- **Another scope** now cites the `contacts.test.ts` delete test as well
  as test (d).

The R4.2 D01 criterion is met: every store, each row citing the test that
proves it, every citation run, and the checker green.

### R18.2 AUD-015-D07 (LOW): CLOSED, with one residual

I repeated my mutations myself on the pinned worktree. I restored every
file afterwards, and `git status` was clean.

| Mutation (cited deals test / store table)       | Result                   |
| ----------------------------------------------- | ------------------------ |
| `it.skip(`                                      | 1 of 160 fails           |
| `// it(` (line comment)                         | 1 of 160 fails           |
| `/* it( … */` (block comment, new)              | 1 of 160 fails           |
| enclosing `describe.skip(` (new)                | 1 of 160 fails           |
| `it.skipIf(true)(` (new)                        | 1 of 160 fails           |
| empty evidence cell, and a citation without `›` | 2 of 158 fail            |
| enclosing **`describe.skipIf(true)(`** (new)    | **160/160 pass: missed** |

- **Closure.** The three re-audit criteria of R16.2 are met, so **D07 is
  CLOSED**.
- **Residual, a nit; no finding reopened.**
  - **`describe.skipIf(...)` / `describe.runIf(...)` are not detected**
    as skipped regions. Only `describe.skip`/`.todo` are.
  - **A runtime `ctx.skip()` cannot be seen statically.** Many cited
    erasure tests use one (`runnable(mode)`).
  - **The malformed-citation check covers only the §2 store table**, not
    prose citations.
- **How these are covered today.** The release matrix's skip count is
  pinned and every skip is enumerated (the same 21 since R14.4). My
  JSON-reporter check confirms that no cited test is skipped.
- **Recommendation for DX (optional).** Treat `describe.skipIf`/`.runIf`
  like `describe.skip`.
- **Check (4), the `describe › it` nesting, was not done.** It was
  optional, and I accept that.

### R18.3 L-M1 (and Legal L-3): met. RR-20 option D audit criteria: all met

- **The new table.** §9 now has a MySQL 8.4 and MongoDB 7 table (worst
  cases):
  - at 10,000 rows: MySQL 10,092 / 9,644 ms, MongoDB 7,276 / 8,705 ms;
  - its source is named (`tests/perf/erasure-phases.test.ts`, with the
    adapter variable);
  - it says more than 99 % of the time is the search before the
    transaction, and gives the transaction's own time.
- **Against the source.** The figures match `impl/IMP-04.md` lines 349–355
  exactly.
- **Against my own measurement.** My R10 run (5.7–7.0 s at 10,000 rows) is
  below these worst cases, so the docs do not understate. My R10 split
  (above 99 % in the scan, 19–28 ms in the transaction) agrees.
- **RR-20.** L-M1, L-M2, L-M3 and the register entry are now all met
  (R16.4 and this section). **The audit criteria for closing RR-20 under
  option D are met.** Accepting the residual risk and the index question
  (Q-05, its PENDING marker) remain the maintainer's decision.

### R18.4 Legal L-1 and L-2

- **L-1: met.**
  - `webhooks.md` now says a receiver learns of the deletion only if its
    webhook subscribes to `contact.deleted` (or `"*"`). erasure.md §4
    says the same.
  - The new A04-M1 guard scans `README.md`, `.changeset/` and `docs/`
    (except `docs/legal/`) and fails on an unqualified sentence. Its
    self-test flags the old sentence.
- **L-2: met.**
  - ADR 0038 now carries Legal's text. `contacts.md` is scoped to "a call
    that fails before the delete".
- **Nit for Legal (precision only).** The ADR's "erased by a repeat or the
  next dispatcher run" is right as an "or". The dispatcher redacts only
  events it still fans out or attempts. An event already delivered before
  the failure keeps its stored copy until a repeat, as DX's code note says.
  "Never sent" means never sent again. erasure.md §7 (repeat
  `crmEraseContact`) gives the correct action, so no change is required.

### R18.5 Effect

| Item                 | State                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| AUD-015-D01 (MEDIUM) | **CLOSED**                                                                                        |
| AUD-015-D07 (LOW)    | **CLOSED** (residual nit R18.2)                                                                   |
| RR-20 option D       | Audit criteria met; acceptance and Q-05 remain with the maintainer                                |
| AUD-015-P01 (HIGH)   | Criteria (1)–(5) met; **(6) IMP-13 outstanding; the veto stays ACTIVE**                           |
| AUD-015-P03 (MEDIUM) | Open only for the Q-03 marker                                                                     |
| IMP-08               | **Approved** for content; three PENDING markers remain (Q-03, Q-05, ADR-0038) under the D-47 gate |

**P01's D01 part is satisfied.** The conditional veto now waits only on
P01 (6): the changeset and the upgrade note (IMP-13), including the
subscription upgrade note from R11.

**v0.1.5 stays NOT APPROVABLE** until IMP-13 and the PENDING markers are
resolved.

## R19. Re-check of IMP-06-F1: `url` renamed to `origin` (content `0608f0d`, merge `6462157`, D-62)

Pinned worktree at `0608f0d`. My R17 recommendation was to rename the
field to `origin`.

- **Code.** `CrmContactExportRecipient.url` is now `origin`. The JSDoc is
  unchanged. There is one construction site in `webhookSections`, and the
  erased-events recipients use the same type. No `url` is left in the
  export type, its tests or its docs (`contacts.md`, erasure.md §4, the
  changeset). The remaining `url` hits are webhook-creation inputs.
- **My probe 1.** Only the accessor changed (`.url` → `.origin`). The title,
  the exact value `https://hooks.example.com` and the whole-JSON token check
  are unchanged.
- **Type test.** "names a recipient by its origin, never a url" covers both
  recipient lists and the exported interface.
  - **My mutation:** adding back an optional `url?: string | null` field
    fails it (1 of 7 in the file).
- **Tests.**
  - Default suite: 2699 passed, 21 skipped (the same 21), no type errors.
  - Export tests and my probes: 56/56 on PostgreSQL 16, MySQL 8.4 and
    MongoDB 7.
- **Docs.** `contacts.md` now also says to remove a secret carried in a host
  name before handing the export over. This addresses the residual I noted
  in R17, which Legal took as §24.3.

**Accepted.** No finding changes; A09 and P04 stay closed.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto waits only on (6) IMP-13, and
the D-47 PENDING markers remain.

## R20. Check of IMP-08-R3 (ADR 0038 edge sentence, `dee16d7`) and the checker change `0c44a87`

Pinned worktree at `a96e669`.

### R20.1 ADR 0038, the best-effort failure after the delete

The new text reads: "A failure after the delete is reported. The copies it
leaves are never sent: those not yet delivered are erased by the next
dispatcher run, and the others only by repeating the call (or by
pruning)."

**It agrees with the code for the case I traced in R18.** An event
delivered before the failure:

- is not fanned out again (it is `processed`);
- has no pending delivery, so the dispatcher never re-reads it;
- keeps its stored copy until `crmEraseContact` is repeated or the row is
  pruned.

"Never sent" holds for all leftovers:

- fan-out and every attempt check the subject (`subjectState`);
- the AQ-02 window is the only exception, and it is documented.

**Precision nit (no finding).** "Not yet delivered" is broader than what
the dispatcher erases. It redacts only:

- an event it still fans out (a `pending` outbox row); and
- a delivery whose attempt reaches the final pre-send check.

An attempt ends earlier, as `canceled` or `failed`, without redacting,
when:

- the webhook is disabled (`dispatcher.ts`, "webhook disabled");
- the webhook was deleted (its delivery rows go with it);
- the delivery is past `maxAttempts` (a dead letter).

Those undelivered copies also stay until a repeat or pruning. Each needs
an event written in the window between the best-effort pre-pass and the
delete, plus a final-pass failure, plus one of these states. The required
action is the same in every case: repeat the call until it succeeds
(erasure.md §7). So the operative guidance is right.

Suggested exact wording, if Legal and the Orchestrator want it:

> those with a delivery still pending are erased by the next dispatcher
> run; all others only by repeating the call (or by pruning).

This is not a condition. IMP-08 stays approved.

### R20.2 `0c44a87`: the checker treats `describe.skipIf` / `describe.runIf` as inactive

The change is test-only and stricter. Its self-test now includes both
forms.

**My mutation, repeated** (on the deals test's enclosing `describe`):

| Mutation                 | Result                                   |
| ------------------------ | ---------------------------------------- |
| `describe.skipIf(true)(` | 1 of 160 fails                           |
| `describe.runIf(false)(` | 1 of 160 fails                           |
| unmutated                | 160/160 pass; files restored, tree clean |

**The R18.2 residual nit is resolved.** A runtime `ctx.skip()` remains
outside a static check. The pinned skip count and the JSON-reporter check
cover it (R18.2).

**v0.1.5 stays NOT APPROVABLE.** The P01 veto waits only on (6) IMP-13, and
the D-47 PENDING markers remain.

## R21. Audit of IMP-09, the integrator privacy guide (`docs/guides/privacy.md`; head `b9a440c`)

Pinned worktree at `b9a440c`. The change is docs and tests only (no `src`).

**Tests I ran.**

- The guide's own tests: claims guard, evidence checker, docs-examples,
  the `privacy-guide.test-d.ts` type test and
  `privacy-guide-recipes.test.ts`: 250 passed, no type errors.
- **Matrix run 11, reproduced independently.** My full suite at
  `a96e669` gives 2699 passed and 21 skipped on PostgreSQL 16, MySQL 8.4
  and MongoDB 7, each with exit 0. The MongoDB counters are identical to the
  Orchestrator's (17,577 inserts, 6,126 commits).
- **New probes:** `tests/audit/imp09-privacy-guide-probes.test.ts`, two
  probes, both passing on every adapter (default, PostgreSQL, MySQL,
  MongoDB).

### R21.1 The F-10 recipient lookup finds nothing (new AUD-015-D08, MEDIUM)

`recipientsAfterErasure` (§4) parses each outbox row and tests
`payload.erased === true`. The library does not store the payload that
way:

- `encodeOutboxPayload` wraps the JSON text in an object, so a stored row
  holds `{ json: "<text>" }`;
- the erasure marker is stored the same way (`webhooks/erasure.ts:136`);
- after the guide's `JSON.parse`, `payload.erased` is therefore always
  `undefined`.

The recipe returns an empty list on every adapter. The type test compiles
it, but cannot catch this: the payload is untyped. DX's runtime test does
not run this recipe.

- **Requirement:** R-13 / Legal §24.1 (2) and F-10. After an erasure, the
  deployer's own query of the delivery rows answers "which receivers got
  the data" (GDPR Art. 15(1)(c)). The guide itself says an error must never
  be read as "nothing found".
- **Reproduction:** probe 1. A contact is created, its event is delivered,
  and the contact is erased. The stored truth, read with
  `parseStoredOutboxPayload`, has the erased events with a `succeeded`
  delivery. The guide's recipe, copied verbatim, returns `[]`.
- **Impact:** a deployer answering an access request after an erasure
  concludes, silently, that no receiver got the data. The primary path
  (export first, then erase; `crmExportContactData` lists recipients) is
  correct. This is why the severity is MEDIUM, not HIGH.
- **Corrective action:**
  - Decode the wrapper. I verified this fix on all four adapters: the
    corrected recipe returns exactly the stored deliveries. The code is:

    ```ts
    const stored = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    const payload = typeof stored?.json === "string" ? JSON.parse(stored.json) : undefined;
    ```

    Alternatively, export a small parse helper, so deployers do not depend
    on the storage shape at all.
  - Add the recipe, verbatim, to `privacy-guide-recipes.test.ts` as a
    runtime test.
  - The label "the shape may change in a minor release" is adequate once the
    recipe is right. It should name the wrapper as part of that shape.
- **Re-audit:** I invert probe 1 (the guide's recipe returns the
  `succeeded` delivery), and the new runtime test passes on every adapter.

### R21.2 The restriction hook's stated scope is too broad (new AUD-015-D09, LOW)

The guide says: "The hook covers updates of the contact through the CRM's
API only." The contact `beforeUpdate` hook runs only in `updateContact`
(`contacts/service.ts:475`).

These API calls change a restricted contact, or its links, without that
hook:

- `crmLinkContactUser` / `crmUnlinkContactUser`. They write the contact's
  own `linkedUserId` and have their own `beforeLinkUser` /
  `beforeUnlinkUser` hooks.
- `crmAssignTag` / `crmUnassignTag`, with the tag hooks `beforeAssign` /
  `beforeUnassign`.
- `crmLinkDealContact` / `crmUnlinkDealContact`, with the deal hooks
  `beforeLinkContact` / `beforeUnlinkContact`.
- Delete and erase (`beforeDelete`). Not blocking these is probably
  intended; the guide should say so.

The guide's list of what the hook does not stop covers reads, exports,
notes and activity records, `crmTrackActivity` and the deployer's own code.
It does not name these calls.

- **Requirement:** R-13 / legal §27 F-6, the restriction recipe (Art. 18).
- **Reproduction:** probe 2. With the guide's hook, `crmUpdateContact` is
  refused with `CONTACT_RESTRICTED`. But linking a user, assigning a tag and
  linking a deal all succeed, and the stored `linkedUserId`, `contactTag`
  and `dealContact` rows confirm it.
- **Impact:** a deployer who relies on the stated scope believes changes to
  a restricted contact are refused, while three API paths still change it.
- **Later commit `45ea36f`** (Legal §27.2 wording) only moves this
  sentence into its own paragraph; D09 is unchanged.
- **Corrective action:** either extend the recipe with the six veto hooks
  above, or list these calls (and deletion) as not covered by the hook.
- **Re-audit:** the text matches probe 2. If the recipe is extended, probe 2
  is inverted and passes.

### R21.3 Claims checked and found correct

- **§1, "sends nothing to its maintainers".** The cited T-EGRESS test
  scans every `src` file for network modules and globals, allowing only the
  webhook transport (audited in R4). The claim is scoped to "the library",
  which is accurate. Better Auth's own telemetry is opt-in (off by default)
  and outside that scope.
- **The `isNull` rule.** `engine.ts:443` refuses an attribute `isNull`
  nested under `or`. At the top level, a top-level `and`'s conjuncts are
  applied as an exclusion (`engine.ts:559`). The guide's segment uses it
  that way, and DX's runtime test shows it works (objected, restricted, no
  consent and withdrawn are excluded; lifted is included).
  - **Nit:** "top level" means "directly, or in the filter's top-level
    `and`". The pending `query.md` fix should say so.
- **§12 and the claims allowlist.** There is one pair, in §12, and the only
  other pair is in the exempt `docs/legal/`. The guard rejects unpaired,
  nested or section-spanning markers. Outside the pair, the guard passes.
- **`[u]` markers.** They follow Legal's register. DSG-AT § 1 uses Legal's
  "wording checked, reading not settled" text. C-703/25 P is correct (my
  earlier EUR-Lex spot check). I make no applicability decision.
- **The cited tests.** §5, the timeline deleted with the contact; §10, user
  deletion keeps the data and clears references; the outreach and
  restriction recipes. They exist and pass, and are checked by the evidence
  checker.

### R21.4 Nits (no finding)

- **§4.** "The calls below … are server-only" is not true for
  `crmUpdateContact`, which has an HTTP route under `authorize`. Only the
  export and the erasure are server-only.
- **The runtime test copies the hook.** `privacy-guide-recipes.test.ts`
  tests its own copy of the hook and filter. `docs-examples` keeps only the
  type-test copy identical to the guide. A drift between the guide and the
  runtime copy would go unnoticed. Consider importing one shared copy, or
  checking that the runtime copy matches too.

### R21.5 Verdict

**IMP-09: NOT APPROVED.**

- AUD-015-D08 (MEDIUM) must be fixed.
- AUD-015-D09 (LOW) should be fixed with it.
- The rest of the guide is accurate where I checked it.

**v0.1.5 stays NOT APPROVABLE.** The P01 veto waits on (6) IMP-13, and the
D-47 PENDING markers remain (the guide adds a Q-03 marker in §5).

## R22. Audit of IMP-13, the release text (`3bf3f04`, D-75); and check of `5fd372a`

### R22.1 `5fd372a` (ADR 0038 §26.2, `query.md`)

- **ADR 0038:** the paragraph now carries my R20 wording exactly ("those
  with a delivery still pending are erased by the next dispatcher run; all
  others only by repeating the call (or by pruning)"). It agrees with the
  dispatcher. **Accepted.**
- **`query.md`:** an attribute `isNull` inside an `or` is rejected with
  `400 INVALID_QUERY`. This matches `engine.ts` (`invalid()` →
  `BAD_REQUEST`, `INVALID_QUERY`). "Top level" still needs "or in the
  filter's top-level `and`" (R21 nit, routed in IMP-09-R2).

### R22.2 IMP-13: what I checked (pinned worktree at `3bf3f04`)

Five changesets, including the new `upgrade-notes-0-1-5.md`, and the new
`tests/unit/changeset-citations.test.ts`.

**Tests.** The full default suite at `3bf3f04` gives 2782 passed, 21
skipped (the same 21), no type errors, exit 0. This reproduces DX's
figure.

**Claims against v0.1.4 and the code.**

| Claim                                                                                                                      | Evidence                                                                                                                                                       | Verdict      |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| "No API is removed"                                                                                                        | Every `export` declaration in `src` at `v0.1.4` (648) still exists at `3bf3f04`; no endpoint is removed; `src/index.ts` is unchanged                           | **Correct**  |
| New error codes: `CONTACT_ERASURE_FAILED`, `WEBHOOK_EVENT_ERASED`, `CONTACT_EXPORT_FAILED`                                 | `src/core/errors.ts` diff against `v0.1.4`: exactly these three are added                                                                                      | **Correct**  |
| DX's correction: `500 CONTACT_ERASURE_FAILED` does not depend on the outbox mode                                           | `erasing()` wraps `discover()` before the transaction and `eraseIn(trx)` inside it in both modes; the failure-injection test runs under `describe.each(modes)` | **Verified** |
| Activity records: "records created after this hook pre-check are erased without a before-hook"                             | `contact-erasure-activity-records.test.ts:413`                                                                                                                 | Correct      |
| `crmEraseContact` stores `contact.deleted` only if a webhook subscribes                                                    | `outbox.ts:101` (subscription gating); the `deletedEventRecorded` JSDoc                                                                                        | Correct      |
| Warning log: webhook id and event names only; not for `"*"` or `contact.deleted` subscribers                               | R11 (A04-S1)                                                                                                                                                   | Correct      |
| Best-effort: a failure after the pre-check can leave the contact with events erased; a repeat completes                    | my R13 probe 3; erasure guide §7                                                                                                                               | Correct      |
| A failure after the commit is reported after the `afterDelete` hooks and the handler                                       | `service.ts:921–939`; test H-1                                                                                                                                 | Correct      |
| Export, prune and warning changesets                                                                                       | R14, R17, R19 (export), R7/R11 (prune), R11 (warning)                                                                                                          | Correct      |
| Known limitations (whole-scope read, recipient history bounded by retention, receivers, `crmDeleteContact` keeps the text) | erasure guide §4, §6, §9; privacy guide §4                                                                                                                     | Correct      |

**The checks guard the text.** I ran three mutations on
`upgrade-notes-0-1-5.md` and restored the file each time:

| Mutation                                             | Result                        |
| ---------------------------------------------------- | ----------------------------- |
| a broken anchor (`#8-contacts-deleted-before-0-1-5`) | 1 of 138 fails                |
| one bullet's citation removed                        | 1 of 137 fails                |
| "This release makes you GDPR compliant." added       | 1 of 138 fails (claims guard) |

**Forbidden claims.** None. The claims guard covers `.changeset/`, as the
third mutation shows.

**PENDING markers.** Q-05 appears in three changesets, next to "No
migration is needed". This is consistent with D-47.

### R22.3 What is missing for P01 (6)

The P01 (6) criterion is that the changeset and upgrade note describe the
behaviour change without a forbidden claim. R18 added the R11 subscription
note to it.

- **Met:** the behaviour change of `crmDeleteContact`, the precedence of
  erasure over at-least-once delivery, the outbox modes, retry `409`, the
  new server-only APIs, legacy residue, and receivers.
- **Not yet met: the R11 note.** The upgrade note says the new warning is
  logged by `crmCreateWebhook` and `crmUpdateWebhook`. It does not say that
  **webhooks created under 0.1.4 are never checked** (R11.2 gap 1: there is
  no start-up check). An upgrading deployer reads "you will be warned" and
  is not warned for the webhooks it already has.

  Required: one sentence in the upgrade note, for example:

  > Existing webhooks are not checked: review the subscriptions of webhooks
  > created before 0.1.5 and add `contact.deleted` where they receive
  > contact data ([erasure guide §4](docs/guides/erasure.md#4-receivers)).

### R22.4 Nits (no finding)

- **Outbox modes bullet.** In `contact-delete-erases-webhook-events.md` it
  attaches `500 CONTACT_ERASURE_FAILED` to the best-effort mode only. DX
  verified, and I confirmed (R22.2), that it is mode-independent; in
  `"transactional"` mode the delete rolls back. Say "in either mode".
- **"Code that reads stored outbox rows directly finds the erasure
  marker".** The marker sits inside the same `{ json: "<text>" }` wrapper
  as every payload (unchanged since v0.1.4). Saying so prevents the D08
  mistake.
- **Relative links.** `package.json` `files` ships `CHANGELOG.md` but not
  `docs/`, so the CHANGELOG's relative `docs/…` links resolve only on
  GitHub. Consider absolute links pinned to the release tag.
- **Editorial.** The R15 suggestion (shorter points) has been applied.

### R22.5 Verdict

**IMP-13: accurate; one sentence missing (R22.3).** With it, P01 (6) is
met, AUD-015-P01 can be closed, and the conditional veto lifted.

**v0.1.5 stays NOT APPROVABLE** until:

- the R22.3 sentence is added and I verify it;
- IMP-09-R2 (D08, D09) is accepted;
- the D-47 PENDING markers (Q-03, Q-05, ADR-0038) are resolved.

Legal's review of IMP-13 (M-5, C-1…C-3) runs separately.

## R23. Re-audit of IMP-09-R2 (D08, D09) and IMP-13-R1 (P01 (6)); head `75f9a40`, D-80

Pinned worktree at `75f9a40`. The commits after it up to `ce40ac6` (D-81)
change only `.coordination/` and `docs/legal/`, so this audit covers the
code, tests and user documentation at `ce40ac6`. No `src` file changed
since `dc61514` (R22).

### R23.1 My probe harness (DX change to `tests/audit/imp09-privacy-guide-probes.test.ts`)

- **Cause confirmed.** At `dc61514` my file gave 13 `error TS` in
  `pnpm -s typecheck` (for example `Property 'crmCreateWebhook' does not
  exist…`). Casting the whole options object to `never` erased the plugin's
  endpoint types. `pnpm -s lint` did not catch it; I now run typecheck
  before I commit probes.
- **The change.** DX casts only `hooks` (`hooks: (hooks ?? {}) as never`)
  and leaves the options typed. That fixes the cause and nothing else.
- **Assertions intact.** I read the diff. Both probes are inverted as R21
  required:
  - Probe 1 unwraps `{ json }` and asserts that the found deliveries equal
    the stored truth, `succeeded` included.
  - Probe 2 adds the six veto hooks and asserts that the three calls
    reject with `CONTACT_RESTRICTED`, `linkedUserId` stays `null`, and the
    `contactTag` and `dealContact` counts stay 0.

  **Accepted.**

### R23.2 D08: the F-10 recipe (`docs/guides/privacy.md` §4)

- **Text.** The recipe now unwraps the stored `{ json: "<text>" }` before
  it reads `erased`. Its comment names the wrapper and says that the shape
  may change in a minor release. The compiled copy in
  `tests/type-tests/privacy-guide.test-d.ts` is identical, and
  `docs-examples.test.ts` keeps it so.
- **The runtime test runs the guide's own block.** `tests/helpers/guide-code.ts`:
  - `guideBlock` reads the Markdown file and requires exactly one
    ` ```ts ` block containing the marker.
  - `runGuideCode` transpiles that block with `typescript` and evaluates
    it, passing in the names it uses (`auth`, `CRM_MODELS`, …).

  So no copy can drift from the text.
- **The test asserts** that the subject's recipients are found (webhook id,
  `succeeded` with `deliveredAt`) and that another contact gives `[]`.
- **Mutation.** I reverted the unwrap in `privacy.md` only, back to the R21
  text. The test fails on sqlite and memory (2 failed). Restored.
- **On every adapter.** Run R23.5 below: the test and my probe 1 pass on
  PostgreSQL 16, MySQL 8.4 and MongoDB 7.

**AUD-015-D08 CLOSED.**

### R23.3 D09: restriction hooks (`privacy.md` §5)

- **Text.** The recipe adds `beforeLinkUser`, `beforeUnlinkUser`, tag
  `beforeAssign`/`beforeUnassign` and deal
  `beforeLinkContact`/`beforeUnlinkContact`.
  - The guide says the tag and deal hooks get only the contact's id. This
    is true: `tags/service.ts:352-353` passes `{ tag, entityType, entityId }`,
    and `hooks.ts:252` passes `{ deal, contactId, role }`.
  - So the guide reads the mark from storage. Its `isRestricted` carries
    the "shape may change" caveat and handles 1/0 booleans.
- **The runtime test** runs the guide's block through `runGuideCode`, and
  takes the hooks from the options the block passes to `crm`. It asserts:
  - the six refusals: adding to a fresh restricted contact, removing from
    a contact restricted after linking;
  - storage unchanged: link, tag and deal-link counts, and `linkedUserId`;
  - the same calls succeed for an unrestricted contact;
  - delete and erase stay possible.
- **Mutations of the guide text,** each restored after the run:

  | Mutation                                                         | Result                                                    |
  | ---------------------------------------------------------------- | --------------------------------------------------------- |
  | `isRestricted` always returns `false` (tag and deal hooks inert) | test fails (2 failed)                                     |
  | `beforeUnlinkUser` condition never true                          | test fails                                                |
  | `beforeLinkUser` condition never true                            | test fails                                                |
  | a hook name misspelt                                             | fails at start-up (`CrmConfigurationError: unknown hook`) |

- **Delete and erase.** The guide states that the recipe deliberately does
  not block them, and gives the Art. 18(1)(b)/(c) caution. It offers a
  `beforeDelete` veto, and a test proves that this veto stops both
  `crmDeleteContact` and `crmEraseContact` until it is lifted. Whether the
  caution is legally sufficient is Legal's call (Legal accepted it in
  §28.1); the behaviour it describes is accurate.
- **Nit (no finding).** "The hooks cover only the calls named above" is
  accurate. The list of what they do not stop could also name the
  cascades that change a restricted contact without any contact call:
  - deleting its company sets `companyId` to null
    (`companies/service.ts:358`);
  - deleting a tag or deal removes its assignments or links;
  - deleting the linked Better Auth user clears `linkedUserId`
    (`core/user-cleanup.ts`).

  Suggested addition: "…or changes caused by deleting its company, a tag,
  a deal or its linked user."

**AUD-015-D09 CLOSED.**

### R23.4 IMP-13-R1 and AUD-015-P01 (6)

- **R22.3 sentence.** It is present verbatim in
  `.changeset/upgrade-notes-0-1-5.md` under "New warning log". It is true:
  no `src` file changed since R22, and there is still no start-up check of
  existing webhooks.
- **Nit (b).** `contact-delete-erases-webhook-events.md` now says "In
  either mode, the call fails with `500 CONTACT_ERASURE_FAILED`". This
  matches R22.2.
- **Nit (c).** The upgrade note says the marker sits "inside the same
  `{ json: "…" }` wrapper as every stored payload". This is true (R22.4).
- **Legal I-13-M1.** "Never expose it/them on a route without your own
  authentication, authorization and, for requests from data subjects,
  identity verification" now appears in the upgrade note and in the
  `contact-data-export` and `contact-delete-erases-webhook-events`
  changesets. It is consistent with the code (server-only, no route, no
  `authorize`; R5) and with privacy.md §4.
- **Relative links (F-14).** These are kept, as the maintainer decided.
  `changeset-citations.test.ts` still resolves every link and anchor
  (green in R23.5). My R22.4 note about the npm CHANGELOG remains a
  suggestion only.
- **No forbidden claim.** The claims guard covers `.changeset`, and it
  passes.

With R22.3 met, every P01 re-audit criterion (1)–(6) is met (R18, R22,
R23).

**AUD-015-P01 CLOSED. My conditional veto on P01 is lifted.** This
satisfies VETO-LEG-001 condition (1) from the audit side. Whether the veto
lifts is recorded by Legal and the Orchestrator.

### R23.5 Test evidence (`75f9a40`)

| Run                                                                | Result                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `pnpm -s typecheck`                                                | 0 `error TS`                                                                |
| default (sqlite and memory), `pnpm -s vitest run`                  | 2799 passed, 21 skipped; type errors: none                                  |
| PostgreSQL 16 (`CRM_TEST_ADAPTERS=postgres`)                       | 2799 passed, 21 skipped                                                     |
| MySQL 8.4                                                          | 2799 passed, 21 skipped                                                     |
| MongoDB 7                                                          | 2799 passed, 21 skipped (Mongo counters: 17,712 inserts, 6,199 commits)     |
| `privacy-guide-recipes` and my IMP-09 probes, verbose, per adapter | all 7 pass on PostgreSQL, MySQL and MongoDB (each run also includes memory) |

The default count matches DX's reported 2799/21. The three DB runs are my own at the commit of the
Orchestrator's run 13 (started, no result recorded in `01-status.md` at
`ce40ac6`); run 13 should give the same counts.

### R23.6 Status after R23

| Item                             | State                                                     |
| -------------------------------- | --------------------------------------------------------- |
| AUD-015-P01 (HIGH)               | **CLOSED** (R23.4); conditional veto lifted               |
| AUD-015-D08 (MEDIUM)             | **CLOSED** (R23.2)                                        |
| AUD-015-D09 (LOW)                | **CLOSED** (R23.3)                                        |
| AUD-015-P03 (MEDIUM)             | Open only for the Q-03 marker                             |
| AUD-015-A04 (LOW)                | Pending Q-04                                              |
| AUD-015-D02, P05, P06, Q01 (LOW) | Open (unchanged)                                          |
| RR-20 option D                   | Audit criteria met; acceptance (Q-05) is the maintainer's |

**v0.1.5 stays NOT APPROVABLE** until the D-47 PENDING markers are resolved. At
`75f9a40` there are seven: Q-03 in `retention.md:70` and `privacy.md:186`;
Q-05 in three changesets and `erasure.md:299`; ADR-0038. The LOW items, Q01 on the release commit
and D02 with CI follow at release time. No HIGH or MEDIUM finding remains
open apart from P03, which waits only on its marker.

## R24. Audit of IMP-11 (`docs/guides/scope-purge.md`; content `8fac3d9`, head `7976a32`, D-84)

Pinned worktree at `7976a32`. No `src` file changed since `75f9a40`
(R23). Re-checked at `cab3f8d` (D-86, IMP-12 submitted): the D10 lines
in both guides are unchanged, IMP-12's new read in `privacy.md` passes a
`limit`, and my probes pass 10/10 there. My probes are in `tests/audit/imp11-scope-purge-probes.test.ts`.
They run the guide's block through `tests/helpers/guide-code.ts`, and
wrap the adapter where a probe has to inject a failure or a write. Each
probe asserts the behaviour I observed (`OBSERVED`), so that it fails once
the behaviour is corrected.

### R24.1 What is correct

- **Model coverage.** The 13 scoped models and the 5 link models together
  are exactly the 18 `CRM_MODELS` (`src/core/schema.ts:12`). The link
  models have no `scopeId` (`tags/schema.ts:50-105`,
  `deals/schema.ts:55-75`), so they can only be reached through the
  records they link, as the guide says.
- **Order.** Links are deleted first, then deliveries before stored events
  and webhooks, values before definitions, and the subject rows (notes,
  timeline, records) before contacts, companies and deals. This matches
  every `references` declaration (`cascade` / `set null`). It also works
  where the database enforces none of them.
- **No reach into another scope.** In every probe and on every adapter,
  every row left after purging `tenant-a` belongs to `tenant-b`, id for
  id. That includes 501 bulk contacts with tags. Link rows are found by
  ids of the scope's own records. Tag assignments and deal links are
  scope-checked in the services, so a link never joins two scopes.
- **"Not one transaction; rerun continues": verified.** I injected a
  failure at the `crmContact` delete (after links, deals and the rest were
  gone), then a second one in the link phase (`crmDealContact`). Purge
  rejected both times. A third run left zero rows of the scope, and
  `tenant-b` was unchanged. This holds on every adapter.
- **Disabled modules.** With only contacts and tags enabled, `scopeRows`
  reads `crmContact`, `crmTag` and `crmContactTag`, and the purge skips
  everything else and completes.
- **Hooks and events.** The purge calls only `adapter.deleteMany`, so it
  runs no CRM hook and writes no event, as stated. The §5 citation
  resolves (`relationships.test.ts:337`).
- **DX's test** runs the guide's block as written. It covers one row per
  model in two scopes, coverage of all `CRM_MODELS`, zero rows by scope and
  by prior id, the other scope unchanged, and idempotency. It passes on
  PostgreSQL 16, MySQL 8.4 and MongoDB 7 (R24.4); DX had run only default
  and PostgreSQL.

### R24.2 New finding AUD-015-D10 (MEDIUM): reads without `limit` return at most 100 rows

- **Requirement.**
  - IMP-11 / LEG-011 (R-08): `scopeRows` reads every CRM row of the scope,
    so it can be returned to the customer (Art. 28(3)(g)), and it is the
    step 4 check.
  - IMP-09 / F-10: `recipientsAfterErasure` lists the recipients to inform
    (Art. 17(2), 19).
- **Affected code.** These are documentation recipes; there is no `src`
  change.
  - `docs/guides/scope-purge.md` `scopeRows`, link phase: `adapter.findMany({ model, where: [{ field, operator: "in", value: ids… }] })`
    passes no `limit`.
  - `docs/guides/privacy.md` `recipientsAfterErasure`, delivery read
    (around line 161): same pattern.
  - Better Auth falls back to `options.advanced.database.defaultFindManyLimit ?? 100`
    (`@better-auth/core/dist/db/adapter/factory.mjs:608`, 1.7.28).

  Each call therefore returns at most 100 rows, with no sign that more
  exist. The id lists are chunked to 500 and 100, but one chunk can match
  far more link or delivery rows than that.
- **Evidence.** These are the OBSERVED values on every adapter:

  | Probe                                                                       | sqlite | memory | PG 16 | MySQL 8.4 | Mongo 7 |
  | --------------------------------------------------------------------------- | ------ | ------ | ----- | --------- | ------- |
  | `scopeRows` contactTag rows, of 502 stored                                  | 184    | 102    | 102   | 102       | 102     |
  | `recipientsAfterErasure` deliveries, of 120 stored (2 webhooks × 60 events) | 100    | 100    | 100   | 100       | 100     |

  The purge itself is not affected. Its id reads page with an explicit
  `limit`, and `deleteMany` has none. After the purge no row of the scope
  is left; the paging probe checks every model.
- **Reproduction.**
  - Scope purge: 501 contacts tagged with one tag, then
    `scopeRows("tenant-a")[crmContactTag].length` (expected 502).
  - Privacy recipe: two `"*"` webhooks, 60 contact updates, dispatch, then
    `crmEraseContact` and `recipientsAfterErasure` (expected 120).
- **Impact.** Both readouts are silently incomplete.
  - A deployer returning a leaving customer's data hands over part of its
    tag and deal links.
  - The step 4 check can show fewer leftover link rows than there are.
    After a completed purge the lists are empty either way, so this does
    not hide a failed purge's main rows.
  - The F-10 recipe lists at most 100 deliveries per 100 erased events.
    With more than one webhook, some recipients that received the person's
    data are missing from the list the deployer uses to notify them.

  There is no defect in the library's own calls: `src` has no `findMany`
  without `limit` (I checked mechanically).
- **My own miss.** I accepted the recipient lookup in R23.2 after checking
  the wrapper fix, with one webhook. D08's own criterion (the `{ json }`
  wrapper) stays met, and D08 stays closed. This is a separate defect.
- **Corrective action.**
  1. Page every link and delivery read with an explicit `limit` and
     `offset` (with `sortBy: id`), looping until a short page, as the
     scoped reads already do.
  2. Add a test case with more than 100 matching rows per chunk to
     `scope-purge-guide.test.ts` and `privacy-guide-recipes.test.ts`, run
     from the guides' blocks.
  3. Optional: a guard test that rejects a `findMany(` without `limit` in
     a `docs/**/*.md` `ts` block.
- **Re-audit.** I invert my two probes: `scopeRows` returns 502 and the
  recipients equal the stored delivery rows. They must pass on all five
  adapters. I also check that the DX tests fail when the paging is
  removed.
- **Blocking:** yes (MEDIUM). Both guides carry a legal-facing claim
  ("reads every CRM row of the scope"; the recipient list).

### R24.3 New finding AUD-015-D11 (LOW): a link row written during the purge can stay behind, unseen by the check

- **Requirement.** Guide §1: "A write during the purge can leave rows
  behind; the check in step 4 finds them."
- **Affected text.** `scope-purge.md` §1 and §4. Link rows are found only
  through their parent records.
- **Evidence.** My probe wraps the adapter: after the link phase, at the
  first scoped delete, it writes a `crmContactTag` row of a scope contact
  and tag. It then runs the step 4 check.

  | Adapter                    | Step 4 check empty | Link row left                                |
  | -------------------------- | ------------------ | -------------------------------------------- |
  | sqlite, PG 16              | yes                | 0 (the database's FK cascade removed it)     |
  | memory, MySQL 8.4, Mongo 7 | yes                | **1**, referencing a deleted contact and tag |

  MySQL's result is for the schema as the repo's test harness creates it.
- **Impact.** On those adapters the check reports success while a row
  linking a deleted contact and tag remains. It holds two ids and a date,
  and no other personal data. A rerun cannot find it either, because its
  parents are gone. The guide's own precondition (stop all writes) avoids
  it. That is why this is LOW.
- **Corrective action.** Reword §1. On databases that do not cascade
  foreign keys (MongoDB and, as tested, MySQL), a link row written during
  the purge can remain where neither the check nor a rerun finds it, so
  stopping writes is required, not advisable. Alternatively, add an
  optional orphan scan of the five link tables.
- **Re-audit.** I read the text; my probe stays as is (observed
  behaviour).

### R24.4 Test evidence (`7976a32`)

| Run                                                                       | Result                                                                             |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm -s typecheck`                                                       | 0 `error TS`                                                                       |
| default suite (without my new probe file)                                 | 2813 passed, 21 skipped; type errors: none (matches DX)                            |
| `scope-purge-guide.test.ts` + my probes (6 + 10 per run, memory included) | 16/16 on PostgreSQL 16, MySQL 8.4 and MongoDB 7; 10/10 probes on sqlite and memory |

### R24.5 Verdict and status

**IMP-11: NOT APPROVED.** The procedure is correct:

- it is complete over the 18 models;
- the deletion order is correct;
- it never reaches another scope;
- a rerun after a failure completes it.

D10 must be fixed in both guides. D11 needs a sentence.

| Item                             | State                                                          |
| -------------------------------- | -------------------------------------------------------------- |
| AUD-015-D10 (MEDIUM)             | **New**, open: `scope-purge.md` and `privacy.md` (R24.2)       |
| AUD-015-D11 (LOW)                | **New**, open (R24.3)                                          |
| AUD-015-D08 (MEDIUM)             | Stays CLOSED (its own criterion is met; the new defect is D10) |
| AUD-015-P03 (MEDIUM)             | Open only for the Q-03 markers                                 |
| AUD-015-A04 (LOW)                | Pending Q-04                                                   |
| AUD-015-D02, P05, P06, Q01 (LOW) | Open (unchanged)                                               |

**v0.1.5 stays NOT APPROVABLE:**

- D10 (MEDIUM) is open;
- the seven D-47 PENDING markers are not resolved;
- the release-commit checks have not run.

## R25. Audit of IMP-12 (`a1e774e`) and IMP-11-F1 (`5a37abf`); head `3433681`, D-86/D-87

Pinned worktree at `3433681`. No `src` file changed since `75f9a40`. Up to
`fdcf3ca` (D-90) only `.coordination/`, `docs/legal/` and my own R24
probe changed; IMP-09-F3 is a ruling with no guide or test change yet. My
probe is in `tests/audit/imp12-user-scrub-probes.test.ts`. It runs the
guide's `scrubUserIdFromTimeline` block through
`tests/helpers/guide-code.ts` and asserts the behaviour I observed.

### R25.1 privacy.md §10: user ids kept after a user delete; `scrubUserIdFromTimeline`

- **Built-in type list: complete.** In `src/core/activity-log.ts:35-61`,
  the only built-in timeline types that hold a Better Auth user id are:
  - `crm.contact.linked` and `crm.contact.unlinked` (`userId`);
  - `crm.contact.owner_changed`, `crm.company.owner_changed` and
    `crm.deal.owner_changed` (`from`, `to`).

  The other 13 types hold stage names, field names, or company and contact
  ids. The guide names exactly these five.
- **Can the deep replace damage an unrelated value? No.** It replaces only
  values that are strictly equal to the id (`value === userId`), at any
  depth in objects and arrays. My probe ran on all five adapters, with two
  scopes:
  - whole values, nested values and array items are replaced in both
    scopes (so it covers every scope, as stated);
  - numbers, booleans, `null` and other strings keep their type and value;
  - an entry that does not hold the id is not rewritten (it is equal
    before and after);
  - `properties` is a `json` field (`activities/schema.ts:42`), and the
    update round-trips on PostgreSQL, MySQL and MongoDB.
- **The flip side: new AUD-015-D13 (LOW).**
- **DX's test** runs the block as written. It covers the residue before,
  then the id gone, the owner's id kept, the entries kept, and the repeat
  returning 0. It passes on all five adapters.

### R25.2 New finding AUD-015-D13 (LOW): the scrub keeps the id inside longer text and as a key

- **Requirement.** privacy.md §10: "To remove the id from the timeline,
  replace it in every entry".
- **Affected text.** The `scrubUserIdFromTimeline` recipe and the sentence
  before it.
- **Evidence.** These are the OBSERVED values on sqlite, memory, PG 16,
  MySQL 8.4 and Mongo 7, in a `crmTrackActivity` entry:
  - `text: "assigned by <id>"` and `prefixed: "user:<id>"` keep the id;
  - a property _named_ by the id (`{ "<id>": true }`) keeps it.

  The pre-check matches the quoted id, so a key also counts as a hit. A
  second run therefore reports `changed = 2` and rewrites both entries
  without changing anything.
- **Impact.** Built-in entries are fully handled, because they hold the id
  only as a whole value. Entries that the deployer's own code writes may
  keep the id after the deployer believes it was removed. The returned
  count overstates what changed.
- **Corrective action.** Say what the recipe replaces: "values that are
  exactly the id; an id inside longer text, or used as a property name, is
  not changed: search your own entry types for it". Optionally, count only
  entries whose value changed.
- **Re-audit.** I read the text, and my probe stays as is.

### R25.3 security.md user-reference table: "Declared in"

- **The table is correct today.** All nine fields are declared with
  `references: { model: "user", onDelete: "set null" }` in the files the
  column names. This matches the nine `user` references in the schemas
  (R24.1 list; `crmReferencesTo(resolved, "user")` in `plugin.ts:183`).
  `user.delete.after` applies them.
- **New AUD-015-D12 (LOW): the guard checks file existence only.**
  - **Requirement.** IMP-12, the new column "checked by the evidence
    checker".
  - **Evidence.** I mutated `security.md` and ran
    `tests/unit/erasure-contract-docs.test.ts` after each change (restored
    afterwards):

    | Mutation                                                              | Result       |
    | --------------------------------------------------------------------- | ------------ |
    | segments row cites `src/modules/notes/schema.ts` (exists, wrong file) | 188/188 pass |
    | `crmWebhook.createdByUserId` row removed                              | 188/188 pass |
    | segments row cites a missing file                                     | 1 failed     |

  - **Impact.** A new user reference added to a schema, or a row pointing
    at the wrong file, leaves the table green. The table is the
    documented answer to "what happens to a deleted user's data".
  - **Corrective action.** Compare the table's rows with
    `crmReferencesTo(<all modules on>, "user")` (model and field), and
    check that each cited file declares that field with `set null`.
  - **Re-audit.** I repeat the first two mutations; each must fail.

### R25.4 privacy.md §2 (special categories) and §5 (cascades)

- **§2.** Every free-text field the list names exists in the schemas: the
  `description` of contacts, companies, deals, tags and segments; `jobTitle`;
  deal and tag `name`; note `content`; record `title` and `description`.
  **Nit.** Also name segment `name`, which a segment like "patients on X"
  turns into a special-category statement, and the deal-contact `role`.
- **§5 cascades (my R23 nit).** The text names all five effects. The cited
  test asserts each one, the attribute-definition delete included, on all
  five adapters. It is labelled as a record of behaviour, not a guard,
  which is accurate. **Nit closed.**

### R25.5 SECURITY.md and issue forms

- The SECURITY.md paragraph and the bug form's "no real personal data"
  checkbox are accurate and useful.
- **Nit.** `config.yml` has `blank_issues_enabled: true`, so a reporter
  can bypass the form and its checkbox. The feature-request form has no
  personal-data note.

### R25.6 IMP-11-F1 (scope-purge.md prose, Legal §29)

- The change is prose only; the code block is unchanged.
- The new "give the customer the list of webhook receivers" bullet relies
  on `crmWebhook` and `crmWebhookDelivery` as `scopeRows` reads them.
  These are scoped models, read in pages with a `limit`, so D10 does not
  affect them.
- The users and backups sentences in §5 are consistent with the code.
- **D10 and D11 are unchanged**, and both stay open (R24). The §1 sentence
  of D11 is still there.

### R25.7 Test evidence (`3433681`)

| Run                                                                       | Result                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm -s typecheck`                                                       | 0 `error TS`                                                              |
| default suite (without my new probe file)                                 | 2831 passed, 21 skipped; type errors: none (matches DX)                   |
| `privacy-guide-recipes`, `scope-purge-guide`, my IMP-09 and IMP-12 probes | 26/26 on each of PostgreSQL 16, MySQL 8.4 and MongoDB 7 (memory included) |

### R25.9 IMP-12-R1 draft `a6944d0` (Legal §30, I-12-M1)

The diff touches `privacy.md`, `config.yml` and the cascade test only. I
read it against the code and the extended test:

- **I-12-M1.** The §5 warning matches what the extended test asserts on
  every adapter:
  - with the attribute definition deleted, the guide's outreach segment
    answers `409 SEGMENT_INVALID`;
  - once `processing_restricted` is defined again, it includes the
    restricted contact;
  - deleting `marketing_objection` makes the guide's `mayEmailMarketing`
    return `true` for an objector.

  "Grant `attribute:delete` only to administrators" is an existing
  permission (`statements.ts`). **Accepted.**
- **Shoulds.**
  - The Art. 10 sentence is accurate.
  - The scrub-timing paragraph is accurate: the scrub rewrites entries
    that are otherwise append-only, so a scrubbed entry no longer shows
    exactly what was recorded at the time.
  - `blank_issues_enabled: false` closes my R25.5 nit. The feature-form
    nit remains.
- **Not yet addressed:** D12, D13 and the §2 nit (segment `name`,
  deal-contact `role`). The draft predates R25.
- **Evidence at `a6944d0`.**
  - `privacy-guide-recipes`, my IMP-12 probe and `tests/unit`: 1434/1434
    on default, PostgreSQL 16, MySQL 8.4 and MongoDB 7 (each with memory).
  - `pnpm -s typecheck`: 0.

### R25.8 Verdict and status

**IMP-12 (a1e774e + R1 draft a6944d0): APPROVED from the audit side**,
with two LOW findings (D12, D13) and nits that can land with the D10 fix. The scrub does not damage
unrelated values, and the type list is complete.

**IMP-11-F1: text accepted.** IMP-11 itself stays NOT APPROVED on D10 (and
D11).

| Item                             | State                                        |
| -------------------------------- | -------------------------------------------- |
| AUD-015-D10 (MEDIUM)             | Open (R24.2): `scope-purge.md`, `privacy.md` |
| AUD-015-D11 (LOW)                | Open (R24.3)                                 |
| AUD-015-D12 (LOW)                | **New**, open (R25.3)                        |
| AUD-015-D13 (LOW)                | **New**, open (R25.2)                        |
| AUD-015-P03 (MEDIUM)             | Open only for the Q-03 markers               |
| AUD-015-A04 (LOW)                | Pending Q-04                                 |
| AUD-015-D02, P05, P06, Q01 (LOW) | Open (unchanged)                             |

**v0.1.5 stays NOT APPROVABLE:**

- D10 (MEDIUM) is open;
- the seven D-47 PENDING markers are not resolved;
- the release-commit checks have not run.

## R26. Re-audit of IMP-11-R1 + IMP-09-F2 (D10, D11) and IMP-09-F3; head `c8c111e`, D-94

Pinned worktree at `c8c111e` (content `fd5f304`). No `src` file changed.
The diff since `20cfcd6`, outside `.coordination/` and `docs/legal/`, is:

- `privacy.md` and `scope-purge.md`;
- their runtime and type tests;
- the new guard `tests/unit/docs-findmany-limit.test.ts`;
- my two probe files.

### R26.1 D10: every documentation `findMany` pages

- **Text.**
  - `scope-purge.md` `scopeRows` link read and `privacy.md`
    `recipientsAfterErasure` delivery read: each now loops on `limit`,
    `offset` and `sortBy: id` until a short page.
  - Both guides say why: without a `limit`, Better Auth returns at most
    100 rows and does not say that more exist.
  - The compiled copies in the type tests are identical
    (`docs-examples.test.ts`).
- **The guard.** It covers `README.md` and every `docs/**/*.md` `ts`
  block, and requires `limit:` in the argument text of every
  `findMany(…)`. It finds at least the six known calls. Every code fence
  in `docs/` and the README is `ts`, `sh`, `json` or `text`, so no
  `typescript` or `js` block escapes it.
  - **Nit.** A `limit:` nested in another option (for example a `join`)
    would satisfy the regex. No doc block does that.
- **My probes (inverted by DX).** I read the diff. Only the titles, the
  comments and the two expectations changed: `toBe(502)`, and
  `toBe(truth)`. **Accepted.**
- **Mutations of the guide text,** each restored:

  | Mutation                                                        | Result                                                                                 |
  | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
  | `scopeRows` link read back to the R24 text (no limit, one read) | guard, DX's new 601-link test and my inverted probe fail (5 failed, sqlite and memory) |
  | delivery read back to the R23 text (no limit, one read)         | guard, DX's new 122-delivery test and my inverted probe fail (5 failed)                |

  **A note on my own first attempt.** I first removed only the `limit`
  and kept the page loop. The loop then never ended: each unlimited read
  returns 100 rows, so a page is never short. The test workers ran out of
  memory (SIGABRT). This is not a defect in the text. It shows that the
  loop and the `limit` must change together, and the guard enforces the
  `limit`.

**AUD-015-D10 CLOSED.**

### R26.2 D11: `scope-purge.md` §1 and §4

- §1 now says that stopping all writes is **required**. It names the
  databases where a link row written during the purge stays behind
  (MongoDB, the memory adapter, MySQL without cascades), and says that
  neither the check nor a rerun finds it. This matches R24.3 exactly.
- §4 says that the check finds link rows only through the scope's
  records. The false claim ("the check in step 4 finds them") is gone.
- No orphan scan was added; it was optional.

**AUD-015-D11 CLOSED.** My probe still records the observed behaviour.

### R26.3 IMP-09-F3: the send check refuses restricted contacts

- `mayEmailMarketing` returns `false` when `processing_restricted` is
  `true`, whatever the consent, with Legal's Art. 18(2) reason in a
  comment.
- The lead sentence says so and cites the test.
- The test runs the guide's block on four cases:
  - consent only → `true`;
  - consent + restricted → `false`;
  - consent + objection → `false`;
  - nothing → `false`.
- Mutation: removing the F3 line fails the test (2 failed).

**Accepted.**

### R26.4 Test evidence (`c8c111e`)

| Run                                                 | Result                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm -s typecheck`                                 | 0 `error TS`                                                              |
| default suite                                       | 2856 passed, 21 skipped; type errors: none (matches DX)                   |
| guide tests and my IMP-09, IMP-11 and IMP-12 probes | 42/42 on each of PostgreSQL 16, MySQL 8.4 and MongoDB 7 (memory included) |

OBSERVED on each DB adapter: `scopeRows` 502 of 502 links;
`recipientsAfterErasure` 120 of 120 deliveries; the D11 orphan as R24.3
(PG 0, MySQL 1, Mongo 1), now documented.

### R26.5 Status

| Item                             | State                            |
| -------------------------------- | -------------------------------- |
| AUD-015-D10 (MEDIUM)             | **CLOSED** (R26.1)               |
| AUD-015-D11 (LOW)                | **CLOSED** (R26.2)               |
| IMP-11 (with R1, F1)             | **APPROVED** from the audit side |
| IMP-09 (with F2, F3)             | **APPROVED** from the audit side |
| AUD-015-D12, D13 (LOW)           | Open: IMP-12-R1 final announced  |
| AUD-015-P03 (MEDIUM)             | Open only for the Q-03 markers   |
| AUD-015-A04 (LOW)                | Pending Q-04                     |
| AUD-015-D02, P05, P06, Q01 (LOW) | Open (unchanged)                 |

No MEDIUM or HIGH finding is open apart from P03, which waits only on its
markers. **v0.1.5 stays NOT APPROVABLE** until:

- the seven D-47 PENDING markers are resolved (Q-03 ×2, Q-05 ×4,
  ADR-0038);
- the release-commit checks (Q01, T-CLAIMS, T-EGRESS) pass;
- D02 is checked with CI.

## R27. Re-audit of IMP-12-R1 final (`f2455a8`): D12, D13, R25 nits

Pinned worktree at `f2455a8`. No `src` file changed. The diff covers:

- the feature form;
- `privacy.md`;
- the recipes test;
- the type test;
- the new `tests/unit/user-reference-table.test.ts`;
- three lines in my IMP-12 probe.

### R27.1 D12: the user-reference table guard

- **The new guard** (`user-reference-table.test.ts`) does three things:
  - it compares the table's `model.field` rows with
    `crmReferencesTo(<all modules>, "user")`, and asserts that each of
    those is `set null`;
  - it checks that each row's file declares the field with
    `references: { model: "user", …, onDelete: "set null" }`;
  - it has a negative case.
- **My R25.3 mutations, repeated,** each restored:

  | Mutation                                                                                               | Result                              |
  | ------------------------------------------------------------------------------------------------------ | ----------------------------------- |
  | segments row cites `src/modules/notes/schema.ts`                                                       | fails ("each row's file declares…") |
  | `crmWebhook.createdByUserId` row removed                                                               | fails ("lists exactly…")            |
  | company row cites `src/modules/contacts/schema.ts`, which also declares `ownerUserId` as set-null user | passes                              |

  Both re-audit mutations fail. **AUD-015-D12 CLOSED.**
- **Nit (no finding).** The file check matches the field name, not the
  model, so the third mutation passes. The model-to-file mapping could be
  taken from the schema function that declares the model, if this ever
  matters.

### R27.2 D13: the scrub's text and count

- **Text.** §10 now says that the recipe:
  - replaces values that are exactly the id, at any depth;
  - does not change an id inside longer text or used as a property name,
    and tells the reader to search their own entry types for those;
  - returns the number of entries it changed, so a second run returns 0.
- **Code.** The id pre-check is replaced by "write only if
  `replace(stored)` differs". Only entries that really change are written
  and counted.
- **Tests.**
  - DX's new test runs the guide's block. It asserts that only the
    whole-value entry changes (1), that text and keys are kept, and that a
    repeat gives 0.
  - My probe now expects `second` to be 0 (the three changed lines, read).
- **Mutation.** I restored the R25 pre-check in the guide. My probe and
  DX's new test fail (4 failed, sqlite and memory).
- **On every adapter:** both pass on PostgreSQL 16, MySQL 8.4 and
  MongoDB 7. The JSON comparison works after the store round-trip.

**AUD-015-D13 CLOSED.**

### R27.3 R25 nits

- **§2:** segment names (with the "patients on X" example) and a contact's
  `role` on a deal are now named.
- **Feature form:** it now has the personal-data note. With
  `blank_issues_enabled: false` (R25.9), both forms carry it.

All R25 nits are closed.

### R27.4 Test evidence (`f2455a8`)

| Run                                                                                     | Result                                                                    |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm -s typecheck`                                                                     | 0 `error TS`                                                              |
| default suite                                                                           | 2861 passed, 21 skipped; type errors: none                                |
| `privacy-guide-recipes`, my IMP-12 probe, `user-reference-table`, `docs-findmany-limit` | 28/28 on each of PostgreSQL 16, MySQL 8.4 and MongoDB 7 (memory included) |

The Orchestrator's matrix run 15 (D-98, `1e494c3`) contains `f2455a8`,
with no code or test difference between them.

### R27.5 Status

**IMP-12 (`a1e774e` + R1 `a6944d0` + R1 final `f2455a8`): APPROVED from
the audit side, with no open finding.**

| Item                             | State                          |
| -------------------------------- | ------------------------------ |
| AUD-015-D12 (LOW)                | **CLOSED** (R27.1)             |
| AUD-015-D13 (LOW)                | **CLOSED** (R27.2)             |
| AUD-015-P03 (MEDIUM)             | Open only for the Q-03 markers |
| AUD-015-A04 (LOW)                | Pending Q-04                   |
| AUD-015-D02, P05, P06, Q01 (LOW) | Open (unchanged)               |

Every implementation item I was asked to audit is now approved, or open
only for maintainer decisions. **v0.1.5 stays NOT APPROVABLE** until:

- the seven D-47 PENDING markers are resolved (Q-03 ×2, Q-05 ×4,
  ADR-0038; this also closes P03, and Q-04 decides A04);
- the release-commit checks (Q01, T-CLAIMS, T-EGRESS) pass on the release
  commit;
- D02 is checked with CI.

I re-audit each of these when the Orchestrator routes it.

## R28. Audit of IMP-15 (`4065252`): the outbox index (Q-05 option A)

Pinned worktrees at `4065252` (head) and `v0.1.4` (`2533f41`). I re-ran
every item with my own harness and did not take any figure from DX's logs:

- `scratchpad/aud15/aud15.test.ts` and `run.sh` for SQLite, PostgreSQL and
  MySQL;
- `mongo.test.ts` for MongoDB;
- `rr21.sh` for MySQL with Better Auth 1.6.0;
- a copy of the head tree with `better-auth@1.6.0` installed.

**Data shape (setup A, as DX).** 20 scopes × 10,000 `crmOutbox` rows
(200,000 in total), inserted raw into a database that v0.1.4 had migrated.
`createdAt` values come in ties of 3 per second. The erased contact
`ctarget` has 31 events in scope `s05`.

**Servers.** PostgreSQL 16.16, MySQL 8.4.13 and MongoDB 7.0.48 (replica
set), with Better Auth 1.7.28 unless a run says otherwise.

The IMP-15 source change is `src/modules/webhooks/schema.ts` only: one
entry `{ fields: ["scopeId", "createdAt"] }` added to `crmOutbox.indexes`.
`git diff f2455a8..4065252 -- src` contains nothing else, so the lookup
code is unchanged, as D-106 requires.

### R28.1 Verdict per Q-05 item

| #   | Item                                          | Verdict                                                                  |
| --- | --------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | Schema API                                    | **PASS**                                                                 |
| 2   | Generated schemas, 5 adapters                 | **PASS, except MySQL**: one undeclared column change (D16)               |
| 3   | v0.1.4 fixture, baseline, M1–M5               | **PASS**                                                                 |
| 4   | Schema diff = the index only                  | **PASS** for the plugin schema; **not** for MySQL DDL (D16)              |
| 5   | Migration of populated v0.1.4 databases       | **PASS**                                                                 |
| 6   | Upgrade and rollback                          | **PASS** (4 adapters)                                                    |
| 7   | Query plans on PG, MySQL and Mongo (+ SQLite) | **PASS**; D-106 text accurate                                            |
| 8   | Erasure performance                           | Reproduced, but **two doc findings** (D14, D15)                          |
| 9   | Full matrix                                   | **PASS**: 2,872 passed / 21 skipped on default, PG, MySQL, Mongo (as DX) |
| 10  | Docs and changesets                           | Markers gone; **D14–D17** against the text (D17: F1)                     |
| 11  | Better Auth 1.6/1.7 path, RR-21               | **PASS** (RR-21 reproduced; manual index works on MySQL and MongoDB)     |

The details follow.

**Item 1, schema API.** The index is declared through the plugin schema's
table-level `indexes`, the same mechanism as the two existing outbox
indexes. Better Auth 1.7 resolves it: the migration plans it under the
derived name `crmOutbox_scopeId_createdAt_idx` (items 2 and 5), and the
MongoDB adapter creates it at start.

**Item 2, fresh databases.** For each adapter, the head was compared with
v0.1.4 (`getMigrations().compileMigrations()` on empty databases;
`listIndexes` after app start on MongoDB):

| Adapter    | Difference head vs v0.1.4                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| PostgreSQL | exactly `create index "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");`    |
| SQLite     | the same statement, nothing else                                                                     |
| MySQL      | the backtick-quoted `create index` **and** `crmOutbox.scopeId` `varchar(255)` → `varchar(191)` (D16) |
| MongoDB    | one added index `crmOutbox_scopeId_createdAt_idx={"scopeId":1,"createdAt":1}`, nothing else          |
| memory     | no schema; covered by the suite                                                                      |

**Item 3, fixture, baseline and mutations.**

- The fixture is identical to a fresh v0.1.4 dump of `crm(<all
  modules>).schema`.
- The baseline names exactly the one added index.
- My mutations, each restored afterwards:

  | Mutation                                      | Result   |
  | --------------------------------------------- | -------- |
  | M1: index removed                             | 1 failed |
  | Column order swapped                          | 2 failed |
  | Index made unique                             | 2 failed |
  | M3: `scopeId` without its single-column index | 2 failed |
  | M5: a `nickname` field added to contact       | 1 failed |

**Item 4, schema diff.** A JSON diff of the head and v0.1.4 schemas finds
only `/crmOutbox/indexes`, which gains `{"fields": ["scopeId",
"createdAt"]}`. At the plugin level that is the whole change. On MySQL,
Better Auth sizes an indexed string as `varchar(191)` instead of
`varchar(255)`, so the generated DDL changes one column too (D16).

**Item 5, populated databases (200,000 rows).**

- **Plans.** v0.1.4 code plans `;`. The head plans exactly the one
  `create index`.
- **`runMigrations`.** The index builds in 111 ms (SQLite), 102 ms
  (PostgreSQL) and 256 ms (MySQL).
- **Rows.** 200,000 rows remain afterwards.
- **MongoDB.** A database seeded by v0.1.4 code gets the index at the
  head's start.
- **Existing MySQL databases.** The column stays `varchar(255)`, and
  nothing is planned for it (see D16).

**Item 6, upgrade and rollback.**

- **SQL adapters:**
  1. After migrating, v0.1.4 code plans `;` with the index present.
  2. I dropped the index with the guide's statement; the head plans it
     again.
  3. Erasure after the rollback succeeds (32 erased each time).
- **MongoDB:**
  - v0.1.4 starts with the index present and keeps it;
  - after the index is dropped, the head's next start creates it again.

**Item 7, plans of the real statements.** I captured them from the
PostgreSQL log during one erasure (`log_statement=all`). There are four
read shapes:

- the first page;
- `createdAt > ?` ordered by `createdAt`;
- the tie group `createdAt = ? [AND id > ?]` ordered by `id`;
- the `contact.deleted` lookup.

I ran EXPLAIN on them over 200,000 rows, before and after the index:

| Shape          | Before (all three SQL)                                                                                   | After                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| first, next    | `scopeId_idx`, all 10,000 rows of the scope, then a sort (PG top-N heapsort; MySQL "Sort … limit input") | Index Scan on `crmOutbox_scopeId_createdAt_idx`, 101–102 rows, **no sort** (PG, MySQL); MongoDB IXSCAN, keys = docs = 101 |
| tie            | `scopeId_idx`, 9,998 rows filtered out (PG); MySQL row-id intersect                                      | new index; still a sort on `id` over 2–3 rows; MySQL a range over `(scopeId, createdAt, id)`                              |
| deleted lookup | `scopeId_idx`, 10,000 rows filtered                                                                      | PG: still `scopeId_idx` + Sort, 1.28–1.69 ms; MySQL and MongoDB: the new index, 10,000 rows read                          |

The guide's D-106 text is accurate: the PostgreSQL planner's choice, the
"same cost" claim, and the 1.6–2.1 ms figure for 10,000 events.

**Item 8, setup A, erase time in ms (one machine, one run per cell):**

| Database      |           Before |        After (runs) | After rollback | DX (before → after)     |
| ------------- | ---------------: | ------------------: | -------------: | ----------------------- |
| SQLite        |           15,318 |        2,580, 2,062 |         15,692 | 15,826 → 2,213 / 2,311  |
| PostgreSQL 16 |           15,787 |        5,732, 5,981 |         16,004 | 13,670 → 4,614 / 3,955  |
| MySQL 8.4     |          158,130 |        7,007, 6,674 |        155,898 | 145,066 → 6,332 / 5,745 |
| MongoDB 7     | 67,626, 70,199 ² | 8,702, 8,952, 9,040 |              – | 9,206 ¹ → 8,152 / 7,860 |

¹ DX: not clean (the index was built at the app's start).

² My clean setup A on MongoDB:

1. v0.1.4 code seeds the data (no new index).
2. The head starts, which creates the index.
3. The index is dropped in the same process; `listIndexes` confirms it is
   gone.
4. Then the erase runs.

The MySQL harness ran in parallel on the same machine during part of these
runs. A 7.5–8× ratio is not explained by that.

**Setup B** (`tests/perf`, one scope per table, `createdAt` = now − 1 h at
millisecond precision, so few ties). The docs quote setup B only in the
pre-existing erasure §9 tables, which were measured without the index on
other machines. I did not re-run setup B. Instead I measured the variable
that separates the two setups, on the same table shape as setup A without
the index (20 scopes × 10,000 rows, 200,000 rows), using **unique**
timestamps (`TIE=1`):

| Database   | Erase ms, ties of 3 (setup A) | Erase ms, unique timestamps |
| ---------- | ----------------------------: | --------------------------: |
| SQLite     |                        15,318 |                         368 |
| PostgreSQL |                        15,787 |                         485 |
| MySQL      |                       158,130 |                       4,132 |

All runs: 32 erased. Setup A and setup B remain separate measurements;
the tie pattern, not the size of the table, drives setup A's figures
(D14, D17).

### R28.2 Better Auth 1.6 / 1.7 path and RR-21 (item 11)

**MySQL** (`aud15/rr21.sh`; database first migrated by Better Auth
1.6.0 with the head's `src`):

1. **Better Auth 1.6 creates the old types.** `crmOutbox.status`,
   `event` and `lockToken` are `text`, and `scopeId` is `varchar(255)`.
   The only indexes are `PRIMARY`, `eventId` (unique) and
   `crmOutbox_scopeId_idx`. A second 1.6 migration plans `;`.
2. **1.7.28 fails while planning.** Its migration fails with exactly the
   error quoted in the guide (`crmOutbox_status_availableAt_idx`,
   3072-byte limit), for `plan`, `compileMigrations` and `runMigrations`
   alike. It applies nothing. **v0.1.4 code on 1.7.28 fails the same
   way**, so RR-21 is not caused by 0.1.5.
3. **The manual index works.** The guide's MySQL `CREATE INDEX` succeeds
   on that database. Afterwards:
   - the index exists on `(scopeId, createdAt)`;
   - EXPLAIN shows an index lookup through it;
   - a later 1.7.28 plan still stops at the older index, as the guide
     says;
   - erasure works under both 1.7.28 and 1.6.0.

   Better Auth 1.6 with a raw `mysql2` pool runs no transactions, so I ran
   the 1.6 erasure in `"best-effort"` mode. In `"transactional"` mode,
   `crm()` refused to start with its documented configuration error.
4. **The text follows D-107.** It says "tested manual step" and "No
   workaround for the older indexes has been tested". Neither "fixed" nor
   "supported" refers to RR-21 in `upgrading.md`, the changeset or the
   compatibility page.

**MongoDB with Better Auth 1.6.0** (DX did not run this):

1. The app started on a fresh database.
2. `listIndexes` shows `_id_` only.
3. I ran the guide's `mongosh` `createIndex` statement.
4. Under 1.6, the first-page and next-page queries use IXSCAN on
   `crmOutbox_scopeId_createdAt_idx`, and erasure works (7 erased).
5. A later 1.7.28 start accepts the hand-made index, with no conflict or
   duplicate, and adds its own indexes.

**Rulings on DX's known limits.**

| Limit                                                     | Ruling                                                                                                                                                                                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MongoDB setup A not cleanly separated                     | **Not accepted** as evidence for the guide's MongoDB conclusion. Replaced by my clean run (item 8), which contradicts it: D15.                                                                                                                                |
| MongoDB manual `createIndex` not run with Better Auth 1.6 | **Closed by my run** above.                                                                                                                                                                                                                                   |
| 1.6 and 1.7.0 compat suites not rerun                     | **Accepted for IMP-15 only.** The change is one index declaration. I ran 1.6.0 directly on MySQL and MongoDB, and 1.6 plans `;` on its own database. The compat suites (`pnpm test:compat`) must still pass on the release commit, together with Q01 and D02. |

**Observation (no finding; for IMP-18 and the compatibility review).**
Under Better Auth 1.6.0 the MongoDB adapter created no index at all on
`crmOutbox`, including the single-column `scopeId` and the unique
`eventId`. The compatibility page says "Single-column `unique` and `index`
flags work on 1.6". That holds for the SQL migration (item 11, MySQL). I
have not checked whether it is meant for MongoDB.

### R28.3 New findings

#### AUD-015-D14 (LOW): the measured figures hide the timestamp ties that drive them

- **Requirement.** Release text must not suggest representative
  performance (T-CLAIMS). A measurement must name the conditions that
  determine it.
- **Affected text.**
  - `docs/guides/upgrading.md`, "What was measured": "20 scopes of 10,000
    stored events each … Every run issued the same 6,800 outbox reads".
  - The erasure guide §9 refers to it.
- **Evidence.**
  - `findCrmPage` (`src/core/listing.ts:254-358`) uses only the rows
    before the first tied `createdAt` in each result (`determinedPrefix`).
    It then reads that tie group by `id` and starts the next range read
    after it.
  - Both DX's and my data have ties of 3 rows per second, so each round
    of two queries adds about one tie group of 3 rows. That gives
    10,000 / 3 × 2 ≈ 6,700 reads. Without ties it would be about 100.
  - The PostgreSQL log of one erasure of 400 rows per scope shows this:
    134 `createdAt >` reads and 134 tie reads, with limits 101, 99, 98,
    96, … falling by about 1.5 rows per read.
- **Reproduction.** SQLite, 200,000 rows, `TIE=1` (unique timestamps)
  against `TIE=3`:

  | Data            | Without the index | With the index |
  | --------------- | ----------------: | -------------: |
  | `TIE=1`         |            368 ms |         168 ms |
  | `TIE=3` (as DX) |         15,318 ms |       2,159 ms |

- **Impact.**
  - The published figures describe an outbox in which every event shares
    its millisecond with two others. That is plausible for bursts and
    imports, but the guide does not say so.
  - A reader cannot tell that the read count, and most of the time,
    depends on how often timestamps tie. The figures are neither a
    typical nor a stated worst case.
- **Corrective action.**
  - State the tie pattern in "What was measured", including the 6,800
    reads.
  - Say that reads (and time) grow when many events share the same
    `createdAt` millisecond, in that section or in erasure §9.
  - Optionally, add a no-tie row.
- **Re-audit criteria.** The text names the tie pattern and its effect on
  the read count. No figure is presented without its data shape.

#### AUD-015-D15 (LOW): the MongoDB conclusion is contradicted by a clean measurement

- **Requirement.** Release text must be accurate (T-CLAIMS), and DX's own
  footnote marks the MongoDB row as not clean.
- **Affected text.** `docs/guides/upgrading.md`, "What was measured": "In
  this setup the index made little difference on MongoDB." The table's
  MongoDB "before" value is 9,206¹.
- **Evidence.** Clean setup A on MongoDB 7 (item 8, ²): 67,626 and
  70,199 ms without the index, against 8,702, 8,952 and 9,040 ms with it,
  a 7.5–8× difference. DX's 9,206 ms "before" overlapped the index build,
  so it was effectively measured with the index.
- **Reproduction.** In `scratchpad/aud15/mongo.test.ts`:
  1. `seed` with the v0.1.4 tree;
  2. `erase-noindex` with the head (drop in-process, `listIndexes`
     printed, then erase);
  3. `erase` with the head.
- **Impact.**
  - An operator on MongoDB, above all one on Better Auth 1.6, where
    nothing creates the index, is told that the manual `createIndex` is
    of little use.
  - Without it, erasure on MongoDB is several times slower: in this setup
    about 70 s instead of about 9 s.
- **Corrective action.**
  - Remove or correct the sentence.
  - Replace the MongoDB row with a clean before/after measurement (or
    mine, labelled as the auditor's run), or drop the row.
- **Re-audit criteria.** No MongoDB statement contradicts a clean
  before/after measurement. Every figure in the table is a clean
  measurement or is removed.

#### AUD-015-D16 (LOW): on MySQL the new index also shortens `crmOutbox.scopeId` on fresh databases

- **Requirement.** Release text must be accurate (T-CLAIMS), and IMP-15
  must document its schema change in full (Q-05, item 4). The ADR 0038
  constraint text must also be accurate (IMP-18 pre-check).
- **Affected text.**
  - `docs/guides/upgrading.md`: "changes nothing else in the schema: no
    table, no column, no other index".
  - `.changeset/upgrade-notes-0-1-5.md`: "changes nothing else in the
    schema".
  - ADR 0038 constraint: "no table or column changes".
- **Evidence.**
  - On fresh MySQL databases, v0.1.4 creates `crmOutbox.scopeId
    varchar(255)`. The head creates `varchar(191)`, because Better Auth
    1.7 sizes strings that belong to a compound index at 191 characters.
  - DX's own `evidence/fresh-mysql-migration.sql` shows `varchar(191)`.
  - Upgraded databases keep `varchar(255)`: the 1.7 plan on a populated
    v0.1.4 database is the `create index` only.
- **Behavior.** `isValidScopeId` (`src/core/scope.ts:149-154`) accepts
  scope ids of up to 255 characters. I inserted through the adapter on
  MySQL in strict mode, the default `sql_mode`:

  | Table        | Column        | 191 chars | 192 or 255 chars                     |
  | ------------ | ------------- | --------- | ------------------------------------ |
  | `crmOutbox`  | upgraded, 255 | stored    | stored                               |
  | `crmContact` | 191           | stored    | `Data too long for column 'scopeId'` |

  PostgreSQL stores all three lengths.
- **Impact.**
  - On a fresh 0.1.5 MySQL database, every webhook event of a scope whose
    id has 192–255 characters fails to insert. In transactional mode it
    takes the CRM write with it.
  - That includes notes, deals, activities and webhook management, whose
    tables keep `varchar(255)` and worked in such scopes in 0.1.4.
  - Upgraded and fresh 0.1.5 databases differ in this column.
  - The edge case is narrow: scope ids that long are unusual, and
    contacts, companies, tags, segments and attribute definitions already
    reject them, see Q05. But the docs deny any column change.
- **Corrective action** (DX and the maintainer choose):
  - document the MySQL column difference, fresh against upgraded, with
    its effect;
  - or keep the column at 255. For example, I have not checked whether
    Better Auth offers a field length option.
  - Either way, correct the three texts.
- **Re-audit criteria.**
  - The MySQL fresh-schema diff against v0.1.4 matches the documented
    change exactly.
  - The three texts no longer deny a column change, or the column is
    unchanged.
  - My probe of 192- and 255-character scope ids behaves as documented.

**ID note (after D-114).** These two findings were first published as
Q02 and Q03 in commit `c160154`. Both IDs were already taken by closed
findings (Q02: lint, Q03: T-EGRESS), so they are renumbered **AUD-015-Q04**
(tie-group reads; RR-32, BL-17) and **AUD-015-Q05** (scope id 255 vs
MySQL 191; RR-33, BL-16).

#### AUD-015-Q04 (LOW, pre-existing since v0.1.4; not blocking v0.1.5): page reads multiply with timestamp ties

- **Requirement.** Erasure must stay feasible at scale (erasure §9).
- **Affected code.** `src/core/listing.ts:254-259` (`determinedPrefix`)
  and `:320-358`. The code is unchanged since v0.1.4.
- **Evidence and reproduction.** See D14. A page of 100 needs about 2 ×
  100 / k queries when every value is shared by k rows. The doc comment
  of `findCrmPage` (`src/core/listing.ts:276-277`) allows this ("more
  only when a page spans several such groups"), but the cost is not
  stated anywhere a user reads. It applies to every CRM list endpoint
  sorted by a field with ties, not only to erasure.
- **Impact.** Performance only. The results stay correct, and the
  `round > 2 * wanted` guard still bounds the loop.
- **Corrective action** (not required for v0.1.5).
  - A tie group lying entirely inside one result is complete, so it could
    be ordered by `id` in memory instead of being read again.
  - Alternatively, state the cost of ties in the listing docs and in
    erasure §9 (see D14).
- **Re-audit criteria.** A tracked issue, or a known-limitation entry,
  before release.

#### AUD-015-Q05 (LOW, pre-existing since v0.1.4; not blocking v0.1.5): scope ids are accepted up to 255 characters, but MySQL stores 191 in five tables

- **Affected code.**
  - `src/core/scope.ts:149` (`MAX_SCOPE_ID_LENGTH = 255`).
  - On a v0.1.4 MySQL database, `scopeId` is `varchar(191)` in
    `crmAttributeDefinition`, `crmCompany`, `crmContact`, `crmSegment` and
    `crmTag`. The other tables use 255.
- **Evidence and reproduction.** The adapter probe in D16: a 192-character
  scope id gives `Data too long` on `crmContact` on MySQL, and is stored
  on PostgreSQL.
- **Impact.** Such scopes get database errors (500) instead of a
  validation error, on MySQL only.
- **Corrective action.**
  - Align the validation limit with the narrowest column (191).
  - Or document the MySQL limit.
- **Re-audit criteria.** A scope id rejected by validation, or documented
  as unsupported on MySQL, never reaches a database error.

#### AUD-015-D17 (LOW): IMP-15-F1 attributes setup A's time to the other scopes; the cause is timestamp ties

Routed by the Orchestrator after R28 was drafted: IMP-15-F1 `e4b2aba`
(docs only; Legal R-32-M1).

- **Requirement.**
  - Release text must be accurate (T-CLAIMS).
  - Setup A and setup B must not be presented as one measurement (the
    Orchestrator's routing of F1).
- **Affected text.**
  - `docs/guides/erasure.md` §9, new paragraph: "Without the index, the
    figures above are not an upper bound when other scopes share the
    table. The time can also depend on the other scopes stored in the same
    `crmOutbox` table: … 145 s on MySQL and 14 s on PostgreSQL, one run
    each, against about 10 s and 1.2 s above for a table holding that one
    scope".
  - `.changeset/upgrade-notes-0-1-5.md`, the "Erasure and export read the
    whole scope's outbox" limitation: "Without the new outbox index the
    time can also depend on the other scopes in the same table: one scope
    of 10,000 events in a table of 20 scopes took 145 s on MySQL in one
    run."
- **What matches.**
  - 145 s equals `impl/IMP-15.md` (MySQL 145,066 ms).
  - 14 s is a fair rounding of 13,670 ms.
  - "About 10 s and 1.2 s above" match erasure §9's tables (MySQL
    9,644–10,092 ms; PostgreSQL 1,167–1,275 ms).
  - "One run each" is correct.
- **What does not.**
  - The causal claim is wrong. Without the index, every page query reads
    the scope's rows through `crmOutbox_scopeId_idx` and sorts them (item
    7 EXPLAIN: 10,000 rows, never another scope's rows), so the other
    scopes are not read.
  - The comparison puts setup A next to setup B as if one variable
    differed. Setup A has ties of 3 per second, which make about 6,800
    reads (D14). Setup B has nearly unique timestamps, so about 200 reads.
    The machines also differ: CI containers against the local run.
- **Reproduction.** The setup A table (20 scopes, 200,000 rows) without
  the index, but with unique timestamps (`TIE=1`): PostgreSQL 485 ms,
  MySQL 4,132 ms and SQLite 368 ms. That is **below** setup B's
  one-scope figures. Other scopes therefore do not make the erasure slower;
  ties do. See R28.1, item 8.
- **Impact.**
  - Readers are told the wrong cause, and the wrong remedy for sharing one
    database. The index is worth creating anyway.
  - Bursty scopes with many events per millisecond are slow even alone in
    a table, and the text does not warn about them.
  - It also presents two different measurements as one comparison.
- **Corrective action.** Replace the cause with the one that matters:
  without the index, and when many stored events share a `createdAt`
  millisecond, the scan needs many more reads, for example 145 s on MySQL
  in setup A, with ties of 3. Label setup A as its own measurement, and do
  not set it against §9's setup B figures. Apply the same to the
  changeset sentence. It can be merged with the D14 correction.
- **Re-audit criteria.**
  - No text attributes the time to other scopes in the table.
  - Setup A figures appear only with their own data shape (ties included)
    and their own run conditions.
  - No sentence compares them with setup B figures as one measurement.

### R28.4 Docs and changesets (item 10)

**Markers.**

- `PENDING: Q-05` appears nowhere in `docs/`, `.changeset/`, `README.md`
  or `CHANGELOG.md`.
- "No migration is needed" remains only:
  - as quotations in `docs/legal/privacy-requirements-v0.1.5.md`;
  - in the historical 0.1.3 entry of `CHANGELOG.md` (lifecycle hooks),
    which is correct there.

**Read in full:**

- `upgrading.md`;
- the diffs of erasure §9, `webhooks.md`, `better-auth-compatibility.md`
  and ADR 0038;
- the three changesets.

**Confirmed accurate by my runs:**

- the single statement planned on 1.7 (PostgreSQL, SQLite and MySQL
  quoting);
- "verified with … 1.7.28 on databases filled by 0.1.4";
- the RR-21 error text and its "already happens with 0.1.4";
- "applies nothing";
- the manual statements for all four databases;
- the rollback statements and "0.1.4 … plans nothing";
- "neither creating nor dropping it loses data" (row counts unchanged);
- "Before the index exists … not faster" (results identical, 32 erased);
- the MySQL InnoDB note (the primary key is part of the index; the tie
  query ranges over `id`);
- "the scan still reads every stored event of the scope".

**Not accurate:** the three statements under D14, D15 and D16.

**ADR 0038 constraint (IMP-18 pre-check only).** Accurate except "no table
or column changes" (D16).

### R28.5 Test evidence (`4065252`)

| Run                               | Result                                                       |
| --------------------------------- | ------------------------------------------------------------ |
| default suite (`pnpm vitest run`) | 2872 passed, 21 skipped; type errors: none                   |
| `CRM_TEST_ADAPTERS=postgres`      | 2872 passed, 21 skipped                                      |
| `CRM_TEST_ADAPTERS=mysql`         | 2872 passed, 21 skipped                                      |
| `CRM_TEST_ADAPTERS=mongodb`       | 2872 passed, 21 skipped (inserts 21,162; transactions 6,859) |
| my harness, setup A               | SQLite, PG, MySQL, Mongo: R28.1 items 5–8                    |
| RR-21 with Better Auth 1.6.0      | MySQL and MongoDB: R28.2                                     |

These match DX's figures for item 9.

### R28.6 Status

| Item                             | State                                                    |
| -------------------------------- | -------------------------------------------------------- |
| IMP-15 source and tests          | Verified; **not approved** while D14–D17 are open        |
| AUD-015-D14, D15, D16, D17 (LOW) | **Open** (new); release text                             |
| AUD-015-Q04, Q05 (LOW)           | Open (new, pre-existing); not blocking v0.1.5 if tracked |
| AUD-015-P03 (MEDIUM)             | Open only for the Q-03 markers (IMP-17)                  |
| AUD-015-A04 (LOW)                | Re-review with IMP-16                                    |
| AUD-015-D02, P05, P06, Q01 (LOW) | Open (unchanged)                                         |

**v0.1.5 stays NOT APPROVABLE.** IMP-15 can be approved once DX corrects
D14, D15, D16 and D17 (F1) and I re-audit them. Q04 and Q05 need only a tracking
entry, or a maintainer deferral, before release.

### R28.7 Addendum after D-114

- **Risk ID.** "RR-21" in R28 means the MySQL risk "first migrated with
  Better Auth 1.6, then migrated with 1.7". The Orchestrator has
  renumbered that risk **RR-31**, because RR-21 is a different risk. My
  findings and verdicts are unchanged.
- **Finding IDs.** Q02 and Q03 of the first publication are now **Q04**
  and **Q05** (ID note in R28.3).
- **Routing (Orchestrator, D-114).**
  - D14, D15 and D17 go to IMP-15-F2.
  - D16 is to be resolved by documentation. Its re-audit criteria stand as
    written: the MySQL fresh-schema diff must match the documented change,
    and my probe of 192- and 255-character scope ids must behave as
    documented.
  - D18 goes to IMP-04-F1.
  - Q04 and Q05 become known limitations (Q04: RR-32, BL-17; Q05: RR-33, BL-16; D-116). The
    validation change is not approved for v0.1.5. Q04 and Q05 close when
    those known-limitation entries are published in the release text and I
    have read them.

## R29. Audit of IMP-04 (`221cc6f`, tip `c477cde`): `reason: "erasure"` on `contact.deleted`

I audited a pinned worktree at `c477cde`, which merges `221cc6f`. The scope
is maintainer decision D-100 (Q-03 option D) and D-105.

The source changes are confined to three files:

- **`src/core/events.ts`** (the type): `reason?: "erasure"`, with a doc
  comment.
- **`src/modules/contacts/service.ts`**:
  - `deleteContactErasing` takes an optional `reason` and adds the key
    only when it is defined (`...(reason === undefined ? {} : { reason })`).
  - `crmEraseContact` passes `"erasure"` to it.
  - The recovery path records `{ ...subject, reason: "erasure" }` unless
    an event with that reason is stored.
- **`src/modules/webhooks/erasure.ts`**: `findCrmContactDeletedEvent`
  takes an optional `reason`, and only an event with that reason counts
  when it is given.

There is no `contact.erased` event: no new event name appears in
`CrmEventMap` or anywhere in `src`. `contact.deleted` stays
`"out"`-scoped in `core/erasure.ts`, so erasure never redacts it, and a
stored event with `reason` survives a later erasure of the same contact.

### R29.1 Verification

My probe is `tests/audit/imp04-reason-probes.test.ts` (4 tests per adapter).
It checks the raw stored and delivered **strings**, because a decoded
`toEqual` ignores keys whose value is `undefined`. It also checks the
in-process handler's own keys.

| Requested check                         | Result                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Serialization (key absent)**          | After `crmDeleteContact`, the stored payload text and the delivered request body contain no `reason`. The handler object's keys are exactly `contactId`, `scopeId`. On SQLite, memory, PG 16, MySQL 8.4 and Mongo 7.                                                                                                                                                                                                             |
| **`crmEraseContact` on a live contact** | One event, stored, delivered and passed to the handler as exactly `{ contactId, scopeId, reason: "erasure" }` (`toStrictEqual`).                                                                                                                                                                                                                                                                                                 |
| **Both delivery orders**                | DX's two tests: delete then erase (both delivered, in any order), and the plain event's delivery failing (503), then the erasure event delivered, then the plain one on retry (`[erasure, plain]`). They pass on all five adapters.                                                                                                                                                                                              |
| **At most one extra event**             | `crmDeleteContact` followed by three `crmEraseContact` calls returns `deletedEventRecorded` `[true, false, false]`. Two are stored and two delivered, and the handler is called once. All five adapters.                                                                                                                                                                                                                         |
| **Repeat case**                         | Repeated `crmEraseContact` on a live contact: the second call records nothing, with 1 stored (DX). The same holds while the earlier erasure event is stored. Once it has been pruned, see D18.                                                                                                                                                                                                                                   |
| **Absence is not permission**           | Erasure guide §4, the changeset, `webhooks.md`, `contacts.md` and the `events.ts` doc comment all say that an absent `reason` does not mean the data may be kept or that no erasure request exists. They also say that Art. 19 notification stays the controller's duty. Nothing presents an absent reason as weaker or permissive. §4 adds that `crmDeleteContact` keeps activity-record text, so it is not a complete erasure. |

**Mutations.** Each was restored afterwards. I ran DX's
`contact-deleted-reason` and `contact-erasure` tests plus my probe on
SQLite and memory:

| Mutation                                                             | Failed / total                     |
| -------------------------------------------------------------------- | ---------------------------------- |
| M-a: `crmDeleteContact` sets `reason: "erasure"`                     | 20 / 120                           |
| M-b: delete path stores `reason: null`                               | 12 / 120 (DX alone: 10 / 112)      |
| M-b2: key present with value `undefined`                             | DX alone: 2 / 112; my probe: 2 / 8 |
| M-c: recovery counts any stored `contact.deleted` (no reason filter) | 12 / 120                           |
| M-d: recovery records the event without `reason`                     | 8 / 120                            |
| M-e: `crmEraseContact` on a live contact passes no reason            | 22 / 120                           |
| M-f: reason filter inverted in `findCrmContactDeletedEvent`          | 26 / 120                           |

Every mutation is caught, and DX's tests alone catch the subtle ones.

### R29.2 New finding

#### AUD-015-D18 (LOW): "once; a repeated call records nothing more" holds only while the erasure event is stored

- **Requirement.** Release text must be accurate (T-CLAIMS). The
  Orchestrator asked for "at most one extra event" and the repeat case.
- **Affected text.**
  - Erasure guide §4: "It does so once: a repeated call records nothing
    more."
  - `.changeset/contact-deleted-erasure-reason.md`: "once; a repeated call
    records nothing more".
  - The same idea appears in `CrmEraseContactResult` docs and in
    `contacts.md` ("unless the scope already has one with that reason").
    Those are accurate, because they name the stored condition.
- **Evidence.**
  - The recovery check is `findCrmContactDeletedEvent(…, "erasure")`, a
    scan of **stored** rows.
  - Pruning deletes processed outbox rows, and the guides tell users to
    schedule it.
  - Once the erasure event is pruned, a repeated `crmEraseContact`
    records and delivers another one.
- **Reproduction.** In my probe ("OBSERVED: a repeat after the erasure
  event was pruned"):
  1. `crmDeleteContact`;
  2. `crmEraseContact`: 2 delivered;
  3. the rows are aged and `crmPruneWebhookEvents` runs: 3 events and 2
     deliveries pruned, 0 stored;
  4. `crmEraseContact` again: `deletedEventRecorded: true`, 3
     `contact.deleted` delivered in total.

  This holds on SQLite, memory, PG, MySQL and Mongo.
- **Impact.** Small. Receivers must be idempotent anyway (at-least-once),
  and a third event carries no personal data. But a receiver or operator
  relying on "at most two" or "once" is misinformed, and this is the
  property the Orchestrator asked me to verify.
- **Corrective action.** Qualify the two sentences, for example: "A
  repeated call records nothing more while that event is stored; after
  pruning, a later call records it again."
- **Re-audit criteria.** No text promises "once" or "nothing more"
  without the stored condition. Optionally, a test pins the
  after-pruning behavior, as my probe does.

### R29.3 Test evidence (`c477cde`)

| Run                                                   | Result                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| default suite, my probe included                      | 2908 passed, 21 skipped (DX's 2,900 + my 8); type errors: none                |
| `contact-deleted-reason`, `contact-erasure`, my probe | 120 / 120 on each of PostgreSQL 16, MySQL 8.4 and MongoDB 7 (memory included) |

I did not rerun the full PG, MySQL or Mongo suites at `c477cde`. The
IMP-15 matrix at `4065252` (R28.5) is the latest full matrix I ran. The
targeted IMP-04 files pass on every adapter.

### R29.4 Status

**IMP-04: verified. Approvable once D18 (text only) is corrected and
re-audited.** No code change is required.

## R30. Audit of IMP-16 (`7cc1611`, tip `622f896`): the re-enable warning, and the independent re-review of AUD-015-A04

I audited a pinned worktree at `622f896`. The scope is maintainer decision
D-100 Q-04. The re-audit criterion for A04 was R6: "the chosen mechanism is
documented or tested". R11.2 listed three gaps for the Q-04 decision:

1. webhooks from v0.1.4 are never checked;
2. a re-enable without `events` does not warn;
3. the warning is advisory only.

### R30.1 Code

The source change is confined to `src/modules/webhooks/service.ts`:

- `warnIfErasureNotSubscribed` gains `reenabled`. Its text is Legal's:
  "webhook `<id>` is enabled and receives contact data, but is not
  subscribed to "contact.deleted": it is not told when a contact is deleted
  or erased". It contains the webhook id only: no event names, URL,
  description, secret or payload.
- `updateWebhook` warns with the **stored** subscription when the request
  sets no `events` and `update.enabled === true`. `update.enabled` is set
  only when `data.enabled !== current.enabled` (line 246), so it means a
  real false → true change.
- With `events` in the request, only the events branch warns, so there is
  no double warning. The "already enabled, nothing changed" early return is
  unchanged.
- Nothing is added to a subscription, and no request is rejected: the
  warning runs after the update, inside `try`/`catch`.

Combinations I traced:

| Request                                                              | Warning                                            |
| -------------------------------------------------------------------- | -------------------------------------------------- |
| re-enable with `events`                                              | the events branch: one warning, for the new events |
| re-enable with a URL or description change only                      | the re-enable warning                              |
| `enabled: true` on an enabled webhook, with or without other changes | none                                               |
| disable                                                              | none                                               |
| a failed request (unknown or denied webhook)                         | none: it throws before the warning                 |

### R30.2 Mutations

Each mutation was restored afterwards. I ran DX's
`webhook-erasure-warning` and the `webhooks*` tests on SQLite and memory
(155 tests):

| Mutation                                                                      | Failed                                                                            |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| A: DX's M2, the request flag `data.enabled === true` instead of the change    | 2 (**M2 gap closed**: the "already enabled, with another change" step catches it) |
| B: warn on any change of `enabled`, including disable                         | 4                                                                                 |
| C: re-enable text carries the URL                                             | 4                                                                                 |
| D: re-enable silently adds `contact.deleted`                                  | 6                                                                                 |
| E: re-enable rejects an unsafe stored subscription                            | 6                                                                                 |
| F: re-enable checks only `contact.*` events (drops `note.*` and `activity.*`) | 2                                                                                 |
| G: re-enable warns only when `enabled` is the only change                     | **0, survives DX's tests**; my probe: 6 failed                                    |

**Coverage gap closed by my probe (nit, no finding).** DX's tests re-enable
with no other change, or together with `events`. Nothing covered a
re-enable together with a URL or description change. The code handles it
correctly. My probe `tests/audit/imp16-reenable-probes.test.ts` (4 per
adapter, committed) pins it, and pins a re-enable after the events were
changed while the webhook was disabled.

### R30.3 Docs

I read the warning changeset, the upgrade-notes bullet, `webhooks.md` and
erasure §4. All four say that:

- create and update warn, and so does a re-enable with an unsafe stored
  subscription, even without new events;
- re-enable warnings carry only the webhook id, and create or update
  warnings carry the event names;
- nothing is added and no request is rejected;
- webhooks created before 0.1.5 are checked only when they are re-enabled
  or their events are updated, so operators must review their
  subscriptions by hand.

These statements match the code and my runs. No compliance claim and no
"will be notified" wording appears. The upgrade note tells v0.1.4 users to
review their subscriptions, as R11.2 recommended.

### R30.4 Test evidence (`622f896`)

| Run                                              | Result                                                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| default suite, my probe included                 | 2938 passed, 21 skipped (DX's 2,922 + my 16). The run's only errors were two unused imports in my probe file, now fixed; the probe alone has no type errors. |
| `webhook-erasure-warning`, `webhooks*`, my probe | 163 / 163 on each of PostgreSQL 16, MySQL 8.4 and MongoDB 7 (memory included)                                                                                |

The Docker daemon of my matrix stopped during the first adapter attempt,
so 81 tests failed with `ECONNREFUSED`. That was environmental. After a
restart (`db-up.sh`), all three passed as shown.

### R30.5 Verdicts

- **IMP-16: APPROVED from the audit side**, with no open finding.
- **AUD-015-A04 (LOW): CLOSED**, on my own evidence:
  - The mechanism is tested: R11 for S1, and here for the re-enable.
  - Gap 2 is closed in code. Mutations A–G are caught, G by my probe.
  - Gap 1 is documented: manual review of webhooks from v0.1.4, in the
    changeset, the upgrade note, `webhooks.md` and erasure §4.
  - Gap 3, the advisory log only, is the maintainer's accepted Q-04 scope
    (D-100). I make no legal judgment of its sufficiency.

## R31. Re-audit of IMP-04-F1 (`ade303f`) and IMP-15-F2 (`9ec180f`); tip `93ecf9e`

I audited a pinned worktree at `93ecf9e`, which contains both commits.
`git diff 7cc1611 93ecf9e -- src` is empty: both fixes change docs only.

### R31.1 D18 (IMP-04-F1)

These texts now say that a repeated `crmEraseContact` records nothing more
**while the erasure event is still stored in the outbox**, and that after
pruning it records and delivers another `contact.deleted` with `reason`:

- erasure §4;
- `.changeset/contact-deleted-erasure-reason.md`;
- `contacts.md`;
- `webhooks.md`.

"Twice" is now "more than once" everywhere. A search finds no unqualified
"records nothing more" and no "twice for one contact" outside
`docs/legal`. My probe ("OBSERVED: a repeat after the erasure event was
pruned", R29) matches the new text. Legal's R-33 wording ("the one
without it is not a request to keep the data") is consistent with R29.1.

**AUD-015-D18 CLOSED. IMP-04 (with F1): APPROVED from the audit side**,
with no open finding.

### R31.2 D14, D15, D16, D17 (IMP-15-F2)

I checked every figure against my own runs (R28.1):

| Text                                                                                                           | Check                                               |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Data shape: `createdAt` whole seconds, each value shared by three events, 3,334 values per scope               | matches my and DX's seed (`floor(i/3)·1000`)        |
| "about 6,800 reads, where unique values need about 100"                                                        | matches R28 D14 (log: 134 + 134 reads for 400 rows) |
| MongoDB row 67,626, 70,199 → 8,702, 8,952, 9,040, labelled as the Auditor's run                                | exact                                               |
| Unique values without the index: SQLite 368, PG 485, MySQL 4,132 ms                                            | exact                                               |
| "The ties, not the other scopes in the table, drove the figures"                                               | supported by those runs                             |
| "little difference on MongoDB"                                                                                 | removed                                             |
| Better Auth 1.6 + MongoDB: no `crmOutbox` index except `_id`; the `mongosh` statement creates it               | matches R28.2                                       |
| erasure §9 and changeset: 145 s given as "a separate measurement" with its data shape, not set against setup B | D17 criteria met                                    |

**D16 (documentation ruling, D-114).** There is a new upgrading section,
"MySQL: `crmOutbox.scopeId` on fresh databases", plus the upgrade notes
and the ADR 0038 constraint. On the Orchestrator's question about "no new
table and no altered column":

- The phrase is **accurate**. No statement alters an existing column, and
  upgraded databases keep `varchar(255)` (R28 item 5).
- Each text then states the fresh-MySQL side effect in the same sentence
  or paragraph: the column is _created_ as `varchar(191)` instead of
  `varchar(255)`. The upgrading guide says "one column is created shorter".
- So the difference between a fresh and an upgraded database is stated
  without the wording implying an ALTER.

Re-audit criteria:

- **The fresh-schema diff matches the docs.** R28 item 2: the `create
  index` plus `crmOutbox.scopeId` `varchar(255)` → `varchar(191)`, nothing
  else.
- **The probe behaves as documented.** My new probe
  `tests/audit/d16-long-scope-probes.test.ts` uses the real API, a deal in
  a scope resolved to an id of 191 or 192 characters, on fresh test
  databases:

  | Adapter       | 191 + webhook | 192, no webhook              | 192 + webhook                                                       |
  | ------------- | ------------- | ---------------------------- | ------------------------------------------------------------------- |
  | MySQL 8.4     | stored        | stored (`crmDeal` keeps 255) | **fails**: `Data too long for column 'scopeId'`, transactional mode |
  | PostgreSQL 16 | stored        | stored                       | stored                                                              |
  | SQLite        | stored        | stored                       | stored                                                              |
  | memory        | stored        | stored                       | stored                                                              |

  This is exactly the documented effect: on MySQL, "the CRM write that
  records the event fails". The advice "keep scope ids at 191 characters
  or fewer" is the D-114 ruling.

**AUD-015-D16 CLOSED.**

**D15 CLOSED.**

**D17 CLOSED** (the criteria in the table above).

**D14: the data shape is now stated, but one new sentence is wrong**, see
D19. D14 itself is **CLOSED**, because its criteria are met: the tie
pattern and its effect on reads are named, and no figure is given without
its data shape. The remaining inaccuracy is tracked as D19.

#### AUD-015-D19 (LOW): "measured with few `createdAt` ties" is false for setup B, and the cost is many small groups, not many events per value

- **Requirement.** Release text must be accurate (T-CLAIMS).
- **Affected text.**
  - erasure §9: "**The figures above are not an upper bound.** They were
    measured with few `createdAt` ties. When many stored events share the
    same `createdAt` value, the scan needs many more reads".
  - The same idea, "when many stored events share the same `createdAt`
    value", appears in the upgrade-notes limitation and in upgrading.md
    ("Reads, and time, grow when many events share one `createdAt`
    value").
- **Evidence.**
  - **Setup B is not tie-free.** `tests/perf/erasure-latency.test.ts` and
    `erasure-phases.test.ts` build each batch of 200 rows synchronously
    (`Array.from(…, () => db.create({ data: event(…) }))`, with
    `createdAt: new Date(Date.now() - 1 h)`). Node gives one or two
    distinct milliseconds per 200-row batch (in 50 batches: 45 had one, 5
    had two). Better Auth stores the supplied `createdAt` unchanged
    (checked on SQLite). Setup B's 10,000 events therefore share about 50
    values, in groups of about 200.
  - **Large groups are cheap; small groups are expensive.** A group larger
    than a page is read in `id` order at one query per page. My SQLite
    runs, 20 × 10,000 rows, with the index, events per `createdAt` value:

    | Events per value |        Erase ms |
    | ---------------: | --------------: |
    |                1 |             168 |
    |                2 | 3,955 and 3,902 |
    |                3 |           2,159 |
    |              200 |     303 and 328 |

  - The cost grows with the **number of small groups** (2–3 events per
    value), up to about one read per event. It does not grow with how many
    events share a value.
- **Impact.**
  - Readers are told the published setup B figures had few ties, but they
    had large tie groups.
  - Readers are told to fear "many events per value" (bulk imports), when
    steady bursts of two or three events per millisecond are the slow case.
  - The "not an upper bound" conclusion and "create the index" advice stay
    right.
- **Note.** My own D14 corrective action (R28.3) proposed "when many
  stored events share the same `createdAt` millisecond". That wording was
  imprecise in the same way, and DX followed it.
- **Corrective action.**
  - In erasure §9, replace "measured with few `createdAt` ties" with
    setup B's real shape (batches of 200 rows created in the same
    millisecond, so large groups).
  - In erasure §9, the upgrade notes and upgrading.md, say that reads grow
    when **many small groups** of events share a `createdAt` value (two or
    three per value, worst at two). Large groups cost about one read per
    page.
  - Optionally, cite the table above (Auditor's run).
- **Re-audit criteria.**
  - No text calls setup B's data tie-free or low-tie.
  - The cost driver is stated as small groups, not as group size.

### R31.3 On internal IDs in the docs (the Orchestrator's question)

**Where they appear.**

- `docs/` cites AUD-015 IDs in 6 places. All of them are verbatim test
  titles quoted as evidence (scope-purge.md:16, privacy.md:147, erasure.md
  :22/:46/:112, contacts.md:288).
- upgrading.md also cites two `.coordination/v0.1.5/` paths as evidence.

**Effect on the package.** The npm package ships only `dist`,
`README.md`, `LICENSE` and `CHANGELOG.md`, so none of this reaches npm
users.

**My view: no finding.**

- The IDs are part of real test names, so they resolve by searching the
  repository.
- It matters only if `.coordination/` is removed from the public repository
  before release. Then the two upgrading.md evidence paths would dangle,
  and I would raise it.
- The CHANGELOG (from the changesets) must not cite them. The changesets
  I read in R28, R29 and here do not.

### R31.4 Test evidence (`93ecf9e`)

| Run                                     | Result                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| default suite, my D16 probe included    | 2937 passed, 21 skipped (DX's 2,931 + my 6); after fixing a type error in my own probe, no errors |
| D16 probe                               | MySQL, PostgreSQL, SQLite and memory as in the table above                                        |
| tie-group runs (SQLite, with the index) | 1: 168 ms; 2: 3,955 and 3,902 ms; 3: 2,159 ms; 200: 303 and 328 ms                                |

### R31.5 Status

| Item                                  | State                                                       |
| ------------------------------------- | ----------------------------------------------------------- |
| AUD-015-D14, D15, D16, D17, D18 (LOW) | **CLOSED**                                                  |
| AUD-015-D19 (LOW)                     | **Open** (new; text of IMP-15-F2)                           |
| IMP-04 (+F1)                          | **APPROVED**                                                |
| IMP-16                                | **APPROVED** (R30)                                          |
| AUD-015-A04                           | **CLOSED** (R30)                                            |
| IMP-15 (+F1, F2)                      | Approvable once D19 is corrected and re-audited (text only) |
| AUD-015-Q04, Q05 (LOW)                | Open until the known-limitation entries are published       |
| AUD-015-P03 (MEDIUM)                  | Open for IMP-17                                             |
| AUD-015-D02, P05, P06, Q01 (LOW)      | Open (release-commit checks)                                |

**v0.1.5 stays NOT APPROVABLE** until these are resolved and the
release-commit checks pass.

## R32. Audit of IMP-17 (`68ecd6d`, tip `4bab97c`) and DX's tie probe

### R32.1 IMP-17: Q-03 A/B/C documentation

I read the diff of `68ecd6d` (docs only; `src` is unchanged since
`7cc1611`). I checked it against the D-100 text in `01-status.md` and
against Legal §31.2–31.4, not against `impl/IMP-17.md`.

**Q-03 A.** D-100 names four consequences. All four are in the docs:

| D-100 Q-03 A                                                        | Where                                                                                                                                                                            | Result                                                                                                                                                                |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pending contact events may not be delivered                         | erasure guide §3: "After a contact is deleted or erased, its pending events may not be delivered … canceled, never sent, and a retry is refused with `409 WEBHOOK_EVENT_ERASED`" | Met. Uses Legal's §31.2 wording "deleted or erased" because it covers both calls. A grep finds no "after erasure" in `docs/guides`, `docs/api`, README or changesets. |
| a receiver may get `contact.deleted` without earlier contact events | erasure guide §3, last sentence                                                                                                                                                  | Met                                                                                                                                                                   |
| erasure takes precedence over at-least-once delivery                | erasure guide §3 (bold lead); ADR 0038 consequence 2                                                                                                                             | Met                                                                                                                                                                   |
| never call `crmDeleteContact` complete erasure                      | erasure guide §4: "not a complete erasure on its own", citing activity-record text (§6)                                                                                          | Met. A grep finds no text that calls it complete.                                                                                                                     |

**Q-03 B.** `docs/guides/retention.md`:

- It opens with a section headed "Nothing is pruned unless you schedule
  it". That section says that failed deliveries stay indefinitely unless
  pruned. This meets "prominently".
- The values are labelled "Recommended starting point … not mandatory;
  no law fixes a period, and using them does not by itself make your
  retention lawful". This meets Legal §31.3, including the
  no-compliance-implication guard.
- A paragraph restates three rules:
  - values take effect only in the deployer's job;
  - loop until `hasMore` is `false`;
  - dead letters stay indefinitely unless `failedOlderThanSeconds` or
    `includeFailed` is set.

  The code sample loops on `hasMore`.
- Stated defaults checked against the code:
  - `olderThanSeconds` omitted = 30 days. In
    `src/modules/webhooks/maintenance.ts` this is
    `pruneOlderThanSeconds: 30 * DAY_SECONDS`. v0.1.4 has the same value
    (there at line 124).
  - `failedOlderThanSeconds` has no default.
  - `docs/api/webhooks.md` matches (default 2592000, "unset by default").
- No text presents 30 or 90 days as a plugin default.

**Q-03 C.** `docs/guides/privacy.md` §5:

- There is no consent table, API or entity ("this release adds none").
  No `src` change.
- The four concepts are numbered separately:
  - Art. 6 basis;
  - Art. 7 consent or permission, with the national e-mail rules;
  - preferences;
  - evidence and history.
- "A custom attribute is not, on its own, evidence of consent (GDPR
  Art. 7(1))". The section says what such an attribute lacks, and that
  timeline entries are deleted with the contact.
- CCPA/CPRA: an opt-out is not consent and is not stored.
- A grep for "consent" outside `privacy.md` finds no claim in README,
  guides, API docs, architecture docs or changesets.

**Markers.** One `PENDING` marker remains in shipped docs:
`docs/adr/0038-contact-erasure-contract.md:3` (IMP-18). The other hits are
`WEBHOOK_DELIVERY_PENDING` or historical text in the Legal register.

**Tests at `4bab97c`.** Default suite: 2,939 passed, 21 skipped, no type
errors. This includes `erasure-contract-docs`, which checks the cited
test names.

### R32.2 Verdict on IMP-17 and P03

- **IMP-17: approved.** No new finding.
- **AUD-015-P03: CLOSED** for the Q-03 markers and texts. Its last open
  part, the ADR 0038 marker, moves to IMP-18. I re-audit it there. If
  IMP-18 leaves the marker, it is a release blocker under T-CLAIMS, not a
  reopening of P03.

### R32.3 DX's tie probe (`impl/imp15/ties.test.ts`, `evidence/ties-sqlite.txt`)

**Reproduced independently.** I copied the test into a scratch worktree at
`4bab97c`, changed only its output path, ran it on SQLite, and removed it.
Outbox reads for 10,000 events:

| k (events per ms) |     DX | Auditor |
| ----------------: | -----: | ------: |
|                 1 |    100 |     100 |
|                 2 | 10,199 |  10,199 |
|                 3 |  6,799 |   6,799 |
|                10 |  2,199 |   2,199 |
|                50 |    599 |     599 |
|               200 |    249 |     249 |
|           setup B |    538 |     519 |

Setup B depends on timing: batches of 200 share a millisecond, but where
the boundaries fall varies. Every other value matches exactly.

**Why k = 2 gives 10,199, not 2·100/k = 100.** My R31 estimate counted
one extra read per tie group a page meets. That is wrong. The actual cost
comes from `findCrmPage` (`src/core/listing.ts:254-358`, unchanged since
v0.1.4):

1. It asks for `wanted = limit + 1 = 101` rows.
2. It keeps only the rows before the first tie as `determinedPrefix`.
3. It reads the tie group by `id`, then starts a new range read after
   that group.

With groups of k, each range read gets about k determined rows plus one
tie group, so filling 101 rows takes about ⌈101/k⌉ rounds. Each round is
two reads (the range and the group), so a page costs 2·⌈101/k⌉ reads:

|   k | Reads per page | × 100 pages | Measured |
| --: | -------------: | ----------: | -------: |
|   2 |     2·51 = 102 |      10,200 |   10,199 |
|   3 |      2·34 = 68 |       6,800 |    6,799 |
|  10 |      2·11 = 22 |       2,200 |    2,199 |
|  50 |        2·3 = 6 |         600 |      599 |

The last page saves one read. For k ≥ 101 a group fills the page by
itself, so the cost falls to about one read per page (k = 200: 249).
**The cost driver is many small tie groups, not large ones.** k = 2 is
the worst case, about 100 times the tie-free cost. This confirms D19's
point and corrects my own R31 formula.

**Proposed IMP-15-F3 wording.** D14 and D17 were already closed in R31,
so F3 does not need to close them. F3 is the corrective for **D19**. Its
re-audit criteria stay as set in R31:

- no text calls setup B tie-free or low-tie;
- the text names many small tie groups as the cost driver, not group size.

A good F3 should also give the measured k = 2 figure or the per-page
formula. F3 (`c9396eb`) reached the feature branch while I was writing
this section. This section does not audit it. I will rule on D19 when F3
is routed to me.

## R33. Audit of IMP-18 (ADR 0038, `b5c7db5`) and IMP-15-F3 (`c9396eb`, tip `e24b07b`)

I read ADR 0038 as it stands at `e24b07b`. That is IMP-18 plus F3's
alignment of decision 7 and the consequences. I checked every claim
against D-100, the code and my earlier evidence, not against
`impl/IMP-18.md`.

### R33.1 ADR 0038 against D-100

| D-100 requirement                    | ADR text                                                                                                                                                                                     | Check                                                                                                                                                                                                                                                                                   | Result                                                                                                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delete/erase distinction             | Decision 1: `crmDeleteContact` erases stored events, keeps activity text, "never described as a complete erasure". Decision 3: `crmEraseContact` is the complete operation.                  | Matches R29 and the erasure guide §4 and §6                                                                                                                                                                                                                                             | Met                                                                                                                                                                                |
| Erasure precedence                   | Decision 2: pending events may not be delivered "after a contact is deleted or erased"; a retry gets 409; `contact.deleted` can arrive without earlier events                                | Legal §31.2 wording                                                                                                                                                                                                                                                                     | Met                                                                                                                                                                                |
| Check-to-send window                 | Decision 2, AQ-02 paragraph                                                                                                                                                                  | `dispatcher.ts:382-407`: the signing secrets are decrypted inside `buildWebhookRequest` before the final `subjectState` check. After the check there is only the lease `findOne`, then `sendWebhookRequest`. The cited test name exists in `tests/integration/contact-erasure.test.ts`. | Met. "No awaited I/O" between the check and the request start is true for the subject check. The lease re-read is awaited too, but it only lets the attempt send less, never more. |
| `reason` semantics                   | Decision 6. Set only by `crmEraseContact`; key missing otherwise; absence does not permit keeping data; Art. 19 stays with the controller (R-31-M1, R-31-M2).                                | Matches R29                                                                                                                                                                                                                                                                             | Met                                                                                                                                                                                |
| D-105: two events in either order    | Decision 6: "receivers get both, in either order, and handle both"; consequence on duplicates                                                                                                | R29: DX's both-order tests                                                                                                                                                                                                                                                              | Met                                                                                                                                                                                |
| D18: another event after pruning     | Decision 6: "records nothing more while that event is stored, and records another once pruning has removed it"                                                                               | My D18 probe                                                                                                                                                                                                                                                                            | Met; same wording as the R31 closure of D18                                                                                                                                        |
| Index and its migration              | Decision 7: 1.7 migration (MongoDB at start); by hand on 1.6, also on MongoDB                                                                                                                | My R28 observation: 1.6 + Mongo creates no `crmOutbox` index; upgrading guide "Better Auth 1.6"                                                                                                                                                                                         | Met                                                                                                                                                                                |
| RR-31                                | Decision 7: MySQL databases first migrated with 1.6 fail the 1.7 migration on an older index "as it already does with 0.1.4" and apply nothing; create the index by hand                     | Matches RR-31 and my R28 item 11 run                                                                                                                                                                                                                                                    | Met                                                                                                                                                                                |
| Limitations and deployer duties      | Consequences plus a four-item deployer list (prune loop, subscriptions and manual review of v0.1.4 webhooks, manual index on 1.6 and scope ids ≤ 191 on MySQL, data outside the CRM)         | Each item links a guide section that says it                                                                                                                                                                                                                                            | Met                                                                                                                                                                                |
| No-schema-change constraint replaced | Constraints: "The only schema change is one index"; no table, no altered column. MySQL side effect (`varchar(191)` on fresh 1.7 databases; 192–255 fail as in five other tables since 0.1.4) | My D16 probe and Q05 (five tables)                                                                                                                                                                                                                                                      | Met                                                                                                                                                                                |
| Advisory warning (Q-04)              | Decision 8                                                                                                                                                                                   | Matches R30 (IMP-16)                                                                                                                                                                                                                                                                    | Met                                                                                                                                                                                |

Other checks:

- **Forward-looking sentence.** "An index on the subject is under
  consideration for a later release" is backed by BL-01 in
  `42-future-backlog.md`. It promises nothing.
- **Index of ADRs.** `docs/adr/README.md` lists 0038 as Accepted.
- **Anchors.** Both upgrading-guide anchors exist.
- **Markers.** No `PENDING` marker remains in `docs`, `.changeset` or
  README. Hits for `WEBHOOK_DELIVERY_PENDING` and history in the Legal
  register are not markers.
- **Status.** "Accepted (maintainer decisions…)". The maintainer made
  acceptance conditional on the update. With Legal's §36 acceptance and
  this review, that condition is met.

**Tie-cost consequence after F3.** The ADR states only the cause: "tied
in many small groups (two or three events per value)". It does not state
the mechanism, so D20 below does not affect it. **The ADR needs no
further update for F3.**

### R33.2 IMP-15-F3: re-audit of D19

The R31.2 criteria are met:

- **Setup B is not called tie-free or low-tie.** §9 now states the seed
  shape: groups of up to 200, one to a few distinct milliseconds per
  batch. The old "measured with few ties" is gone.
- **Many small groups are named as the cost driver** in the upgrading
  guide, erasure §9, the upgrade-notes changeset and the ADR.
- **The probe figures are labelled as one run on SQLite** and match my
  reproduction (R32.3). The changeset gives the k = 2 figure, as I
  recommended.

**AUD-015-D19: CLOSED.**

**The distinct-millisecond discrepancy.** Neither count is wrong. Both
perf seeds (`tests/perf/erasure-latency.test.ts` and
`erasure-phases.test.ts`) build each row's `createdAt` from `Date.now()`
inside a synchronous `Array.from` of 200 rows, so there is no fixed
timestamp. How many milliseconds a batch spans depends on how fast that
loop runs. Payload encoding runs per row, so a loaded machine spans more.

| Run  | Distinct milliseconds                   |
| ---- | --------------------------------------- |
| Mine | 1–2 per batch; 45 of 50 batches had one |
| DX's | about 4 per batch (201 over 50 batches) |

"One to a few distinct milliseconds per batch" is accurate for both.
The phrase before it, "batches of 200 **with one timestamp**", is not
quite accurate; see D20.

### R33.3 New finding

#### AUD-015-D20 (LOW): F3 describes the tie mechanism as "each group at a page boundary"; the code rereads every tie group the scan meets

- **Requirement.** Release text must be accurate (T-CLAIMS). The
  explanation should not suggest that small groups are cheap except at
  page edges.
- **Affected text.**
  - `docs/guides/upgrading.md`, "Why ties matter": "each group at a page
    boundary is read again in `id` order".
  - `docs/guides/erasure.md` §9: the same sentence.
  - Nit, also §9: "batches of 200 with one timestamp".
- **Evidence.** In `src/core/listing.ts`, `findCrmPage` handles every
  range read the same way:
  1. `determinedPrefix` keeps only the rows **before the first tie**;
  2. the tied value is read by `id`;
  3. a new range read starts after it.

  So every tie group inside a page costs one group read plus one new range
  read, not only a group at a page boundary. If only boundary groups were
  read again, k = 2 would cost about 200 reads, not the 10,199 that the
  same paragraph cites (2·⌈101/k⌉ per page, R32.3). The sentence
  contradicts the figures next to it.
- **Reproduction.** Read `listing.ts:254-358`, or run DX's
  `impl/imp15/ties.test.ts`. k = 2 gives 10,199 reads; the boundary-only
  model predicts about 200.
- **Impact.** Small. The cause ("many small groups") and the figures are
  right. A reader who reasons from the mechanism could conclude that ties
  inside a page are free.
- **Corrective action.** Replace the clause with, for example: "each
  group the scan meets ends a read: the scan reads the group in `id`
  order and starts a new read after it, so a page costs about two reads
  per tie group in it". For the nit, write "created within one or a few
  milliseconds" instead of "with one timestamp".
- **Re-audit criteria.**
  - No text limits the extra reads to groups at a page boundary.
  - The stated mechanism is consistent with the k = 2 figure.
  - Text only; the ADR is not affected.

### R33.4 Verdicts

- **IMP-18 (ADR 0038): approved.** The D-100 condition for "Accepted" is
  met from the Auditor's side.
- **IMP-15-F3: D19 closed.** New D20 (LOW, text only). D20 does not
  block IMP-18.
- **IMP-15:** approvable once D20 is corrected and re-audited.
- **Tests at `e24b07b`.** Default suite: 2,945 passed, 21 skipped, no
  type errors. The AQ-02 test name the ADR cites exists.
- **Still open:**
  - Q04 and Q05, until the known-limitation entries are published and I
    have read them;
  - the release-commit checks D02, P05, P06 and Q01;
  - nothing else from IMP-18; F1 is covered in R33.5.

### R33.5 Addendum: IMP-18-F1 (`80305c5`, merged at `7f5c009`)

F1 reached the feature branch while I was writing this section, so I
reviewed it as well:

- **Decisions 1 and 3.** `crmEraseContact` is now "the CRM's complete
  erasure operation, within the limits stated there". Decision 3 names
  the limits: what decision 5 lists, and activity-record text with
  `activityRecords: "keep"`. This is accurate, and it narrows the earlier
  wording.
- **New deployer duty.** "Never expose `crmEraseContact` or
  `crmExportContactData` on a route without your own authentication,
  authorization and identity verification". Both endpoints use
  `SERVER_ONLY_METADATA` (`src/modules/contacts/endpoints.ts:151,164`),
  so the plugin itself exposes no route; the duty concerns the deployer's
  own routes. The `privacy.md#4-requests-from-the-people-in-your-crm`
  anchor exists.

No new finding. **IMP-18 including F1: approved.**

## R34. Audit of IMP-19 (`5b712b5`): T-CLAIMS guard for "No migration is needed"

The change is test-only: `tests/unit/claims-guard.test.ts`. I checked it
against Legal §35.5 and against the files T-CLAIMS scans.

### R34.1 Scope as implemented

- **The phrase:** `/\bno migration is needed\b/giu`. It runs after the
  shared `normaliseClaimText`, which unwraps links, strips tags,
  emphasis and entities and collapses whitespace. It runs on the text both
  with and without HTML comments.
- **Files scanned:** the same set as T-CLAIMS (`scannedDocuments`):
  - README, CHANGELOG, SECURITY and CONTRIBUTING;
  - every `.md` under `.changeset` and `docs`;
  - comments in `src/**/*.ts`;
  - `package.json` description and keywords.
- **Exclusions:** only `docs/legal/privacy-requirements-v0.1.5.md`. A test
  confirms that this file is scanned, so the exclusion is real. The
  general `docs/legal/` exemption and the allowlist markers do not apply;
  fixtures show this.
- **CHANGELOG:**
  - It is checked from the top to the first line that is exactly
    `## 0.1.4`.
  - If that line is missing, the whole file is checked, and the
    legitimate 0.1.3 occurrence (CHANGELOG line 56) then fails the test.
    This is fail closed, as required.
  - CRLF line endings take the same fail-closed path.
  - A changeset body cannot produce an exact `## 0.1.4` line inside the
    new section, because `changeset version` indents continuation lines.

### R34.2 Independent mutations

Each mutation was restored afterwards.

| Mutation                                                                                  | Expected | Result  |
| ----------------------------------------------------------------------------------------- | -------- | ------- |
| Phrase appended to `upgrading.md`, wrapped over two lines with emphasis and double spaces | fail     | fail    |
| Phrase in a new `## 0.1.5` section at the top of CHANGELOG                                | fail     | fail    |
| `## 0.1.4` heading renamed (`## 0.1.4 (2026-11-30)`): fail closed                         | fail     | fail    |
| Changeset with `is&nbsp;needed`                                                           | fail     | fail    |
| Changeset with `No [migration](x.md) is needed`                                           | fail     | fail    |
| Changeset with a raw U+00A0 between words                                                 | fail     | fail    |
| Phrase in a comment in `src/index.ts`                                                     | fail     | fail    |
| Unmodified tree                                                                           | pass     | 87 / 87 |

My first CHANGELOG mutation was a no-op: I matched `# Changelog`, but the
file starts with `# @gosiedigital/better-auth-crm`. I redid it with a
correct insertion, and the result in the table is from that rerun. DX's
four mutations cover the scope rules; mine cover normalisation and
placement.

### R34.3 Observations (no finding)

The guard checks the exact phrase, as Legal scoped it. These limits are
recorded, not raised:

- **Equivalent wording.** "No schema change", "no migrations are
  required" and similar are not checked. I grepped every scanned file
  outside the register. The only hits are in released CHANGELOG sections:
  0.1.4 line 7 ("No schema change", true for that fix) and 0.1.3 line 56.
  No changeset, guide, README or `src` comment contains one.
- **String literals.** Strings in `src` are not scanned, only comments.
  A grep finds the phrase in no `src` string.

### R34.4 Verdict

**IMP-19: approved.** It meets Legal §35.5 and fails closed as required.
It is now part of the release-commit run (T-CLAIMS). At the tip,
`claims-guard`: 87 / 87.

### R34.5 Addendum: follow-up `b26567e` (tip `6c20bed`)

This commit is test-only. It adds two fail-closed fixtures, and both
expect a finding:

- a CHANGELOG with a `## 0.1.5` section and no `## 0.1.4` heading;
- a CHANGELOG with no headings at all.

Both are cases of the "heading missing" branch that R34.1 describes. They
add regression coverage and change no behaviour. The production scan is
unchanged. At the merged tip, `claims-guard` passes 89 / 89.

**IMP-19 (`5b712b5` + `b26567e`): approved.**

## R35. Re-audit of IMP-15-F4 (`9de3c25`, tip `624ba54`): D20, Q04, Q05

F4 is docs only. It changes the upgrading guide ("Why ties matter"),
erasure guide §9 and `.changeset/upgrade-notes-0-1-5.md`.

### R35.1 AUD-015-D20: CLOSED

The R33.3 criteria are met:

- **The mechanism.** Both guides now say: "Each group the scan meets ends
  a read: the scan reads the group in `id` order and starts a new read
  after it, so a page costs about two reads per tie group in it".
  - This matches `findCrmPage` (`listing.ts`): `determinedPrefix`, then a
    group read, then a new range read.
  - It is consistent with the cited k = 2 figure: 2·⌈101/2⌉ = 102 reads
    per page × 100 pages ≈ 10,199.
- **No boundary-only text.** A grep of `docs`, `.changeset` and README
  finds no "page boundary" in this sense. The one hit,
  `crm-api-foundation.md:215`, is about cursor rows that can repeat when
  they share a millisecond, which is a different and correct statement.
  "With one timestamp" survives only in the Legal register, which is
  history.
- **The nit.** §9 now says "batches of 200 created within one or a few
  milliseconds", which matches both seeds (R33.2).

### R35.2 AUD-015-Q04: CLOSED

The re-audit criterion was a tracked issue or a known-limitation entry
before release. Both now exist:

- BL-17 and RR-32 track it.
- The upgrade notes add "Tied sort values multiply list reads (since
  0.1.4)". The entry:
  - names every sorted list, not only erasure and export;
  - gives the mechanism, which matches the code;
  - says results stay correct;
  - links pagination §5 and "What was measured". Both anchors exist.

Observation (no finding): `crm-api-foundation.md` §5, pre-existing text,
says a page needs "more [queries] only when it spans several such
groups". That is true but does not give the size of the effect. The new
entry and the guides give it.

### R35.3 AUD-015-Q05: CLOSED

The re-audit criterion was a scope id rejected by validation, or
documented as unsupported on MySQL. The upgrade notes add "Scope ids
longer than 191 characters fail on MySQL":

- The five tables named (`crmContact`, `crmCompany`, `crmTag`,
  `crmSegment`, `crmAttributeDefinition`) match my Q05 evidence exactly.
- It adds `crmOutbox` on fresh 0.1.5 databases (D16).
- It says to keep scope ids at 191 characters or fewer on MySQL, and
  links the upgrading guide section (anchor exists).
- BL-16 and RR-33 track the validation change.

### R35.4 Verdicts

- **D20, Q04 and Q05: CLOSED.**
- **IMP-15 (with F1–F4): APPROVED.** Every finding raised against it
  (D14–D20, Q04, Q05) is closed.
- **Tests at the merged tip.** Default suite: 2,967 passed, 21 skipped,
  no type errors.
- **For the release-commit run.** After `changeset version`, I will check
  that both new known-limitation bullets reach CHANGELOG.md unchanged.
  The release-commit checks D02, P05, P06 and Q01 remain.

## R36. Best-effort erasure on an adapter without transactions: hooks and handlers can be skipped (DX observation, verified)

The Orchestrator asked me, after CI run 47702392188, to verify DX's
observation independently and to make no `src` change. My probe is
`tests/audit/besteffort-nontx-probes.test.ts`. I ran it on Better Auth
1.6.0 SQLite, in a local copy built like `scripts/compat.sh`, and on
Better Auth 1.7 with SQLite, memory, PG 16, MySQL 8.4 and Mongo 7.

### R36.1 Result

| Adapter                              | Real transactions | Delete result                              | Hook and handler after the delete | After `crmEraseContact` recovery | PII in the outbox after recovery | Stored `contact.deleted` |
| ------------------------------------ | ----------------- | ------------------------------------------ | --------------------------------- | -------------------------------- | -------------------------------- | ------------------------ |
| 1.6.0 SQLite                         | no                | 500 `CONTACT_ERASURE_FAILED`, contact gone | **none**                          | **none**                         | none                             | 2                        |
| 1.7 SQLite, memory, PG, MySQL, Mongo | yes               | 500 `CONTACT_ERASURE_FAILED`, contact gone | `hook`, `event` (once)            | unchanged (once)                 | none                             | 2                        |

The probe makes the first outbox update fail once the contact row is
gone. It patches only the endpoint adapter object, so with real
transactions the failure lands in the final pass after commit.

**DX's observation is real.** The cause, in
`src/modules/contacts/service.ts` `deleteContactErasing`:

1. On an adapter without transactions, `events.transaction` hands out the
   adapter itself.
2. `trx.delete` of the contact is therefore final at once.
3. If `erasure.eraseIn(trx)` then fails (the next step inside the
   callback), the error leaves the function. The H-1 code (afterDelete
   hooks, then `events.emit()`) runs only on a failure in the final pass
   after the transaction.
4. The recovery path never notifies in-process consumers. Its own
   documentation says so: "never by a recovery call".

So neither the afterDelete hooks nor the in-process `contact.deleted`
handlers ever run for that contact.

**What still holds:**

- The caller gets `500 CONTACT_ERASURE_FAILED`, never success.
- The recovery erases every stored copy.
- Webhook receivers get `contact.deleted`: the delete recorded it before
  the failing step, and the recovery adds one with `reason`.

### R36.2 New finding

#### AUD-015-D21 (LOW, text required before release; code deferred): on an adapter without transactions, a best-effort erasure failure inside the delete step skips afterDelete hooks and in-process handlers for good, but erasure guide §7 says they "ran once, with the failed call"

- **Requirement.** Release text must be accurate (T-CLAIMS). Legal §18.3
  H-1 requires that after-delete consumers learn of a committed delete.
- **Affected text and code.**
  - `docs/guides/erasure.md` §7: "The in-process `contact.deleted` handler
    and the `afterDelete` hooks ran once, with the failed call; the
    recovery does not call them again". This is true only when the adapter
    runs real transactions.
  - `src/modules/contacts/service.ts` `deleteContactErasing`: `eraseIn`,
    and also `events.record`, which fail after `trx.delete` without a real
    transaction.
- **Scope.** Only `webhooks.outbox: "best-effort"` on an adapter without
  real transactions. Per `better-auth-compatibility.md`, that is every
  Better Auth 1.6 Kysely setup without `transaction: true` (the 1.6 SQL
  databases by default), or a custom adapter without transactions. It
  needs a database error in that step. With transactions, or in the
  default transactional mode, the path is unreachable.
- **Pre-existing part.** The compatibility doc already says that without
  transactions a failure can leave part of a write. 0.1.5 adds a new
  failure point (`eraseIn`) and the H-1 claim that does not hold here.
- **Reproduction.** `tests/audit/besteffort-nontx-probes.test.ts` on
  Better Auth 1.6.0: `seen` stays `[]` after the delete and after the
  recovery (R36.1).
- **Impact.** A deployer who uses `afterDelete` or a `contact.deleted`
  handler to erase or notify outside the CRM never gets the call. That
  means data outside the CRM, or Art. 19 notification of in-process
  recipients. The guide tells them the call already happened, so they have
  no reason to repeat it. Low likelihood (a database error in one step, on
  1.6 in best-effort mode), but privacy-relevant and silent after a
  successful recovery.
- **Corrective action.**
  - **Text, before release:** qualify §7. For example: "With an adapter
    that runs transactions. Without transactions (for example Better Auth
    1.6 Kysely without `transaction: true`), a failure can come after the
    contact row is gone and before the hooks run; then neither the
    `afterDelete` hooks nor the in-process `contact.deleted` handlers run,
    and the recovery does not run them. Run that after-delete work for the
    id yourself". A grep finds no other restatement in `docs`, `.changeset` or README
    (only §7, lines 281–285).
  - **Code, maintainer decision, not for this release unless decided:**
    run the H-1 notification also when the in-transaction step fails after
    the row is gone on an adapter without transactions, or have the
    recovery notify when no earlier notification happened.
- **Re-audit criteria.**
  - No text states unconditionally that hooks and handlers ran with the
    failed call.
  - The qualification names the condition (no real transactions) and the
    deployer's action.
  - My probe keeps passing unchanged, or is inverted with a code fix.

### R36.3 Status

- Item (1), DX's 1.6 gating `f6b5270`: not pushed yet. I will review it on
  arrival against: no weakened assertion, and each skip gated only on
  atomic semantics.
- D21 is open (LOW, text). It must be corrected before the release
  candidate, or carried as an explicit known limitation the maintainer
  accepts.

## R37. AUD-015-D21 amended after Legal §38; Remedy A against Remedy B

Legal §38 (`4bb1c4c`) rules DX's observation blocking under VETO-LEG-001.
Whether it blocks legally is Legal's decision. My R36 verification is
separate from DX's R-38-M1 test: it is my own probe, my own injection and
my own adapter set.

### R37.1 Affected text, corrected

My R36 grep missed the changeset because its wording differs. D21's
affected text is:

- `docs/guides/erasure.md` §7, lines 281–285: "ran once, with the failed
  call; the recovery does not call them again".
- `.changeset/contact-delete-erases-webhook-events.md` line 20: "A failure
  after the delete has committed is reported only after the `afterDelete`
  hooks and the in-process `contact.deleted` handler have run".
  - On an adapter without transactions, the delete "commits" when
    `trx.delete` runs, and then this statement is false.
- The same changeset, line 11: "In-process handlers are notified by the
  delete only, never again by a recovery". This is accurate, but on the
  same path it means they are never notified at all.

### R37.2 Severity: raised to MEDIUM

The reason is one I did not weigh in R36. **The caller cannot tell the two
cases apart.** Both return `500 CONTACT_ERASURE_FAILED` with the contact
gone:

- with transactions, or a failure in the final pass: hooks and handlers
  ran;
- without transactions, a failure in the delete step: they did not run.

The release text tells the deployer it is always the first case. A
deployer who follows the docs therefore never repeats their after-delete
work. Likelihood stays low (1.6 in best-effort mode, plus a database error
in one step). Impact on data outside the CRM is direct.

### R37.3 Remedy A (docs) against Remedy B (src fix)

**Remedy A: docs only.** A text that closes D21 must:

1. qualify the release text above (erasure §7 and changeset lines 11 and
   20) with the condition: adapters without real transactions, for
   example Better Auth 1.6 Kysely without `transaction: true`;
2. state that after `CONTACT_ERASURE_FAILED` on such an adapter, the
   caller cannot know whether the hooks and handlers ran. The deployer
   must then run their after-delete work for that id themselves, and make
   it idempotent, because it may already have run;
3. recommend `transaction: true` on 1.6, or the transactional outbox,
   which makes the path unreachable;
4. add a known-limitation entry to the upgrade notes;
5. add a backlog item for Remedy B.

- **Pro:** no `src` change at the end of the cycle; no regression risk;
  the D21 probe stays green unchanged.
- **Con:** it moves an invariant (a committed delete always notifies
  in-process consumers) onto every deployer of an affected setup, as a
  manual duty triggered by an error code that does not say which case
  occurred.

**Remedy B: src fix.** The smallest change I can see in
`deleteContactErasing`:

1. Note when `trx.delete` has run on a `trx` that is the adapter itself.
   The plugin already uses this test at startup (`src/plugin.ts:202`).
2. If the callback then throws, run the existing H-1 branch (afterDelete
   hooks with their errors logged, then `events.emit()`) before
   rethrowing.

Care points:

- If `events.record` itself failed, the buffered in-process
  `contact.deleted` may be missing. The fix must make sure the handler
  still gets it, or document that sub-case.
- An afterDelete hook that throws must not hide the erasure error (the
  existing H-1 test).
- With real transactions nothing may change. The H-1 tests and my probe
  cover that.

Pros and cons:

- **Pro:** it restores the documented contract, so the release text
  becomes true without a qualification. It is small and local, and my
  probe gives the inverted test for free: on 1.6 SQLite `seen` becomes
  `["hook", "event"]`.
- **Con:** a `src` change after the freeze.
  - It needs Legal's and my re-review.
  - It needs the full matrix, including the 1.6.0 and release-1.6 CI
    jobs, because only they exercise the path.
  - It needs new tests for the record-failure sub-case.

**My view.** Both are acceptable to me for closing D21. **B is the better
fix**, because the alternative leaves deployers with a duty they cannot
detect from the error. **A is acceptable** only if it carries all five
points above, especially point 2. A text that only says "may not run"
without telling the deployer what to do does not close D21. The choice
is the maintainer's.

**Re-audit criteria:**

- Under A: points 1–5 are present and consistent across the three places;
  the probe stays unchanged and green.
- Under B:
  - the probe inverted: on 1.6 SQLite `seen` is `["hook", "event"]` after
    the failed delete and unchanged after the recovery;
  - a test for a failure of `events.record` after the delete;
  - the existing H-1 tests unchanged;
  - full matrix and both 1.6 CI jobs green;
  - the text corrected only where the behaviour changed.

## R38. Review of the Better Auth 1.6 gating (`7df7e65`), IMP-20 (`c43688b`, `73a4f06`) and the D21 re-audit

I merged DX's stack (`claude/practical-shannon-peigk8`, tip `73a4f06`)
into my branch. The review below is of my merge commit `2372b56`.

### R38.1 Better Auth 1.6 gating (`7df7e65`; the Orchestrator also named `f6b5270`): approved

- **New helper.** `tests/helpers/transactions.ts` adds
  `runsTransactions(kind)`, which is cached and uses the same identity
  test as `src/plugin.ts:202`, and `outboxFor(kind)`.
- **No assertion removed or weakened.** Every removed line in
  `tests/integration` is configuration (`outbox: "transactional"` replaced
  by a parameter) or part of the injector.
- **Skips only on atomic semantics.**
  - In `contact-erasure-activity-records`, all 14 tests of the mode suite
    skip only for `mode === "transactional" && !t.atomic`, through
    `runnable(ctx)` or an explicit check. The best-effort tests still run.
  - The three ungated tests there are outside the mode suite and use
    best-effort explicitly.
  - No other file skips. `contact-deleted-reason`,
    `webhook-erasure-warning`, `privacy-guide-recipes` and
    `scope-purge-guide` only choose the outbox with `outboxFor(kind)`.
- **The injector change** (`contact-erasure`): `inTransaction` now
  follows the depth of open `transaction()` callbacks. Before the change,
  on an adapter that hands out itself, an in-callback step counted as
  "not in a transaction", so the H-1 tests failed the wrong step on 1.6.
  With real transactions, the transaction adapter is still wrapped as
  before. The H-1 tests' own lines are unchanged.

### R38.2 IMP-20 against R37.3 and Legal R-38-M3/M4/M5

**Source** (`deleteContactErasing`; the diff was read in full):

- With `trx !== access.adapter` (a real transaction) the path is
  unchanged: `return afterRowDelete()`, so a failure rolls back.
- Without transactions, a failure in `events.record` or `eraseIn` after
  the row delete is kept in `failure`. The callback returns, so the
  recorded event is kept. Then the final pass runs (`failure ??=`), then
  `afterCommit`, then the H-1 branch: hooks with their errors logged, and
  `emit()`. Finally the 500 is thrown. **R-38-M4 is met:** the error is
  only deferred, never swallowed.
- `activities.afterCommit()` runs only activity after-hooks, and
  `runCrmAfterHooks` catches and logs hook errors
  (`src/core/hooks.ts:611-615`). So nothing between the failure and the
  contact's `afterDelete` hooks can skip them. The guide's "an
  `afterDelete` hook, which runs in every case above" holds.
- Identity test: an adapter wrapper whose non-transactional `trx` is a
  different object would keep the old behaviour. The plugin's startup
  probe makes the same assumption. Noted, not raised.

**D21 re-audit (R37.3, Remedy B):**

| Criterion                                                                                                        | Evidence                                                                                                                                                                                | Result                          |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Probe inverted: 1.6 SQLite `seen` is `["hook","event"]` after the failed delete and unchanged after the recovery | `tests/audit/besteffort-nontx-probes.test.ts` (`2372b56`) on 1.6.0                                                                                                                      | Met                             |
| Probe fails against the old code                                                                                 | Mutation: `service.ts` from `e9283ed` on 1.6.0, both probe cases fail                                                                                                                   | Met                             |
| A test for a failure of `events.record` after the delete                                                         | DX: "recording contact.deleted fails … the hook runs, the handler does not". My probe: "R37 care point". On 1.6.0: hook only, 500, the recovery stores one event with `reason`, no PII. | Met                             |
| Existing H-1 tests unchanged                                                                                     | Diff: only the injector lines changed                                                                                                                                                   | Met                             |
| Control: atomic adapters unchanged                                                                               | My probe on 1.7 (SQLite, memory, PG, Mongo); DX's control test                                                                                                                          | Met                             |
| Full matrix and both 1.6 CI jobs green                                                                           | Local: 1.6.0 full suite 2,932 passed, 67 skipped, 0 failed; 1.7 default 2,979 passed, 23 skipped. The CI run of the candidate is outstanding.                                           | **Pending CI. Blocked by D22.** |
| Text corrected where the behaviour changed                                                                       | R38.3                                                                                                                                                                                   | Met, except D23                 |

**R-38-M5 (Legal):** DX's R-38-M1 tests replace `transaction()` with
Better Auth 1.6's behaviour, so they run on every version. My probe runs
on real 1.6.0. Each sentence in §7 cites its test by name.

### R38.3 Release text

- **Changeset `contact-delete-erases-webhook-events`:**
  - Line 20: the false "reported only after … have run" is gone. It now
    states the cases, the record-failure exception, that a throwing hook
    does not stop the 500, and the general rule.
  - Line 11 carries the general rule too.
  - Legal §38.5 is met.
- **Erasure guide §7** gives the cases with tests, the exception, the
  general rule, and idempotency.
- **Privacy guide §4** gives the rule and the exception.
- **Upgrade notes** put the rule in the transactional bullet, which Legal
  §38.5 accepted.

### R38.4 New findings

#### AUD-015-D22 (MEDIUM, test-only; blocks a green CI): order-dependent assertion in the R-38-M1 test fails at random on MySQL

- **Requirement.** CI must be green on the release candidate (Q01/D02).
  Tests must be deterministic.
- **Affected code.** `tests/integration/contact-erasure.test.ts:1382`.
  It asserts the two stored `contact.deleted` payloads in order (plain,
  then with `reason`). `t.outbox()` (line 142) is `findMany` without
  `sortBy`, and MySQL returns rows in primary-key order, which is
  arbitrary for random string ids.
- **Evidence and reproduction.** On local MySQL 8.4, running
  `CRM_TEST_ADAPTERS=mysql … contact-erasure.test.ts -t "R-38-M1"` six
  times failed four times: "expected [ { scopeId: 'default', …(2) }, …(1)
] to deeply equal …". The event with `reason` came first. PG and Mongo
  passed in my runs. Product behaviour is correct: both events are
  stored.
- **Impact.** The MySQL CI job of the candidate would probably fail. That
  costs another push and CI run, or a red Q01/D02.
- **Corrective action.** Use an order-independent check: `toHaveLength(2)`
  plus `toEqual(expect.arrayContaining([...]))`. Line 1423 has a single
  element and is fine.
- **Re-audit criteria.** I will run `-t "R-38-M1"` 10 times on MySQL; all
  10 must pass.

#### AUD-015-D23 (LOW, text): ADR 0038 decision 3 omits the record-failure exception

- **Requirement.** T-CLAIMS. Legal R-38-S1 asked for "the in-process
  handler where the event was recorded".
- **Affected text.** `docs/adr/0038-contact-erasure-contract.md:68-72`:
  "the call runs the `afterDelete` hooks and in-process handlers once".
- **Evidence.** DX's test and my probe: when recording `contact.deleted`
  fails, the handler does not run.
- **Corrective action.** Add "and, where `contact.deleted` was recorded,
  the in-process handlers".
- **Re-audit criteria.** The ADR states the exception.

### R38.5 Log wording (Orchestrator's question)

The `erasing` wrapper (`service.ts:798-815`) now also covers a failure of
`events.record`. It logs "erasing a deleted contact's webhook events
failed (ClassName [code])". For a record failure that is slightly broad,
but it logs no personal data, and no doc or test quotes it. **Not a
finding.** A wording like "completing a deleted contact's erasure failed"
would be more accurate, but it is optional.

### R38.6 Status

- **7df7e65: approved.**
- **IMP-20 src and text: approved, subject to D22 and D23.**
- **D21:** closes when D22 is fixed and the candidate's CI run is green,
  including both 1.6 jobs and MySQL.
- **Open:** D22 (MEDIUM, test), D23 (LOW, text), and the release-commit
  checks D02, P05, P06 and Q01.

## R39. Release-commit checks on candidate `9a7f40b` (CI run 47767846141)

### R39.1 The candidate and its CI run, checked from primary sources

- **The run.** `gh api …/actions/runs/47767846141` reports:
  - head SHA `9a7f40bc082e878089574acaf09a45fd18fa3153` on
    `feature/v0.1.5-privacy-compliance`, event `pull_request`;
  - attempt 1, so the run was not re-run;
  - conclusion `success`.
- **What CI actually tested.** A `pull_request` run checks out the PR's
  merge ref. `origin/main` is `2533f41` (v0.1.4), an ancestor of
  `9a7f40b`, so the merge ref has the candidate's tree.
- **What the candidate contains.** `9a7f40b` contains my `2372b56`, the
  inverted D21 probe. It does not contain `16edb8a` (R38), which is only
  the audit report.
- **All 10 jobs succeeded.** I read every job log myself:

| Job                                    | Better Auth resolved | Tests                                                |
| -------------------------------------- | -------------------- | ---------------------------------------------------- |
| Lint, typecheck, test, build (Node 22) | 1.7.28 (lockfile)    | 2,979 passed, 23 skipped; `pnpm build` ran           |
| Lint, typecheck, test, build (Node 24) | 1.7.28               | 2,979 passed, 23 skipped                             |
| PostgreSQL 16 (full test suite)        | 1.7.28               | 2,979 passed, 23 skipped (2,379 "on postgres" lines) |
| MySQL 8.4 (full test suite)            | 1.7.28               | 2,979 passed, 23 skipped (934 "on mysql" lines)      |
| MongoDB 7 (full test suite)            | 1.7.28               | 2,979 passed, 23 skipped (852 "on mongodb" lines)    |
| Better Auth 1.6.0                      | 1.6.0                | 2,932 passed, 67 skipped                             |
| Better Auth release-1.6                | 1.6.35               | 2,932 passed, 67 skipped                             |
| Better Auth 1.7.0                      | 1.7.0                | 2,979 passed, 23 skipped                             |
| Better Auth latest                     | 1.7.29               | 2,979 passed, 23 skipped                             |
| Better Auth beta                       | 1.8.0-beta.12        | 2,979 passed, 23 skipped                             |

The counts equal my local runs at `2372b56`: 2,979/23 on 1.7 and 2,932/67
on 1.6.0 (R38).

### R39.2 Findings closed on this evidence

- **AUD-015-Q01: CLOSED.** CI ran the full suite on PostgreSQL 16,
  MySQL 8.4 and MongoDB 7, against the real adapters (the per-adapter
  lines above). It also ran on Better Auth 1.6.0, 1.6.35, 1.7.0, 1.7.29
  and 1.8 beta. All are green on the candidate.
- **AUD-015-D02: CLOSED.**
  - T-CLAIMS runs in CI: `tests/unit/claims-guard.test.ts`, 89 tests,
    including IMP-19, passed in the Node 22 job.
  - After `changeset version` in a throwaway worktree of `9a7f40b`,
    `claims-guard` and `erasure-contract-docs` pass (281 tests).
  - The new `## 0.1.5` section contains no "No migration is needed".
- **AUD-015-P05, P06: CLOSED.**
  - Both documented-behaviour tests run and pass in CI on the candidate:
    `privacy-round1-evidence` › "AUD-015-P05: deal timeline entries keep
    a deleted contact's id" and "AUD-015-P06: timeline entries keep a
    deleted Better Auth user's id (H-4)".
  - The residue stays documented. The user-reference footprint and the
    H-4 scrub recipe are at `privacy.md:587`.
  - Legal confirmed that R-12 and R-16 documentation suffices (my R15
    condition).
- **AUD-015-Q04, Q05: release text confirmed.** After `changeset version`,
  "Tied sort values multiply list reads (since 0.1.4)" and "Scope ids
  longer than 191 characters fail on MySQL" are in `CHANGELOG.md` §0.1.5,
  word for word as in the changeset (diff empty).
- **AUD-015-D21: CLOSED on substance.**
  - Every R37.3 criterion is met.
  - The inverted probe and DX's R-38-M1 tests pass on Better Auth 1.6.0,
    1.6.35 and every 1.7.x job, and on MySQL.
  - Its remaining condition was D22.

### R39.3 Still open

- **AUD-015-D22 (MEDIUM, test-only): not resolved by the green run.**
  - The order-dependent assertion at `contact-erasure.test.ts:1382` is
    unchanged in `9a7f40b`.
  - The MySQL job passed it this time. The same code failed 4 of 6 local
    MySQL runs (R38.4), so one green run is not evidence of determinism.
  - Released as is, the candidate's MySQL job fails about two times in
    three on any re-run, and so does any later CI run of the same commit.
- **AUD-015-D23 (LOW, text):** the ADR 0038 decision 3 exception is
  missing (R38.4).

### R39.4 Recommendation

**Not approvable as `9a7f40b`.** Every release-commit check passes except
D22 and D23. Both are corrected without a `src` change: a test-only
assertion and one ADR sentence.

The fix:

1. One commit with both corrections.
2. One push and one complete CI run.
3. My re-check: D22 by 10 of 10 local MySQL runs of `-t "R-38-M1"`; D23
   by reading the ADR; and a diff of the new candidate against `9a7f40b`
   that touches nothing else.

If that diff is limited to those two files, I will not repeat the other
release-commit checks. Q01, D02, P05, P06 and the Q04/Q05 CHANGELOG check
carry over.

The release decision stays with the Orchestrator and the maintainer.
D-100 still applies: draft PR only, no merge, tag, publish or
announcement.

## R40. Re-check of candidate `d9c45cb` (DX `e1ac5e3`, D22 and D23)

### R40.1 The diff is limited to the two files (checked myself)

- `9a7f40b` is an ancestor of `d9c45cb`.
- `git diff --stat 9a7f40b d9c45cb -- . ':!.coordination' ':!docs/legal'`
  lists exactly two files:
  - `tests/integration/contact-erasure.test.ts` (+9/−4);
  - `docs/adr/0038-contact-erasure-contract.md` (+2/−1).
- No `src`, package, changeset or CI change, so the R39 release-commit
  checks (Q01, D02, P05, P06, Q04/Q05 CHANGELOG) carry over unchanged.

### R40.2 AUD-015-D22: CLOSED

- **The fix.** The assertion now checks `toHaveLength(2)` plus
  `toEqual(expect.arrayContaining([...]))` over the two `contact.deleted`
  payloads. This is the remedy R38 proposed.
- **It compares the same thing as before.** Both elements are distinct,
  each must equal one stored payload exactly (`arrayContaining` uses
  recursive equality, so the payload without `reason` cannot match the
  one with it), and there are exactly two rows. So it is still an exact
  set comparison; only the order no longer matters.
- **Determinism, local MySQL 8.4.** I ran `-t "R-38-M1"` 10 times on
  `d9c45cb` with `CRM_TEST_ADAPTERS=mysql`:
  - all 10 runs passed, 8 passed / 96 skipped each;
  - the four R-38-M1 tests ran "on mysql" and "on memory" (verbose
    reporter).
  - At `9a7f40b` the same test failed 4 of 6 runs (R38.4).
- **Mutation check.** I changed the expected `reason: "erasure"` to
  `"export"` in the worktree. The suite then fails (4 failed), so the new
  assertion still catches a wrong payload.

### R40.3 AUD-015-D23: CLOSED

ADR 0038 decision 3 now reads: "the call runs the `afterDelete` hooks
once, and the in-process handlers once where `contact.deleted` was
recorded, then fails with `500 CONTACT_ERASURE_FAILED`; a repeat never
runs them again."

That matches:

- the code (R38): `emit()` dispatches only recorded events;
- my probe `besteffort-nontx-probes` test 2: hook yes, handler no;
- DX's third R-38-M1 test;
- Legal §38.4.

### R40.4 AUD-015-D21: CLOSED

Its last condition was D22. It is met.

### R40.5 CI run 47777803000 on `d9c45cb`

**Result: FAILURE, 9 of 10 jobs passed** (run attempt 1, `pull_request`
event, head `d9c45cbc4f55fb5f1aa1d180bcbdd216efb80319`).

- **Passed:** Node 22, Node 24, PostgreSQL 16, MongoDB 7, and Better Auth
  1.6.0, release-1.6, 1.7.0, latest and beta.
- **Failed: MySQL 8.4,** 1 failed / 2,978 passed / 23 skipped.
  - The one failure is `tests/integration/hooks.test.ts > lifecycle hooks
    on mysql > every resource and operation > operations without hooks do
    not run them`.
  - Error: `TestTimeoutError: Test timed out in 5000ms` (5,007 ms).
- **D22 passed in that job.** The R-38-M1 tests passed on MySQL there.

**The failure is not caused by `e1ac5e3`.**

- `hooks.test.ts` has no commit in `2533f41..d9c45cb`; it is the v0.1.4
  file.
- The diff (R40.1) touches no `src`.
- The same test took 1,397 ms in the MySQL job of run 47767846141 on
  `9a7f40b`.
- Locally on MySQL 8.4 at `d9c45cb`, `hooks.test.ts` passed 5 of 5 runs
  (150/150 each).
- The whole job was slower this time: 53 durations of 4 s or more,
  against 35 in the previous run.

**AUD-015-D24 (LOW, quality, new).**

- **Requirement:** the release candidate's CI must be green, MySQL
  included (D-136, D-137 (e)), and a CI result must be reproducible.
- **Affected:** the MySQL 8.4 job; the Vitest default `testTimeout` of
  5,000 ms. Many MySQL tests take 1 to 4 s in CI.
- **Evidence:** two 5,000 ms timeouts in three candidate runs, in two
  different tests, neither changed by the commit under test:
  - `624ba54`: `contact-erasure-activity-records`, the best-effort
    beforeDelete veto test (D-136);
  - `d9c45cb`: `hooks.test.ts` above.
- **Reproduction:** not locally reproducible: 5 of 5 local runs passed.
  It depends on CI runner load.
- **Impact:** a candidate's MySQL result is decided partly by chance.
  - A real regression could hide among "it is the flake again" results.
  - A good candidate can be red, as here.
  - This is not a defect in the shipped package.
- **Corrective action:** the Orchestrator or the maintainer decides; the
  rule against retries is theirs (D-137 (e)). Options:
  - (a) Set an explicit `testTimeout` for the external-database jobs, for
    example 15 s, as configuration. This skips nothing and loosens no
    assertion.
  - (b) A one-time re-run of the MySQL job on `d9c45cb`, recorded as such,
    with D24 left open.
  - (c) Accept the red result as it is. I do not recommend this.
- **Re-audit criterion:** a green MySQL 8.4 job on the candidate commit.
  If (a) is chosen, also a diff showing only the timeout setting.

### R40.6 Recommendation

- **The `e1ac5e3` fix: APPROVED.**
  - AUD-015-D21, D22 and D23 are CLOSED.
  - The diff against `9a7f40b` is limited to the two files.
  - Every R39 check carries over.
- **Candidate `d9c45cb`: not approvable on this CI run.** The MySQL 8.4
  job is red, from a cause outside the diff (D24). I do not count a red
  job as green, whatever the cause.
- **What I need to approve.**
  - A green MySQL 8.4 job on `d9c45cb`, or on a successor whose diff
    against `d9c45cb` contains only the D24 test configuration.
  - With (b) or (c) of D24, D24 stays open as a LOW quality finding. It
    does not block on its own once the job is green.
- **Unchanged:** D-100 still applies (draft PR only; no merge, tag,
  publish or announcement). The release decision stays with the
  Orchestrator and the maintainer.

## R41. AUD-015-D24 reclassified: systemic, MEDIUM (Orchestrator D-151)

### R41.1 Classification

**Systemic: yes.** D24 was LOW in R40; it is now **MEDIUM**. The severity
is for the release process, not the package: no shipped code is at fault.

The evidence:

1. **Three incidents.** The tests involved differ each time, and none of
   them changed in the commit that failed:
   - D-135: CI on `624ba54`, MySQL, the best-effort beforeDelete veto test;
   - D-143: DX's local cold run, PostgreSQL 16, three tests in hooks,
     list-authorization and scope-membership;
   - D-151: CI on `d9c45cb`, MySQL, `hooks.test.ts` "operations without
     hooks do not run them".
2. **No headroom against the limit.** The `d9c45cb` MySQL job log has
   many tests at 1 to 4.2 s against the 5,000 ms Vitest default. The
   job's durations of 4 s or more went from 35 to 53 between two runs
   of nearly the same tree. A slower runner alone pushes a test over.
3. **The configuration already admits the cause, for one adapter
   only.** `vitest.config.ts:7-10` (since `9726669`, v0.1.4 line) gives
   MongoDB `testTimeout: 30_000` because "test instances create a
   database and its indexes per test … longer than the 5 s default
   allows on a busy runner". PostgreSQL and MySQL do the same per-test
   database work. Lines 11-14 give them only `hookTimeout: 120_000` for
   the `afterAll` teardown, and no `testTimeout`. The default 5 s
   `testTimeout` was never revisited for them.
4. **Not reproducible on demand.** Locally, `hooks.test.ts` on MySQL
   passed 5 of 5. Whether it fails depends on runner load.

**Why MEDIUM and not LOW.**

- It has now made two candidates non-green (`624ba54`, `d9c45cb`). The
  release gate cannot be met reliably.
- The only way through without a fix is re-running until green. The
  Orchestrator correctly rejects that (D-151).
- A recurring "it's the timeout again" habit could hide a real hang or
  lock wait on MySQL or PostgreSQL. A deadlock or lock wait in erasure
  code would show up as exactly this error.

**Why not HIGH.**

- No package behaviour is wrong.
- Every timed-out test passed on its other runs and in local reruns.
- Nothing is skipped or loosened today.

### R41.2 Fixes I would accept

Either of these, or both:

- **(A) Configuration, mirroring the MongoDB precedent.** Give PostgreSQL
  and MySQL an explicit `testTimeout`, for example 30 s as for MongoDB,
  in `vitest.config.ts`, with a comment that gives the reason.
  - The change must be configuration only.
  - The timeout stays finite, so a real hang still fails.
  - `vitest.config.ts` is outside `tests/**`. Whether that needs Legal's
    §37.6 look is for Legal and the Orchestrator to decide. From my
    side, the file affects no package content: `pnpm pack --dry-run`
    lists only CHANGELOG, LICENSE, package.json, README and `dist/*`.
- **(B) Root cause in the test setup.** Reduce the per-test database
  cost on PostgreSQL and MySQL. For example, reuse an instance per file
  where tests do not depend on a fresh database.
  - No assertion may be weakened.
  - No test may be moved out of a database job.

### R41.3 Fixes I would not accept

- `retry` (Vitest or CI), or re-running a job until green.
- `skip`, `skipIf` or `todo` on the affected tests, or narrowing
  `CRM_TEST_ADAPTERS` for them.
- An unbounded or very large timeout, 0 or more than 120 s, which would
  hide a real hang.
- A per-test timeout on just the three tests seen so far. The cause is
  shared by every database test; the next incident would land on a
  fourth test.

### R41.4 Re-audit criteria

1. The diff against `d9c45cb` contains only the D24 change: `vitest.config.ts`
   for (A); test helpers or setup for (B). I confirm this by hash.
2. DX's measurement shows headroom on MySQL and PostgreSQL in CI:
   - the slowest per-test duration under one third of the new timeout
     for (A);
   - or under one third of 5 s after the fix for (B).
   - DX should state the source: CI job logs, not a single local run.
3. **Mutation check:** a test that never resolves still fails with
   `TestTimeoutError` on a database job. That is, the timeout is still
   enforced.
4. One complete CI run on the new candidate: 10 of 10 jobs green, first
   attempt, no re-run.
5. The R39 and R40 checks carry over if criterion 1 holds.
6. D24 then closes. Until then, no candidate is approvable, because
   none can be CI-green except by chance.

## R42. Re-audit of AUD-015-D24 on candidate `5f1773d` (CI run 47792583809)

### R42.1 Criterion 1: the diff is limited to the D24 change

- `d9c45cb` is an ancestor of `5f1773d46131b146788bbb72560c835a1bbc5aa2`.
- `git diff --stat d9c45cb 5f1773d -- . ':!.coordination'` lists exactly
  two files:
  - `vitest.config.ts` (+7/−3);
  - `docs/legal/privacy-requirements-v0.1.5.md` (+20, Legal §39.5).
- **The `vitest.config.ts` change** extends the existing MongoDB
  `testTimeout: 30_000` to `postgres` and `mysql`, with a reason comment.
  - `hookTimeout` is unchanged.
  - There is no `retry`, `bail` or skip in the file.
  - SQLite and memory-only runs keep the 5 s default.
- **The CI jobs it affects** set `CRM_TEST_ADAPTERS` to `postgres`,
  `mysql` and `mongodb` (`ci.yml:48, 97, 156`). Memory suites in those
  jobs also get 30 s, which is harmless.
- **The package is unaffected.** `src`, the changesets and the release
  text are untouched, and `vitest.config.ts` is not in the package. The
  R39 and R40 checks carry over.

### R42.2 Criterion 2: headroom, from CI logs

- **DX's measurement** (`.coordination/v0.1.5/impl/D24-test-timeout.md`):
  I re-derived its MySQL table from the job log of run 47777803000 myself.
  It has 868 timed tests, and the top values match exactly: 12,245,
  9,366, 8,178, 7,350, 7,349, 6,942, 5,290, 5,007 (timed out), 4,988 and
  4,956 ms.
- **The test that timed out.** DX's figure for it, about 8.3 s, is an
  estimate: the CI value was cut off at 5 s, and DX applied the worst
  observed CI/local ratio of 5.30. I accept it as an estimate, and the
  new run below bears it out.
- **Run 47792583809 on `5f1773d`.**
  - MySQL: the slowest test is 8,282 ms ("fails closed above 1000
    relationship rows", which sets its own 60 s timeout).
  - MySQL: the slowest test on the new 30 s limit is 2,970 ms ("names
    every CRM model"), about one tenth of 30 s.
  - "operations without hooks do not run them" took 1,277 ms.
  - PostgreSQL: the slowest test is 2,589 ms.
  - The only database test above 10 s is a MongoDB one (9,359 ms, under
    the 30 s it already had). Criterion 2 holds on real CI data.

### R42.3 Criterion 3: mutation check

I added a temporary test that never resolves, run per adapter, at
`5f1773d`. It was not committed and has been removed.

| `CRM_TEST_ADAPTERS` | Failed at                 | Error                                         |
| ------------------- | ------------------------- | --------------------------------------------- |
| `mysql`             | 30,018 ms (memory 30,031) | `TestTimeoutError: Test timed out in 30000ms` |
| `postgres`          | 30,010 ms (memory 30,027) | `TestTimeoutError`                            |
| unset (SQLite)      | 5,010 ms (memory 5,004)   | `TestTimeoutError: Test timed out in 5000ms`  |

The timeout is still enforced, and a real hang still fails.

### R42.4 Criterion 4: one complete CI run

Run 47792583809:

- head `5f1773d46131b146788bbb72560c835a1bbc5aa2`, event `pull_request`;
- **run attempt 1, conclusion `success`, 10 of 10 jobs passed**, no
  re-run.

I read every job log myself:

| Job                                                   | Tests                          |
| ----------------------------------------------------- | ------------------------------ |
| Node 22, Node 24, PostgreSQL 16, MySQL 8.4, MongoDB 7 | 2,979 passed / 23 skipped each |
| Better Auth 1.7.0, latest, beta                       | 2,979 / 23 each                |
| Better Auth 1.6.0, release-1.6                        | 2,932 / 67 each                |

- The MySQL job has 933 "on mysql" lines, so it ran the real adapter.
- `main` (`2533f41`) is an ancestor of `5f1773d`, so the tested merge
  tree equals the candidate's.

### R42.5 Result

- **AUD-015-D24: CLOSED.** All five R41.4 criteria are met.
- **Candidate `5f1773d`: APPROVED by the Auditor.**
  - All of my AUD-015 findings are closed; none remain open.
  - The release-commit checks (R39) and the D21, D22 and D23 closures
    (R40) carry over, since the diff since `d9c45cb` touches no package
    content.
  - The Legal register change is Legal's.
- **What this approval does not cover.**
  - It is not a merge, tag, publish or announcement authorization. D-100
    still allows a draft PR only.
  - It is not a legal or compliance statement.
  - The final release decision stays with the Orchestrator and the
    maintainer.
  - The approval is for this hash only. Any later change outside
    `.coordination/**` needs a fresh diff check by me.

## R43. Mission 002 closure check; RR-33 cross-scope analysis (new D25, D26)

Requested by the Orchestrator (Mission 002 closure, items (1) and (2)).
Item (2) on RR-31 waits for DX's analysis, and item (3) for Legal's
briefing.

### R43.1 Closure check: the findings and the feature tip

- **Every AUD-015 finding up to D24 is CLOSED.** I checked every ID in
  this report: A01–A09, D01–D24, G01, P01–P06, P08, Q01–Q05. The last
  closures are R39 (Q01, D02, P05, P06), R40 (D21–D23) and R42 (D24).
- **The approval terms cover the content of `5411da6`.** `git diff --stat
  5f1773d 5411da6` touches only `.coordination/**` (8 files) and
  `docs/legal/privacy-requirements-v0.1.5.md` (+16, Legal's register).
  There is no package, source, test, configuration or release-text change.
- **But see D25 below.** A new MEDIUM finding in the v0.1.5 release text
  suspends my approval of `5f1773d`.

### R43.2 Audit states misrepresented in the coordination documents

**`90-release-readiness.md`**

- G-2 and the Verdict state my approval correctly for its date. They must
  now record D25 (open, blocking) and D26.
- §4, first bullet, says "best-effort outbox mode can leave erased events
  early after a failure (A08)". A08 (R13) is different: in best-effort
  mode, a delete that fails after the erasure pass (for example a `409`
  from a veto or a conflict) has already erased the contact's stored
  events, while the contact stays.
- §4, RR-33 is listed as "fail on MySQL". That is wrong in part (D26).

**`95-mission-002-summary.md` §2**

- It lists "memory" among the adapters without transactions. That is
  wrong. The memory adapter runs transactions on Better Auth 1.6 and 1.7:
  my probe logs `atomic=true` for memory in CI run 47792583809 on 1.6.0
  and on 1.7.
- It says such adapters "are refused transactional mode at start-up and
  run best-effort". In fact `crm()` refuses to start with the
  transactional outbox on them (`src/plugin.ts:198-209`). The deployer
  must configure `"best-effort"`; the plugin does not switch by itself.

**`80-requirement-traceability.md`**

- The header still says "DRAFT, as of D-107".
- The R-03 evidence column says "(D02 open: spec defect)". D02 is CLOSED
  (R39).
- The table titled "Open findings that touch requirements" lists only
  closed findings. It now needs D25 (R-08) and D26.

**`40-risk-register.md`** is stale against the audit report:

- The header says "draft for audit round 2", 2026-12-06.
- RR-01 says "OPEN until IMP-08 + IMP-13 (P01 (5)(6))". P01 is CLOSED
  (R23.4).
- RR-04 says "no guard". T-CLAIMS exists, and D02 is CLOSED.
- RR-13 is "Open", but Q01 is CLOSED (R39).
- RR-29 is "Open", but A03 is CLOSED (R7).
- RR-30 is "Open; Legal decision", but A04 is CLOSED (R30).
- RR-20 says the outbox index is "in review". IMP-15 is approved (R28,
  R35).
- RR-12 is "Pending Legal decision AQ-02", although it was decided.
- RR-05, RR-08 and RR-09 are "Open" although D01, P04 and P03 are CLOSED.
  A residual risk may stay open after its finding closes, but then the row
  must say so, not imply the finding is open.
- The section headed "RR-21 — MySQL: Better Auth 1.6 → 1.7 migrate …" is
  RR-31; RR-21 is the legal citations. It also says "Auditor to verify",
  but I verified it in R28.2: reproduced, pre-existing since 0.1.4, and
  the manual `CREATE INDEX` works.

None of these change a verdict, but each needs correcting before the
documents are used for the release decision.

### R43.3 Can scope ids mix on MySQL? Yes, in two ways

Probes:

- `tests/audit/rr33-cross-scope-probes.test.ts`;
- `tests/audit/rr33-collation-write-probes.test.ts`.

They pin the observed behaviour per adapter and pass on SQLite, memory,
PostgreSQL 16, MySQL 8.4 and MongoDB 7.

#### AUD-015-D25 (MEDIUM, blocking): the scope-purge guide deletes and returns another scope's rows on MySQL

- **Requirement:** R-08 (IMP-11), the scope-purge procedure: purging one
  scope leaves every other scope untouched. Scope isolation in general.
- **Affected:** `docs/guides/scope-purge.md`. It is new in v0.1.5; v0.1.4
  has no such guide.
  - `scopeIds` and `scopeRows` read `where scopeId = X`.
  - `purgeScope` runs `deleteMany where scopeId = X`.
  - None of them re-checks the returned rows' `scopeId` strictly, as the
    plugin itself does (`src/core/access.ts:368, 428, 514, 594`;
    `dispatcher.ts` fan-out).
- **Cause:** MySQL's default collation `utf8mb4_0900_ai_ci` (the CI
  server default, `testing.md:119`) compares strings case- and
  accent-insensitively. `"Tenant-A"` = `"tenant-a"` and `"café"` =
  `"cafe"` in a `WHERE` clause. This is already documented for tags
  (ADR 0033, `database-portability.test.ts`), but nowhere for scope ids.
- **Evidence** (MySQL 8.4, default settings): scope A = `Tenant-A`, scope
  B = `tenant-a`, one contact each.
  - `scopeRows("tenant-a")` returns 2 contacts, 1 of them scope A's.
  - `purgeScope("tenant-a")` leaves A = 0 and B = 0: **scope A's contact
    is deleted.**
  - PostgreSQL, MongoDB, SQLite and memory: A = 1, B = 0, no foreign row.
- **Reproduction:** `CRM_TEST_ADAPTERS=mysql pnpm vitest run
  tests/audit/rr33-collation-write-probes.test.ts`. The log line is
  `AUDIT rr33w mysql purge`.
- **Impact:** a deployer whose scope ids can differ only in case or
  accents (tenant slugs, subdomains, customer names; not Better Auth's
  random organization ids) gets two harms:
  - an irreversible deletion of another tenant's CRM data;
  - that tenant's personal data in the "returning" export of a departing
    tenant.
    The likelihood is low and the impact high, and the guide is release
    text new in v0.1.5. Hence MEDIUM, and blocking.
- **Corrective action (documentation and test only, no `src`):**
  1. In the guide, keep only rows whose `scopeId === scopeId` (a strict
     JavaScript comparison) in `scopeIds` and `scopeRows`.
  2. Delete the scoped models by id (`in`, in chunks) instead of
     `deleteMany where scopeId`, or stop with an error when the database
     returns a row of another scope.
  3. Add one note, in the guide and where scope ids are introduced:
     "On MySQL's default collation, scope ids that differ only in letter
     case or accents compare as equal. Use scope ids that are distinct
     regardless of case and accents."
  4. Invert my probe's D25 expectations.
- **Re-audit criteria:**
  - the probe shows A = 1 and no foreign row on MySQL;
  - the existing `scope-purge-guide.test.ts` passes on every adapter;
  - the claims and egress guards pass;
  - a diff against `5f1773d` limited to the guide, the note and tests;
  - one complete CI run.

**Pre-existing collation effects on MySQL, observed and not leaking:**

- **List:** a scope B list fails closed with a 500
  (`findCrmScopedPage: adapter returned a row outside the scope`).
  Scope A's records are neither returned nor visible through a get. That
  is an availability problem for B, not a leak.
- **Tags:** creating tag "vip" in B after A is `409 DUPLICATE_TAG`. That
  is cross-scope interference and an existence signal. The unique index
  `(scopeId, slug)` compares case-insensitively.
- Both exist since v0.1.4 (code unchanged). They belong in the same note
  and in the future backlog, not in this release's fix.

#### AUD-015-D26 (LOW, release-text accuracy): without strict SQL mode, long scope ids merge silently

- **Requirement:** the release text must be accurate (R-03 spirit; the
  upgrade notes are release text).
- **Affected:**
  - `.changeset/upgrade-notes-0-1-5.md:22`: "Longer scope ids fail
    there with a database error";
  - `docs/guides/upgrading.md:150-158`: "MySQL rejects it (`Data too
    long …`)".
- **Evidence:** with `SET GLOBAL sql_mode=''` on MySQL 8.4, a contact
  created in scope `"S"×191 + "X"` is stored with a 191-character
  `scopeId` (truncated, no error). The scope `"S"×191` then **lists it
  and reads it** (`seenFromB: 1`, `get: visible`). The D16 webhook write
  is stored too, instead of failing.
  - With MySQL's default strict mode (`STRICT_TRANS_TABLES`), the write
    fails, as the text says.
  - I reproduced the non-strict case by hand and restored the global
    mode afterwards. It is not in the committed probe, because CI uses
    the default mode.
- **Impact:** a deployer running MySQL without strict mode (legacy or
  some managed configurations) is told the write fails, when in fact two
  scopes merge. Following the existing advice ("keep scope ids at 191
  characters or fewer") prevents it, so the severity is LOW. The behaviour
  is pre-existing since 0.1.4; the inaccurate sentence is new.
- **Corrective action:** say "fail with a database error under MySQL's
  default strict SQL mode; without it MySQL truncates them silently, and
  records of scopes sharing the first 191 characters mix", in both
  places. BL-16 (validating scope ids at 191 on MySQL) stays the code
  remedy for a later release.
- **Re-audit criteria:** the text in both places; the claims guard
  passes. Best fixed together with D25.

### R43.4 Result

- **My approval of `5f1773d` is SUSPENDED** until D25 is fixed and
  re-audited.
- D26 is non-blocking alone, but should ride in the same commit.
- Both fixes are documentation and tests only.
- The release decision stays with the Orchestrator and the maintainer.
  D-100 is unchanged.

## R44. Final closure table; review of Legal's external-counsel briefing

### R44.1 Final closure table (every AUD-015 ID ever raised)

Use this table instead of the historical status tables above it.

- **Round** is the section where the finding closed.
- **Commit** is the audit-branch commit that added that section.
- Severities are final.

| ID      | Sev. (final)        | Final state                                                                                                      | Closed in                                                           | Commit    |
| ------- | ------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------- |
| G01     | MEDIUM (↓ HIGH)     | CLOSED (verified)                                                                                                | R2.4                                                                | `2607786` |
| P01     | HIGH                | CLOSED; **my conditional audit veto on P01 (which covered P08) LIFTED**                                          | R23.4 ("AUD-015-P01 CLOSED. My conditional veto on P01 is lifted.") | `316e8c9` |
| P02     | LOW                 | CLOSED                                                                                                           | R16                                                                 | `5ebcef8` |
| P03     | MEDIUM              | CLOSED                                                                                                           | R32                                                                 | `7454783` |
| P04     | LOW                 | CLOSED                                                                                                           | R17                                                                 | `371fb9c` |
| P05     | LOW                 | CLOSED                                                                                                           | R39.2                                                               | `cadac15` |
| P06     | LOW                 | CLOSED                                                                                                           | R39.2                                                               | `cadac15` |
| P07     | —                   | **Never raised**: the series goes from P06 to P08                                                                | —                                                                   | —         |
| P08     | HIGH                | CLOSED                                                                                                           | R6 (table "AUD-015-P08 (HIGH) CLOSED")                              | `e0130a2` |
| D01     | MEDIUM              | CLOSED                                                                                                           | R18                                                                 | `d13f003` |
| D02     | LOW                 | CLOSED                                                                                                           | R39.2                                                               | `cadac15` |
| D03     | MEDIUM              | CLOSED                                                                                                           | R2.9 (confirmed in R6)                                              | `87043ed` |
| D04     | LOW                 | CLOSED                                                                                                           | §10, Addendum 3                                                     | `a1c9f03` |
| D05     | LOW                 | CLOSED                                                                                                           | R3 ("D05 is CLOSED")                                                | `d36b4cf` |
| D06     | LOW                 | CLOSED                                                                                                           | R3                                                                  | `d36b4cf` |
| D07     | LOW                 | **CLOSED** (one residual editorial nit, R18.2; not a finding)                                                    | R18                                                                 | `d13f003` |
| D08     | MEDIUM              | CLOSED                                                                                                           | R23.2                                                               | `316e8c9` |
| D09     | LOW                 | CLOSED                                                                                                           | R23.3                                                               | `316e8c9` |
| D10     | MEDIUM              | CLOSED                                                                                                           | R26.1                                                               | `a20f15a` |
| D11     | LOW                 | CLOSED                                                                                                           | R26.2                                                               | `a20f15a` |
| D12     | LOW                 | CLOSED                                                                                                           | R27.1                                                               | `5b53775` |
| D13     | LOW                 | CLOSED                                                                                                           | R27.2                                                               | `5b53775` |
| D14     | LOW                 | CLOSED                                                                                                           | R31                                                                 | `9c47332` |
| D15     | LOW                 | CLOSED                                                                                                           | R31                                                                 | `9c47332` |
| D16     | LOW                 | CLOSED (documentation; the code remedy is BL-16)                                                                 | R31                                                                 | `9c47332` |
| D17     | LOW                 | CLOSED                                                                                                           | R31                                                                 | `9c47332` |
| D18     | LOW                 | CLOSED                                                                                                           | R31                                                                 | `9c47332` |
| D19     | LOW                 | CLOSED                                                                                                           | R33                                                                 | `08fbff1` |
| D20     | LOW                 | CLOSED                                                                                                           | R35                                                                 | `7e1fce5` |
| D21     | MEDIUM (↑ LOW, R37) | CLOSED                                                                                                           | R40.4                                                               | `6e87c5e` |
| D22     | MEDIUM              | CLOSED                                                                                                           | R40.2                                                               | `6e87c5e` |
| D23     | LOW                 | CLOSED                                                                                                           | R40.3                                                               | `6e87c5e` |
| D24     | MEDIUM (↑ LOW, R41) | CLOSED                                                                                                           | R42.5                                                               | `bb18741` |
| **D25** | **MEDIUM**          | **OPEN, blocking**: scope-purge guide and MySQL collation                                                        | raised in R43.3                                                     | `0c45ac0` |
| **D26** | LOW                 | **OPEN**: strict-mode wording for scope ids over 191 characters                                                  | raised in R43.3                                                     | `0c45ac0` |
| Q01     | LOW                 | CLOSED                                                                                                           | R39.2                                                               | `cadac15` |
| Q02     | LOW                 | CLOSED                                                                                                           | §8, Addendum                                                        | `53efcd4` |
| Q03     | LOW                 | CLOSED                                                                                                           | R4                                                                  | `50ad0e2` |
| Q04     | LOW                 | CLOSED                                                                                                           | R35                                                                 | `7e1fce5` |
| Q05     | LOW                 | CLOSED                                                                                                           | R35                                                                 | `7e1fce5` |
| A01     | MEDIUM              | CLOSED                                                                                                           | R6                                                                  | `e0130a2` |
| A02     | LOW                 | CLOSED                                                                                                           | R6                                                                  | `e0130a2` |
| A03     | LOW                 | CLOSED                                                                                                           | R7                                                                  | `549e762` |
| A04     | LOW                 | CLOSED                                                                                                           | R30 (listed in R31)                                                 | `435cb70` |
| A05     | LOW                 | CLOSED                                                                                                           | R11                                                                 | `8f423b2` |
| A06     | LOW                 | CLOSED                                                                                                           | R12                                                                 | `0eb270a` |
| A07     | LOW                 | CLOSED on accuracy; the text approval stayed with Legal                                                          | R12                                                                 | `0eb270a` |
| A08     | LOW                 | **CLOSED** (R15, under the heading "**A08.**": "**CLOSED.** The changeset wording stays with Legal and IMP-13.") | R15                                                                 | `de77165` |
| A09     | MEDIUM              | **CLOSED** (R17: "AUD-015-A09 (MEDIUM): CLOSED. All three re-audit criteria from R14 are met")                   | R17                                                                 | `371fb9c` |

**Vetoes.**

- The only audit veto ever declared was the conditional one on P01
  (extended to P08 in round 1). It was lifted in R23.4. No audit veto has
  been active since.
- D25 is a blocking finding, not a veto: my approval of `5f1773d` is
  **suspended** (R43.4) until D25 is re-audited.

**Why some closures were hard to find by search.** A08 closes under a bold
heading without the `AUD-015-` prefix. D05 closes in a sentence ("D05 is
CLOSED"). D15 and D17 close in R31 without the prefix. P06 shares the
"P05, P06" line in R39. The P01 veto lift is in R23.4.

### R44.2 Feature tip `d94b956`

- `git diff --stat 5f1773d d94b956`, outside `.coordination/**`, touches
  only:
  - `docs/legal/external-review-briefing-v0.1.5.md` (new, 503 lines);
  - `docs/legal/privacy-requirements-v0.1.5.md` (+16).
- No package, source, test, configuration or release text changed. The
  tree adds nothing to audit beyond the briefing.
- The approval itself stays **suspended** for D25 (R43). This commit
  neither causes nor cures that.

### R44.3 Technical accuracy of the briefing (§3, §4, §7)

I checked these against the code and tests at `5f1773d`. I did not review
legal substance.

**Verified correct:**

- the erasure marker format (`src/core/erasure.ts:100`);
- `409 WEBHOOK_EVENT_ERASED` (`webhooks/service.ts:480`);
- `crmEraseContact`, `crmExportContactData` and `crmPruneWebhookEvents`
  are server-only (`SERVER_ONLY_METADATA`);
- the export default `maxRecords` is 10,000 and recipients are given as
  origin only;
- prune loops on `hasMore`;
- `*.deleted` events carry ids only;
- `transport.ts` is the only egress (T-EGRESS);
- the MySQL measurement of 145 s (145,066 ms, `upgrading.md` table);
- the RR-34 description in §4.6 and the §7 row: hook yes, handler no,
  only when recording `contact.deleted` fails on an adapter without
  transactions, and a repeat runs neither. This matches
  `besteffort-nontx-probes` test 2 and DX's R-38-M1 tests.
- the §3.1 and §3.2 mapping matches `80-requirement-traceability.md`,
  except B5 below.

**Corrections needed (B1–B6):**

- **B1, §4.4 `crmDeleteContact`: overstated.** "Replaces every stored
  event carrying the contact's data" is wrong. Erasure is structural and
  covers only the in-scope set:
  - `contact.created`, `contact.updated`, `contact.linked`,
    `contact.unlinked`;
  - `note.created` and `note.updated` of notes about the contact;
  - `activity.created`, `activity.updated` and `activity.tracked` of
    records about it.

  These are listed in `erasure.md` §3 and `CRM_EVENT_ERASURE_SCOPE`.
  Events about companies and deals and `segment.*` events are kept, even
  when their text or filter names the person. Suggested wording: "Replaces
  every stored event _about the contact_ (contact events, and note or
  activity events of records linked to it) …; other stored events are
  kept (erasure guide §2–§3)". The row also omits that deal links are
  deleted while the deals stay.
- **B2, §4.1 "Data is separated per scope": add the MySQL caveat.**
  Per R43, D25 and D26:
  - on MySQL's default collation, scope ids that differ only in case or
    accents compare as equal;
  - without MySQL's strict SQL mode, scope ids over 191 characters are
    truncated and can merge with another scope.

  Counsel should not be told that separation is unconditional.
- **B3, §4.5, the warning: timing.** The library logs the warning when a
  webhook is created or updated with contact events but without
  `contact.deleted`, or is re-enabled (`webhooks/service.ts:115-131`). It
  is not logged per delivery. "Warns in its log when a webhook receives
  contact data" reads as a runtime warning.
- **B4, §4.6, best-effort: incomplete.**
  - `"best-effort"` is also selectable on adapters that do have
    transactions; it is required only where they are missing.
  - A failure after the contact row is gone can also happen there, in the
    final pass after commit. Hooks and handlers run in that case as well
    (`erasure.md` §7, "H-1").
  - The record-failure exception applies only to adapters without
    transactions, and the paragraph says so correctly.
- **B5, §3.1, R-11 location.** "privacy guide §5, §6" should be "§2
  (special categories) and §5". In `privacy.md`, §6 is Retention.
- **B6, §7, risks: missing rows relevant to counsel's questions.**
  - RR-33 together with D25 and D26: scope mixing on MySQL. It bears on
    separation between the deployer's customer organizations.
  - RR-26: no threat model and no external security review. It bears on
    any security-measures question.
  - RR-09 / RISK-05: unbounded retention unless pruning is scheduled. It
    appears in §4.3 but not in the risk table.

None of B1–B6 is a defect in the product. B1 and B2 could mislead counsel
about scope and are the two that matter. All are text edits in
`docs/legal`, which is Legal's file. The claims and egress guards must
still pass afterwards.

## R45. Re-check of the corrected briefing (Legal `ea755eb`)

I re-read the changed parts of
`docs/legal/external-review-briefing-v0.1.5.md` against the code at
`5f1773d` and my R43 and R44 notes. This is a technical-accuracy check
only.

**B1–B6: all addressed.**

| Item | Where it was fixed                                | What I checked                                                                                                                                                                                                                                              |
| ---- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1   | §4.4 table, and a new "In-scope events" paragraph | Delete covers notes, tag assignments, timeline, attribute values and deal links, and the deals stay. Erasure is a structural match; company, deal, `segment.*` and ids-only events are kept. This matches `erasure.md` §2–§3 and `CRM_EVENT_ERASURE_SCOPE`. |
| B2   | §4.1 caveat, and new §4.8                         | The caveat matches R43.3. §4.8 states correctly that the plugin's own API paths do not mix scopes, and that the guide is new in 0.1.5.                                                                                                                      |
| B3   | §4.5                                              | The warning fires on create, on an events update and on re-enable, and not per delivery. `warnIfErasureNotSubscribed` exists at `webhooks/service.ts:114`.                                                                                                  |
| B4   | §4.6                                              | `"best-effort"` works on any adapter. The final pass runs after commit, and a failure after the delete is possible on any adapter. Matches `erasure.md` §7.                                                                                                 |
| B5   | §3.1, R-11                                        | Now privacy guide §2 and §5.                                                                                                                                                                                                                                |
| B6   | §7                                                | Adds RR-09, RR-26, RR-33, and D25/D26.                                                                                                                                                                                                                      |

**Nits, not blocking:**

1. The "In-scope events" paragraph says "`note.*`, `activity.*`". The
   in-scope set is `note.created` and `note.updated`, plus
   `activity.created`, `activity.updated` and `activity.tracked`.
   `note.deleted` and `activity.deleted` are kept, as ids-only events. The
   same paragraph's "`*.deleted` … kept" resolves the contradiction, but
   naming the five events would be exact.
2. In §7, the new rows RR-09, RR-26, RR-33 and D25/D26 have no "What
   counsel could add" cell. That is formatting only.
3. Once IMP-21 lands, §4.8 and the D25/D26 row ("release on hold; fix or
   removal pending") need updating to the fixed state.

No technical inaccuracy remains in §3, §4 or §7.

## R46. IMP-21 post-push audit on `75adf81` (D25, D26, D-173)

**Scope.** Candidate `75adf81` (feature; merge `fe730ee` of DX's
`2983904`). Diff `5f1773d..75adf81` outside `.coordination`, checked by
hash: 11 files, none under `src/`, no `package.json` or lockfile. The
files are the changeset, ADR 0038, `retention.md`, `scope-purge.md`,
`upgrading.md`, two Legal files, my two rr33 probes (unchanged since
`0c45ac0`), the guide test and the guide type test. This is within the
agreed diff limit.

### R46.1 Evidence (auditor's own runs)

| Check                                                                                         | Result                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guide on all 5 adapters (`scope-purge-guide`, rr33 ×2, imp11)                                 | MySQL: `scopeRows(B)` and `purgeScope(B)` throw "Scope purge stopped: the database returned a row of another scope (crmContact). This run deleted nothing…"; A=1, B=1. SQLite, PG, Mongo, memory: ok, A=1, B=0                                                                                                                                                                                                                                       |
| Probes updated (my commit `56977b8`)                                                          | rr33 purge pin inverted (A's row never deleted; MySQL throws before any delete). imp11 late link re-anchored on the first delete of a scoped model, checked with `checkScopeGone(scopeId, before)`: `left` is empty on all 5 adapters, as step 4 states. The late link row remains on MySQL, Mongo and memory; on SQLite and PG the FK cascade removes it (pinned per adapter)                                                                       |
| Mutation 3 (offset paging restored in `checkScopeGone`)                                       | Killed on SQLite, PG, MySQL, Mongo (`expected undefined to deeply equal [<id>]`); memory passes either way, as the guide says. Guide restored, `git diff` clean                                                                                                                                                                                                                                                                                      |
| Per-scope prune across `tenant-a`/`Tenant-A` (new `tests/audit/r46-prune-case-scope.test.ts`) | MySQL: 2 deliveries and 2 events pruned, none left. Others: 1 and 1, `Tenant-A` left. Matches `retention.md`, `upgrading.md`, the changeset and guide §6 (Legal R-40-M6, M7)                                                                                                                                                                                                                                                                         |
| §6 statements, MySQL 8.4.13, DB migrated by BA 1.7.28                                         | Generator returned 13 statements, keeping `varchar(191)`/`varchar(255)` and `NOT NULL`. All succeeded; row counts unchanged; all 13 columns are `utf8mb4_0900_bin`; unique indexes `(scopeId,slug)` and `(scopeId,entityType,key)` present. Afterwards `where scopeId='tenant-a'` returns 1 row, and slug `t0` can be created in `Tenant-A`. BA 1.7 and BA 1.6 migrations each planned nothing. The duplicate query still lists the 3 ids, as stated |
| Same, DB migrated by BA 1.6.0                                                                 | 13 statements (all `varchar(255)`; BA 1.6 creates no compound unique index) succeeded with counts unchanged; BA 1.6 planned nothing. BA 1.7 planning on this DB fails with `Cannot create database index "crmOutbox_status_availableAt_idx"`. The control DB without the ALTERs fails identically, so this is the known RR-21 error, documented at `upgrading.md:127`, and not caused by the ALTERs                                                  |
| D-173 dispute: old test at `32b2046` with mutation 3 (worktree)                               | The mutant is killed on all 5 adapters, PG and Mongo included. Without the mutant: 5/5 pass                                                                                                                                                                                                                                                                                                                                                          |
| Full suite at `56977b8` (= `75adf81` + my probes)                                             | default, PG, MySQL, Mongo: each 3014 passed, 23 skipped, 0 failed. Lint 0 (one pre-existing size warning), typecheck 0                                                                                                                                                                                                                                                                                                                               |
| BA 1.6.0 tree, same tests (SQLite, memory, Mongo)                                             | Pass, with the same pins (the SQLite cascade holds on 1.6). PG and MySQL could not run on 1.6 locally: the 1.6 test instance's credentials were refused. CI's 1.6 jobs run SQLite and memory only                                                                                                                                                                                                                                                    |
| CI run 47828836528 on `75adf81`                                                               | 10/10 jobs red, and the only failures are my probes awaiting this update: imp11 "a link written during the purge…" in every job, and the rr33 purge pin on MySQL. Nothing else failed                                                                                                                                                                                                                                                                |

### R46.2 Rulings

- **D25 (MEDIUM): CLOSED on the evidence above**, subject to one green
  CI run on the feature head that contains `56977b8`. The guide no longer
  reads or deletes another scope's rows on any adapter. On MySQL it stops
  before the first delete. Prune, uniqueness, limits and stats under
  MySQL's collation are disclosed in the changeset, upgrading, retention
  and guide §6, and reproduced (prune).
- **D26 (LOW): CLOSED.** The strict and non-strict clause is present in
  the changeset (`:22`, and the migration paragraph), in `upgrading.md`
  (reproduced on MySQL 8.4 with `sql_mode=''`, R43) and in ADR 0038 l. 28.
  The scoping "on databases Better Auth 1.7 created" is confirmed: a BA 1.6
  database has `varchar(255)` throughout.
- **D-173: premise WITHDRAWN (auditor error).** My claim that the old
  keyset test was vacuous on PG and Mongo was wrong: at `32b2046` it
  killed the offset mutant there too, as DX's `imp21/mutation.txt` says.
  The precondition assertions added in Amendment E remain an improvement,
  but were not needed to make the test effective.
- **New D27 (LOW, docs, non-blocking).** Guide §6's duplicate query shows
  only one spelling in `ids` under the default collation, because
  `GROUP_CONCAT(DISTINCT scopeId)` dedupes with the column's `ai_ci`
  collation. Reproduction: rows `tenant-a`, `Tenant-A`, `tenant-á` give
  `exact_ids=3, ids=tenant-a`. The count is right, so the check still
  flags the problem, but the operator does not see which ids are
  involved. Fix: `GROUP_CONCAT(DISTINCT scopeId COLLATE utf8mb4_0900_bin)`,
  which gives `Tenant-A,tenant-a,tenant-á` (verified). Re-audit: the query
  in the guide lists all spellings before the ALTER.
- **Nit N46-1 (wording, non-blocking).** In §6, "Better Auth's migration
  (1.6 and 1.7) planned nothing afterwards" is true for each version on
  the database it created. On a database that BA 1.6 created, BA 1.7's
  migration still stops at the known RR-21 index, with or without the
  ALTERs. Suggest "…on the databases each created" plus a link to the
  BA 1.6 section of the upgrading guide.

### R46.3 Status

- D25 and D26 are closed (D25 subject to CI). D27 is LOW and N46-1 is a
  nit; neither blocks. No veto is active.
- The suspension of R43.4 is **lifted for the candidate `75adf81` +
  `56977b8`**, conditional on one complete green CI run of the feature
  head that merges `56977b8`. If that run shows any failure other than
  infrastructure, the suspension resumes.
- D-100 is unchanged: draft PR only.

## R47. CI condition of R46 met on `324fd99`: D25 closed, suspension lifted

CI run 47833355771 ran on feature `324fd99`, which contains my `85628f5`
(and `56977b8`). Outside `.coordination`, `85628f5..324fd99` changes
nothing. The run completed **success, 10/10 jobs**. I read the job logs
myself:

- Node 22, Node 24, PostgreSQL 16, MySQL 8.4, MongoDB 7, and Better Auth
  1.7.0, latest and beta: 3014 passed, 23 skipped, 0 failed.
- Better Auth 1.6.0 and release-1.6: 2967 passed, 67 skipped, 0 failed.
  These are the 1.6 transaction skips seen in earlier runs.
- In every job, `imp11-scope-purge-probes` (10), `rr33-collation-write-probes`
  (4) and `r46-prune-case-scope` (2) ran and passed. None of them was
  skipped.

Rulings:

- **D25: CLOSED** (R46.2 condition met).
- **The R43.4 suspension is LIFTED.** Candidate `324fd99` is APPROVED from
  the audit side.
- Open, non-blocking: **D27** (LOW) and **N46-1** (nit). Both are to be
  fixed before any v0.1.5 tag or publication, with one more CI run and an
  auditor re-check against D27's re-audit criterion.
- No veto is active.
- Approval does not authorize a release. D-100 is unchanged: draft PR
  only, with no merge to main, tag, npm publish or announcement without
  the maintainer.

## R48. Independent view of DX's RR-31 and RR-33 analysis (`e5b7e43`, `a4348b0`)

I read `.coordination/v0.1.5/impl/RR31-RR33-mysql.md` in full and checked
its central claims myself. Harness: `scratchpad/r46/alter.test.ts`, run in
a BA 1.6.0 tree and in the 1.7.28 head tree against MySQL 8.4.13. The
1.6-migrated database is `r46rr31`, seeded with `tenant-a`, `Tenant-A` and
`tenant-á` rows, including the same tag slug in `tenant-a` and `Tenant-A`.

### R48.1 RR-31 (MySQL, Better Auth 1.6 → 1.7)

| DX claim                                                                                                                                  | My result                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1: BA 1.7 plan fails on a 1.6-created database at `crmOutbox_status_availableAt_idx` and applies nothing                                 | **Reproduced** (also in R28 and R46.1, with and without 0.1.5's index)                                                                                                                                       |
| C2: not a 0.1.5 regression                                                                                                                | **Agreed**. The failing index has been declared since 0.1.4 (R28)                                                                                                                                            |
| C4: bounding `crmOutbox.status`, `crmWebhookDelivery.status` and `.eventId` to `varchar(191)` unblocks the plan                           | **Reproduced**. Both statements succeed and the plan proceeds                                                                                                                                                |
| C4: a duplicate makes the 1.7 migration stop part-way, and a re-run resumes                                                               | **Reproduced**: `Duplicate entry … crmTag_scopeId_slug_uidx` after 1 unique index had been created; the next run applied the remaining 16 statements; afterwards BA 1.7.28 and BA 1.6.0 each planned nothing |
| C5: upgrading.md § "MySQL databases first migrated with Better Auth 1.6" still says "No workaround for the older indexes has been tested" | **Confirmed outdated** at `324fd99`                                                                                                                                                                          |

**New D28 (LOW, docs; it bears on DX's proposed text, not on the shipped
docs).** On MySQL with the default collation, DX's duplicate pre-check
(`GROUP BY scopeId, slug`) reports two _tenants_ that share a slug as
a single "duplicate". The output was `tenant-a | t0 | 2`, hiding the
`Tenant-A` row (the same display problem as D27). The proposed step
"remove the duplicates and run it again" would then lead an operator to
delete another tenant's tag. Verified remedy: run guide §6's collation
statements first. On `r46rr31` the "duplicate" disappeared, nothing was
deleted, and the 1.7 migration then completed (16 statements, empty plan
after, empty BA 1.6 plan). Such rows are unlikely through the API,
because the plugin's own lookup refuses them on MySQL, but they can come
from imports, direct writes or races. Re-audit criterion: the RR-31 text
that is applied (i) lists every spelling in the duplicate check (the
`COLLATE utf8mb4_0900_bin` fix, as in D27) and (ii) says that a duplicate
whose rows differ only in the case or accents of `scopeId` is resolved by
§6's collation statements, never by deleting.

**Recommendation for RR-31.**

- v0.1.5: docs only. Apply DX's C5 replacement text, corrected per D28,
  in the same docs candidate as D27 and N46-1. That needs one CI run.
- v0.1.6: DX's optional MySQL 1.6 → 1.7 CI job, so the steps stay
  verified. No DDL in the library: agreed.

### R48.2 RR-33 (scope ids on MySQL)

**Reproduced by me:**

- R43: list throws and get returns 404 for case and accent variants;
  trailing space stays distinct; a 192-character id fails in strict mode
  and is cut off with `sql_mode=''`; tag 409 across case variants.
- R46: the purge recipe now stops on MySQL; prune spans case variants;
  the §6 ALTERs work on BA 1.6- and 1.7-created databases.

**Not reproduced by me (DX's evidence only):**

- segment, webhook and attribute limit counts and stats spanning variants;
- linked-user uniqueness across variants.
  These are consistent with the code sites DX lists in D7. I spot-read
  `maintenance.ts:252` and `:401` and the `count` sites.

**Corrections to DX's text (nits):**

- D7 and D8 call the tag conflict code `CRM_TAG_SLUG_EXISTS`; the API
  returns `DUPLICATE_TAG` (my probe, and DX's own D3(c)).
- D7 says the prune is "not reproduced": it is now reproduced (R46,
  `tests/audit/r46-prune-case-scope.test.ts`).
- D9(c) notes that the collation must be re-applied to `scopeId` columns
  that later versions add. That caveat belongs in guide §6. It is not
  there yet; I add it to the docs batch as **N48-1**.

**Options (D5, D9): my view.**

- (d) recipe-side exact filtering: done for v0.1.5 (IMP-21). **Agree.**
- (c) binary collation documented for MySQL deployers: done. **Agree.**
  It is the only option that also fixes the unique indexes.
- (e) a library-side re-check for counts, prune, stats and uniqueness
  lookups: **v0.1.6, and I recommend it as a priority item.**
  - Prune is the only destructive path left.
  - The fix is to select ids, filter `row.scopeId === scopeId`, then
    delete by id. It is the same pattern IMP-21 proved in the guide.
  - Tests: MySQL case-variant scopes for limits, prune, stats and
    uniqueness.
- Length (i-b), refusing over 191 characters on MySQL only: **agree for
  v0.1.6.** It needs adapter detection, a changelog entry and the tests
  DX names.
- Start-up diagnostic (warn if the `scopeId` collation is not binary or
  strict mode is off, logging no personal data): **agree for v0.1.6.** It
  is cheap and turns a silent precondition into a visible one.
- (a) validation as opt-in only; (b) normalisation never, since it
  merges tenants. **Agree.**

**For v0.1.5 nothing more is needed in code.** The shipped docs (changeset,
upgrading, retention, guide §6) disclose every not-re-checked path. The
destructive recipe is fixed. No `src/` change is warranted this late, and
none would change what the database's collation does.

### R48.3 Docs batch before any tag (non-blocking for the current approval)

One docs-only candidate, then one CI run and my re-check:

- **D27:** the guide §6 duplicate query lists all spellings.
- **N46-1:** the ALTER-and-migration wording ("on the databases each
  created").
- **N48-1:** the §6 note to re-run the generator after later migrations
  add `scopeId` columns.
- **D28 / RR-31:** replace the upgrading.md § BA 1.6 text with DX's
  verified workaround, corrected per D28.

All four are documentation. None changes the approval of `324fd99` (R47).
They should land before any v0.1.5 tag or publication, which remains the
maintainer's decision (D-100).

## R49. Docs batch re-check on `bf9d954`: D27, D28, N46-1, N48-1 closed

**Scope.** Feature `bf9d954`, which merges DX's `b8e389a` in `1e387c0`
(tree `01b7b8c5`). Checked by hash:

- `e2df058..6b76005` touches only `docs/guides/upgrading.md` (+3/−2),
  Legal's processor sentence; `6b76005^{tree}` = `64edd479`.
- `2983904..b8e389a`, outside `.coordination`, touches
  `docs/guides/scope-purge.md`, `docs/guides/upgrading.md`, two
  `docs/legal` files, and my three `tests/audit` files, which are
  byte-identical to my `16e1a08`.
- `b8e389a..bf9d954` outside `.coordination` adds only
  `docs/legal/privacy-requirements-v0.1.5.md` (+30, Legal).
- No `src/`, no `package.json` or lockfile, no `.changeset`.

### R49.1 Text checks (guide §6)

- **D27:** the duplicate query uses
  `GROUP_CONCAT(DISTINCT scopeId COLLATE utf8mb4_0900_bin)`.
- **N46-1:** "planned nothing afterwards on the databases each created".
- **N48-1:** a new bullet tells the operator to re-run the generator after
  each upgrade for `scopeId` columns that later versions add.

### R49.2 Literal run of upgrading.md § "MySQL databases first migrated with Better Auth 1.6"

**Method.** Every `sql` block of that section and of scope-purge §6 was
extracted verbatim from `b8e389a`. They were run with a utf8mb4 client on
MySQL 8.4.13, against a database migrated by BA 1.6.0. It held:

- scopes `tenant-a`, `Tenant-A` and `tenant-á`;
- tags `vip` and `t0` in both `tenant-a` and `Tenant-A`;
- `cafe` and `café` in `tenant-a`.

Log: `scratchpad/r46/r49-literal.log`.

| Step                                  | Result                                                                                                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Step 2 before step 1 (negative)       | It reports the false duplicates the doc warns about (`Tenant-A,tenant-a` with `vip` and with `t0`), plus `tenant-a` with `cafe,café`                                                                                                 |
| 1                                     | The §6 check lists all 3 spellings. The generator produced 13 statements, all of which succeeded                                                                                                                                     |
| 2                                     | Only `crmTag(scopeId,slug) tenant-a cafe,café 2`. The cross-tenant false duplicates are gone, and nothing was deleted                                                                                                                |
| Merge, using the doc's selection form | `DELETE … WHERE id='cafe2' AND scopeId COLLATE utf8mb4_0900_bin='tenant-a'` removed 1 row. Step 2 then returned no rows                                                                                                              |
| 3                                     | 0 and 0                                                                                                                                                                                                                              |
| 4 (verbatim)                          | Succeeded; the `SET` is idempotent when strict mode is already set. Starting from `sql_mode=''`, it yields `STRICT_TRANS_TABLES`, and a 200-character value then fails with `ERROR 1406`, keeping all 200 characters (no truncation) |
| 5                                     | BA 1.7.28 applied 30 statements, and all 8 unique indexes exist. Afterwards the BA 1.7.28 plan and the BA 1.6.0 plan are both empty                                                                                                  |
| Rows                                  | Every tag row of every scope remains except the merged `café`. Contact and attribute counts are unchanged                                                                                                                            |

### R49.3 CI

Run 47864991264 (`pull_request`, head `bf9d954`) passed: success, 10/10
jobs (Node 22, Node 24, PG 16, MySQL 8.4, Mongo 7, and BA 1.6.0,
release-1.6, 1.7.0, latest and beta). Verified through the API.

### R49.4 Rulings

- **D27: CLOSED.**
- **D28: CLOSED.** The applied text resolves case and accent variants with
  the collation statements and never by deleting. Its duplicate check
  groups by each column's own collation and shows every spelling.
- **N46-1: CLOSED.**
- **N48-1: CLOSED.**
- **Register:** no audit finding for v0.1.5 is open, and no veto is
  active. The audit-side approval (R47) carries over to `bf9d954`: the
  changes since `324fd99` are docs, Legal and coordination files only,
  reviewed here.
- **Carried to v0.1.6 (R48.2):**
  - a library re-check for prune, counts, stats and uniqueness lookups
    (prune first);
  - the MySQL-only 191-character limit;
  - the start-up collation and strict-mode warning;
  - the MySQL 1.6 → 1.7 CI job.
- Approval is not release authorization (WORKFLOW §2, D-190). Merging to
  `main`, tagging, publishing and announcing remain the maintainer's
  decisions (D-100).

## R50. R49 holds on the integrated head `2283af9`; erratum to R49

### R50.1 Integrated head

Feature `2283af9b996e3e26b63cb48b0ffdcd9da005e5d5` (tree `4f9cb983`) was
pushed as a fast-forward from `bf9d954`, with 8 commits: `b413a17`,
`1fb7ec1`, `87b5636`, `1a6c6c7`, `5ecac6d`, `2ed5822`, `7329095`,
`2283af9`. I checked it by hash from the remote:

- `1a6c6c7` and `5ecac6d` (R49) keep their original hashes.
- `2ed5822` merges Legal's `87b5636`; its tree `14af481b` equals
  `git merge-tree --write-tree 5ecac6d 87b5636`.
- `5ecac6d..2283af9` outside `.coordination` changes only
  `docs/legal/privacy-requirements-v0.1.5.md` (+74, Legal §41.4–41.6),
  which I read in full. It makes no technical claim that conflicts with the
  guides.
- `2ed5822..2283af9` touches three files:
  - `01-status.md` (+3);
  - the consolidation evidence (+55);
  - `80-requirement-traceability.md`. Ignoring whitespace, the only
    change there is the R-08 status cell ("Reopened by AUD-015-D25
    (blocking)" becomes "APPROVED; AUD-015-D25/D26 closed by IMP-21");
    the rest is biome realignment.

CI run 47877577254 (`pull_request`, head `2283af9`) passed: success,
10/10 jobs. Verified through the API.

**Ruling.** R49 and its closures (D27, D28, N46-1 and N48-1) remain valid
for `2283af9`. No new finding, and no veto. R47's approval carries over to
`2283af9`.

### R50.2 Erratum to R49 (scope statement)

R49.4 says that the changes since `324fd99` are docs, Legal and
coordination files only. That is incomplete: `324fd99..bf9d954` also adds
`CONTRIBUTING.md` (+45, "Test before commit and push", from `70f31bd` and
`1b55d24`). I have now read it.

- It is contributor process text, consistent with
  `.coordination/WORKFLOW-test-before-commit.md`.
- It is not in the published package (`package.json` `files`: `dist`,
  `README.md`, `LICENSE`, `CHANGELOG.md`).
- No R49 ruling changes. Legal's §41.6 had already listed it.

### R50.3 Citation precision

D26 closed in R46. D25's closure in R46 was conditional on CI and became
final in R47 (CI 47833355771). Records that cite D25's closure should cite
"R46/R47". This applies to the R-08 cell in
`80-requirement-traceability.md`, which cites "R46" only. The cell is
correct in substance; this note is not a finding.

Release decisions (merge to `main`, tag, publish, announcement) remain
the maintainer's (D-100).

## Sources (external, for the citation spot-check)

- EUR-Lex, appeal notice C-703/25 P: https://eur-lex.europa.eu/eli/C/2025/6610/oj/eng
- WilmerHale, "European Court of Justice to Review Challenge to EU-U.S. Data
  Privacy Framework" (2025-12-01): https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20251201-european-court-of-justice-to-review-challenge-to-eu-us-data-privacy-framework
- Dalloz, CJEU order of 4 June 2026, C-703/25 P: https://www.dalloz-actualite.fr/document/cjue-ord-4-juin-2026-aff-c-70325-p
