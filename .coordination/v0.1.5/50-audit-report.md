# v0.1.5 — Independent Audit Report, Round 1 (Mission 001, WP-05)

- **Auditor:** Independent Security, Privacy & Quality Auditor
- **Date:** 2026-12-06
- **Audited revision:** `feature/v0.1.5-privacy-compliance` at `674718a`.
  It differs from `v0.1.4` (`2533f41`) only in documentation and audit
  tests. **No source change.**
- **Round 0:** `.coordination/v0.1.5-independent-audit.md`. Its finding IDs
  are kept.
- **Not yet available:** `22-technical-gap-matrix.md`,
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

## Sources (external, for the citation spot-check)

- EUR-Lex, appeal notice C-703/25 P: https://eur-lex.europa.eu/eli/C/2025/6610/oj/eng
- WilmerHale, "European Court of Justice to Review Challenge to EU-U.S. Data
  Privacy Framework" (2025-12-01): https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20251201-european-court-of-justice-to-review-challenge-to-eu-us-data-privacy-framework
- Dalloz, CJEU order of 4 June 2026, C-703/25 P: https://www.dalloz-actualite.fr/document/cjue-ord-4-juin-2026-aff-c-70325-p
