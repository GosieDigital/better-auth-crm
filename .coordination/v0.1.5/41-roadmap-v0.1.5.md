# v0.1.5 — Prioritized implementation roadmap (deliverable 10)

Owner: Orchestrator · Date: 2026-12-06 · Status: **proposal — requires
maintainer approval before implementation (D-04)**

Inputs: legal register (`docs/legal/privacy-requirements-v0.1.5.md`, R-01…R-17,
§9.1, §9.2), technical gap matrix (`22-technical-gap-matrix.md`, TGAP-01…33,
packages W1…W10), privacy architecture (`30-…`), security assessment (`31-…`),
risk register (`40-…`), audit report (`50-…`). Out-of-scope items:
`42-future-backlog.md`.

## 1. Release gates for v0.1.5

v0.1.5 can be called ready only when (system prompt §11, audit §7):

1. VETO-LEG-001 lifted by Legal (conditions §10 items 7–8: R-01 code on every
   CI adapter kind and both outbox modes; R-02; R-03; changeset wording).
2. AUD-015-P01 and AUD-015-P08 closed by the Auditor (tests inverted: round-0
   "AUD-015-P01", round-1 "AUD-015-P01 (extended)" and "AUD-015-P08").
3. All Must requirements implemented and tested: R-01, R-02, R-03, R-13, R-14.
4. CI green on all jobs (Node 22/24, PostgreSQL 16, MySQL, MongoDB, package
   checks).
5. Release documentation (changeset, docs) contains no compliance claim
   (T-CLAIMS) and describes erasure behaviour accurately.
6. VETO-LEG-002 stays untriggered (T-EGRESS passes).

### 1.1 Legal WP-06 additions (`docs/legal/privacy-requirements-v0.1.5.md` §16)

VETO-LEG-001 is lifted by W1 + W2 (erasure part) + W3 **only if additionally**:

- **M-3** two more W1 tests: a row written concurrently with the erasure is
  never sent (residual row); erasure during a dispatcher fan-out lease.
- **M-4** R-02 erasure docs contain the contents list of §16; R-02 recommends
  the transactional outbox mode.
- **M-5** the v0.1.5 changeset is a named deliverable, reviewed by Legal.

Design decisions accepted by Legal: AQ-01 redact (marker keeps
`subject {type, id}`, Art. 19); AQ-02 check-to-send window (no awaited I/O
after the check, outcome discarded and never retried, documented, tested);
AQ-03 `lifecycle.stageChanged` out of scope; AQ-04 server-only
`crmEraseContact` meets R-06 (`"keep"` documented as a retention exception);
AQ-06 export includes whole records, other people's references kept
separate. Final R-01 wording: §16.2. W5 is **not** required for the lift.

Further findings for Phase B / matrix: **M-1** W6 export must list recipients
(webhook, status, `deliveredAt`; Art. 15(1)(c)); **M-6** configurable
`maxRecords` for export; **M-7** `22` lacks rows for LEG-010 and LEG-016
(DX to add).

### 1.2 Audit round 2 additions (`50-audit-report.md` §R2)

- **AUD-015-A01** (MEDIUM, design; RR-27): W1 must add a subject-existence
  check at **attempt time** (and/or write the contact row before the
  in-transaction re-scan) plus a test that fans out inside the commit window.
  Without it W1 does not meet Legal's final R-01 point 5 and the Auditor treats
  it as release-blocking under P01.
- **AUD-015-A02** (LOW; RR-28): Legal classifies `segment.*`, `attribute.*`,
  `tag.created/updated` for R-01 scope before W1 starts.

## 2. Phases and packages

Ordering follows dependencies and priority. Effort from `22` §3.

### Phase A — P0, release-blocking (Musts)

| Pkg    | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Closes                                                                                                  | Reqs                         | Effort | Depends on                      | Reviewers                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------- | ------ | ------------------------------- | -------------------------------------- |
| **W3** | T-CLAIMS test (legal §9.1 incl. allowlist markers) and T-EGRESS test                                                                                                                                                                                                                                                                                                                                                                                                                                      | TGAP-08, TGAP-16; RR-04                                                                                 | R-03, R-10 (VETO-LEG-002)    | S      | —                               | Auditor (D02)                          |
| **W1** | Shared routine `eraseContactEvents` in `crmDeleteContact`: redact in-scope payloads (legal §9.2), cancel pending/retrying deliveries, take over leases; dispatcher fan-out guard + pre-send lease check; retry of an erased delivery → `409`; best-effort second pass, success only when complete, idempotent; `contact.deleted` in every erasure path (R-14). Tests invert all three audit tests on the shared adapter matrix and both outbox modes; latency measurement (TGAP-28). No schema migration. | TGAP-01…06, 27, 28, 30; RR-01, RR-02, RR-03, RR-12, RR-13, RR-20                                        | R-01, R-14                   | M      | Legal WP-06 answers AQ-01…AQ-03 | Legal (veto owner) + Auditor (P01/P08) |
| **W2** | Docs: erasure contract listing every store and its behaviour, each backed by a test (R-02); retention (R-07) with the maintainer's values; recipients & transfers (R-09); library/deployer security split (R-15); user-reference footprint (R-16); "erase a person" flow incl. linked users                                                                                                                                                                                                               | TGAP-07, 11 (docs), 12, 15, 18, 20, 21, 24, 25, 31, 32; RR-05, RR-09, RR-10, RR-11, RR-17, RR-18, RR-19 | R-02, R-07, R-09, R-15, R-16 | M      | W1 (describes its behaviour)    | Legal + Auditor                        |
| **W4** | Integrator privacy guide with `[u]` markers and a `claims-allowlist` section                                                                                                                                                                                                                                                                                                                                                                                                                              | TGAP-29; RR-06                                                                                          | R-13                         | M      | W1, W2                          | Legal                                  |

Minimum to lift the vetoes: W1 + erasure part of W2 + W3 (D-11). All Musts:
W1 + W2 (R-02) + W3 + W4. Total **M–L**.

### Phase B — P1, recommended, **each needs maintainer approval**

| Pkg | Content                                                                                                                            | Closes                | Reqs | Effort |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---- | ------ |
| W5  | Server-only `crmEraseContact` with activity-record rules (delete if the contact is the only subject, else redact + detach; Q-L-01) | TGAP-09; RR-07        | R-06 | S–M    |
| W6  | Server-only `crmExportContactData` incl. outbox payload content, no silent truncation                                              | TGAP-10; RR-08        | R-05 | M      |
| W7  | Publish data inventory + CI check (schema fields ⊆ inventory)                                                                      | TGAP-13; RR-14        | R-04 | S      |
| W8  | Additive prune option `failedOlderThanSeconds`                                                                                     | TGAP-11 (code); RR-09 | R-07 | S      |
| W9  | Documented scope-purge procedure + doc-example test                                                                                | TGAP-14; RR-15        | R-08 | S      |

### Phase C — P2, optional

| Pkg | Content                                                                                                | Closes                        | Reqs             | Effort |
| --- | ------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------------- | ------ |
| W10 | Recipes: restriction, consent, special categories, H-4 scrub; issue templates + `SECURITY.md` sentence | TGAP-19, 23, 33; RR-16, RR-17 | R-11, R-12, R-17 | S      |

Everything else: `42-future-backlog.md` (BL-01…BL-14), not approved.

## 3. Work allocation and review flow

1. DX implements one package per PR-sized commit series on
   `feature/v0.1.5-privacy-compliance` (or a sub-branch merged by the
   Orchestrator), each commit citing R/TGAP ids, with a changeset.
2. Legal reviews W1 behaviour (veto owner), W2 and W4 wording.
3. Auditor audits W1 (P01/P08 closure), W3, and the full branch before release.
4. Orchestrator maintains traceability (R → TGAP → package → commit → test →
   audit finding) in `01-status.md`.

## 4. Decisions required before Phase A starts

| ID        | Decision                                                                                                                                                                           | Owner         | Recommendation                                                           |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------ |
| M-01      | Approve v0.1.5 scope: Phase A (Musts) + which of W5–W10                                                                                                                            | Maintainer    | Phase A + W5, W6, W8 (closes the most risk for S–M each)                 |
| M-02      | Release type: patch `0.1.5` vs minor (new server-only endpoints are additive) (AQ-07, Q-W2-1)                                                                                      | Maintainer    | Keep `0.1.5` if only additive, non-breaking APIs ship; otherwise `0.2.0` |
| M-03      | Retention values for docs and W8 (Legal suggests 30 d finished / ≤ 90 d failed; no fixed period in law)                                                                            | Maintainer    | Adopt Legal's suggestion as documented defaults for the maintenance call |
| M-04      | Erasure signal: optional `reason: "erasure"` on `contact.deleted` vs new event (AQ-05)                                                                                             | Maintainer    | Optional field (additive); `contact.erased` → BL-13                      |
| L-01…L-05 | AQ-01 redact vs delete; AQ-02 check-to-send window; AQ-03 `lifecycle.stageChanged` out of scope; AQ-04 R-06 via server-only call; AQ-06 export of records mentioning third parties | Legal (WP-06) | DX recommendations in `30` §9                                            |
