# v0.1.5 — Outstanding items register (Mission 002 closure, Workstream E)

> **Status:** as of D-160 (2026-12-07). Owner: Orchestrator. Every item that
> is not closed by its owner or by a maintainer decision is listed here, with
> the fields the closure assignment requires. Nothing here is closed, accepted
> or authorised by being listed. Sources: `01-status.md` (D-xx),
> `40-risk-register.md` (RR-xx), `42-future-backlog.md` (BL-xx),
> `50-audit-report.md` (AUD-015-xx, R-rounds), the Legal register (§xx).

Legend: **L/I** = likelihood / impact (from the risk register; "n/a" where
not assessable). **Target** = proposed; the maintainer decides.

## A. Blocking the v0.1.5 release

### OI-01 — AUD-015-D25: scope-purge recipe can cross scopes on MySQL

| Field               | Value                                                                                                                                                                                                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | MySQL's default collation (`utf8mb4_0900_ai_ci`) compares scope ids case- and accent-insensitively. The v0.1.5 scope-purge recipe filters by `where scopeId` only (`docs/guides/scope-purge.md:97`, `:116`, `:162`), so `purgeScope("tenant-a")` deletes scope "Tenant-A"'s rows and `scopeRows` returns them. |
| Affects             | R-08 (scope purge), IMP-11; release text `docs/guides/scope-purge.md`; RR-15, RR-33                                                                                                                                                                                                                            |
| Priority            | P0 (blocking)                                                                                                                                                                                                                                                                                                  |
| L / I               | Low (needs two scope ids differing only by case/accents, on MySQL) / High (deletion or disclosure of another customer's data)                                                                                                                                                                                  |
| Evidence            | Auditor R43 probes `tests/audit/rr33-cross-scope-probes.test.ts` (pass on all five adapters, pinning current behaviour); lines confirmed by the Orchestrator and Legal (§40)                                                                                                                                   |
| Recommended action  | IMP-21 (maintainer D-158): docs and tests only, meeting Legal R-40-M1…M4 and S1                                                                                                                                                                                                                                |
| Responsible         | DX (fix) → Legal (§37.6 review) → Auditor (re-audit)                                                                                                                                                                                                                                                           |
| Dependencies        | None for the fix; release depends on it                                                                                                                                                                                                                                                                        |
| Acceptance criteria | Legal R-40-M1…M5 met on the diff; Auditor R43 criteria (probes inverted and passing on MySQL; `scope-purge-guide.test.ts` on all adapters; guards; diff limited to guide, notes, text and tests); fresh (a)–(c); one complete green CI run                                                                     |
| Target              | v0.1.5 (before any release)                                                                                                                                                                                                                                                                                    |
| Status              | **Open**; IMP-21 in progress (D-158)                                                                                                                                                                                                                                                                           |

### OI-02 — AUD-015-D26: "long scope ids fail" is true only in strict SQL mode

| Field               | Value                                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | Without MySQL strict mode (`sql_mode=''`), a 192–255 character scope id is silently truncated to 191 characters and becomes readable by the 191-character scope. The upgrade notes (`.changeset/upgrade-notes-0-1-5.md` ~:22) and `docs/guides/upgrading.md:150-158` say such writes fail. |
| Affects             | R-08, R-12 (release text); RR-33                                                                                                                                                                                                                                                           |
| Priority            | P1                                                                                                                                                                                                                                                                                         |
| L / I               | Low (non-default server mode) / High when it happens (cross-scope read)                                                                                                                                                                                                                    |
| Evidence            | Auditor R43 (reproduced by hand; `tests/audit/rr33-collation-write-probes.test.ts`)                                                                                                                                                                                                        |
| Recommended action  | In IMP-21: Legal R-40-M5 wording                                                                                                                                                                                                                                                           |
| Responsible         | DX → Legal → Auditor                                                                                                                                                                                                                                                                       |
| Dependencies        | OI-01 (same commit)                                                                                                                                                                                                                                                                        |
| Acceptance criteria | As OI-01; no unconditional "fail" in release text                                                                                                                                                                                                                                          |
| Target              | v0.1.5                                                                                                                                                                                                                                                                                     |
| Status              | **Open**; in IMP-21                                                                                                                                                                                                                                                                        |

### OI-03 — VETO-LEG-001 lift on hold; Auditor approval suspended

| Field               | Value                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| Description         | Legal §40 puts the lift for `5f1773d` on hold (not revoked); Auditor R43 suspends its approval of `5f1773d` |
| Affects             | All release gates (90 G-1, G-2)                                                                             |
| Priority            | P0                                                                                                          |
| L / I               | n/a (gate)                                                                                                  |
| Evidence            | Legal register §40 (`0349382`); `50-audit-report.md` R43.4, R44                                             |
| Recommended action  | Complete OI-01/OI-02 on a new candidate                                                                     |
| Responsible         | Legal; Auditor (only they can lift or re-approve)                                                           |
| Dependencies        | OI-01, OI-02                                                                                                |
| Acceptance criteria | Legal confirms the lift for the new candidate; Auditor approves it                                          |
| Target              | v0.1.5                                                                                                      |
| Status              | **Open**                                                                                                    |

### OI-04 — Release authorisation

| Field               | Value                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------- |
| Description         | Merge PR #41, tag v0.1.5, publish to npm, announce                                       |
| Affects             | Release                                                                                  |
| Priority            | P0 (decision)                                                                            |
| L / I               | n/a                                                                                      |
| Evidence            | D-100: draft PR only. Verified D-157: no v0.1.5 tag; npm latest 0.1.4; PR #41 open draft |
| Recommended action  | Decide after OI-01…03 and OI-05                                                          |
| Responsible         | **Maintainer**                                                                           |
| Dependencies        | OI-01, OI-02, OI-03, OI-05 (Legal recommendation)                                        |
| Acceptance criteria | Explicit written authorisation                                                           |
| Target              | v0.1.5                                                                                   |
| Status              | **Not given**                                                                            |

### OI-05 — External legal review (counsel)

| Field               | Value                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Legal recommends counsel review of unverified sources (U-01…U-18) and open questions (Q-L-01…07, OQ-01…08, LQ-01…09, G-11 …) before publication |
| Affects             | R-01…R-17 (via the briefing's mapping); RR-21, RR-22…RR-25                                                                                      |
| Priority            | P0 (recommended before publication; not a veto condition)                                                                                       |
| L / I               | — / Medium (RR-21)                                                                                                                              |
| Evidence            | `docs/legal/external-review-briefing-v0.1.5.md`; Legal §37.3 term 5, §39                                                                        |
| Recommended action  | Legal applies Auditor R44.3 corrections B1–B6; maintainer decides whether and whom to engage                                                    |
| Responsible         | Legal (briefing); **Maintainer** (engagement)                                                                                                   |
| Dependencies        | Briefing corrections (OI-06)                                                                                                                    |
| Acceptance criteria | Corrected briefing; maintainer's engagement decision recorded                                                                                   |
| Target              | Before the v0.1.5 publication decision                                                                                                          |
| Status              | Briefing written; corrections pending; **no contact made**                                                                                      |

### OI-06 — Briefing corrections B1–B6

| Field               | Value                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | Auditor R44.3: B1 erasure scope overstated; B2 MySQL scope caveat; B3 warning timing; B4 best-effort on transactional adapters; B5 R-11 location; B6 missing risks |
| Affects             | The counsel briefing                                                                                                                                               |
| Priority            | P1                                                                                                                                                                 |
| L / I               | n/a (accuracy of material given to counsel)                                                                                                                        |
| Evidence            | `50-audit-report.md` R44.3                                                                                                                                         |
| Recommended action  | Legal edits its file; guards pass                                                                                                                                  |
| Responsible         | Legal                                                                                                                                                              |
| Dependencies        | None                                                                                                                                                               |
| Acceptance criteria | Six corrections applied; claims guard passes                                                                                                                       |
| Target              | Before OI-05 engagement                                                                                                                                            |
| Status              | **Open**; routed (D-160)                                                                                                                                           |

## B. Open, not blocking the release text (maintainer decision needed)

### OI-07 — RR-31: MySQL first migrated by Better Auth 1.6, then 1.7 migrate fails

| Field               | Value                                                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | On MySQL first migrated by Better Auth 1.6, Better Auth 1.7 `migrate` fails on `crmOutbox_status_availableAt_idx` (1.6 created string columns as `text`). Pre-existing since 0.1.4 |
| Affects             | Upgrade path; IMP-15 index migration; `docs/guides/upgrading.md` "MySQL databases first migrated with Better Auth 1.6"                                                             |
| Priority            | P1                                                                                                                                                                                 |
| L / I               | Low / Medium (RR-31 in 40-risk-register; P2 there, raised to P1 here for the decision)                                                                                             |
| Evidence            | Auditor R28.2 (reproduced; manual `CREATE INDEX` works); Workstream C analysis by DX pending                                                                                       |
| Recommended action  | Pending Workstream C                                                                                                                                                               |
| Responsible         | DX (analysis) → Auditor (review) → **Maintainer** (docs vs code)                                                                                                                   |
| Dependencies        | Workstream C result                                                                                                                                                                |
| Acceptance criteria | Reproducible upgrade path and workaround, verified by running it; maintainer decision recorded                                                                                     |
| Target              | Documentation for v0.1.5 (maintainer's working assumption); code, if any, v0.1.6                                                                                                   |
| Status              | **Open**                                                                                                                                                                           |

### OI-08 — RR-33: scope id length and collation on MySQL (code)

| Field               | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Validation accepts 255 characters (`src/core/scope.ts:149`; `src/modules/webhooks/validation.ts:97/115/122`); MySQL `scopeId` is `varchar(191)` in several tables; collation is case- and accent-insensitive (D25). Library paths that compare scopeId only in the database (pre-existing since ≤ 0.1.4): tag/attribute uniqueness, linked-user uniqueness, limit counts, server-only prune and stats; `crmPruneWebhookEvents({ scopeId })` can prune a case-variant scope's old finished outbox rows (D-163) |
| Affects             | All scoped models on MySQL; tenant isolation assumptions; BL-16                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Priority            | P1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| L / I               | Low / Medium (RR-33); impact raised by D25/D26 to possible cross-scope interference, re-rating pending Workstream D                                                                                                                                                                                                                                                                                                                                                                                           |
| Evidence            | Auditor R43; Workstream D analysis by DX pending                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Recommended action  | Pending Workstream D (validation vs schema vs collation; migration strategy)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Responsible         | DX → Auditor → **Maintainer**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Dependencies        | Workstream D result; OI-01 (docs) is independent                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Acceptance criteria | Chosen option with tests and migration strategy; release assignment decided                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Target              | v0.1.6 or a later v0.1.5 patch (to be decided)                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Status              | **Open**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## C. Residual risks carried by the release text (documented; open)

| ID    | Item                                                                                      | Affects                    | Prio  | L / I           | Evidence                                                   | Action                             | Owner                     | Depends on             | Acceptance                                                     | Target                       | Status                   |
| ----- | ----------------------------------------------------------------------------------------- | -------------------------- | ----- | --------------- | ---------------------------------------------------------- | ---------------------------------- | ------------------------- | ---------------------- | -------------------------------------------------------------- | ---------------------------- | ------------------------ |
| OI-09 | RR-20: erasure/export cost grows with the retained outbox (whole-scope scan)              | R-01, R-05; IMP-04, IMP-06 | P1    | Medium / Medium | IMP-04 analysis; Legal §22 acceptance with L-M1…M3         | BL-01 indexed subject column       | DX                        | Schema change approval | Erasure/export time independent of outbox size on all adapters | Mission 003                  | Open (documented)        |
| OI-10 | RR-32: tie-group re-reads in `findCrmPage`                                                | Listing, erasure           | P2    | Medium / Low    | AUD-015 D14, Q04                                           | BL-17                              | DX                        | —                      | Reads bounded per page                                         | Mission 003                  | Open (documented)        |
| OI-11 | RR-34: record-failure edge (hooks run, handler does not) on adapters without transactions | R-01, R-14; IMP-20         | P2    | Low / Medium    | Legal §38.4 acceptance; tests in `contact-erasure.test.ts` | BL-18 design                       | DX → Legal                | Design approval        | Webhook and in-process events consistent                       | Mission 003                  | Mitigated; open residual |
| OI-12 | RR-35: DB test setup cost; 30 s timeout                                                   | CI                         | P3    | Medium / Low    | AUD-015-D24 (closed), D24 evidence                         | BL-19                              | DX                        | —                      | Slowest DB test well under 5 s; timeout restorable             | Mission 003                  | Mitigated; open residual |
| OI-13 | RR-26: no threat model, external review or pentest                                        | Security                   | P2    | n/a             | Risk register                                              | Threat model; external review      | Orchestrator → maintainer | Engagement approval    | Threat model document; review report                           | Mission 003                  | Open                     |
| OI-14 | RR-21…RR-25: unverified citations; DPF; Digital Omnibus; maintainer role; CRA/PLD         | Legal                      | P1–P2 | per register    | Legal register; briefing                                   | Counsel review (OI-05); monitoring | Legal / maintainer        | OI-05                  | Counsel answers recorded                                       | Before publication / ongoing | Open                     |
| OI-15 | F-14: tag-pinned documentation links                                                      | Release step               | P3    | n/a             | D-100                                                      | Pin links at tag time              | DX                        | OI-04                  | Links point at the tag                                         | At release                   | Open, non-blocking       |
