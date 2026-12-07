# Mission 003 — Proposal (not started)

> **Status:** proposal as of D-160 (2026-12-07). Owner: Orchestrator.
> **Mission 003 has not started.** Nothing here authorises implementation,
> migrations, external engagement, a merge, a tag or a publication. Each
> workstream needs the maintainer's explicit approval before work begins.
> Effort: S ≈ under 1 day of agent work, M ≈ 1–3 days, L ≈ more than 3 days,
> each excluding review rounds.

The order follows the maintainer's preliminary priorities. Item IDs refer to
[`96-outstanding-items.md`](96-outstanding-items.md).

## WS-1 — Complete the v0.1.5 release decision

| Field        | Value                                                                                                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Objective    | A recorded maintainer decision on releasing v0.1.5, taken after the external legal review                                                                                                                                                       |
| Benefit      | Ships the erasure, export and retention work to users; ends the long-lived feature branch                                                                                                                                                       |
| Risks        | Counsel answers may require text or code changes (new candidate, new review cycle); delay keeps users on 0.1.4, which lacks outbox erasure                                                                                                      |
| Dependencies | OI-01/OI-02 (IMP-21) closed on a new candidate; OI-03 lift and re-approval; OI-05 counsel engagement decision and answers; OI-06 briefing corrections                                                                                           |
| Effort       | S for the project roles; counsel time external                                                                                                                                                                                                  |
| Acceptance   | Legal lift and Auditor approval on the final candidate hash; green CI on it; counsel's answers recorded (or a recorded maintainer decision to release without them); explicit maintainer authorisation for merge, tag, publish and announcement |

## WS-2 — Decide and, if authorised, address the two MySQL issues

| Field        | Value                                                                                                                                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Objective    | RR-31 (1.6 → 1.7 migrate) and RR-33 (scope id length and collation) resolved by an approved option                                                                                                                                                |
| Benefit      | Reliable upgrades on MySQL; no cross-scope interference from id length, case or accents                                                                                                                                                           |
| Risks        | Schema or collation changes need migrations on live databases; validation tightening could reject ids existing deployments already use (needs a compatibility path)                                                                               |
| Dependencies | Workstreams C and D analyses (DX) and their Auditor review; maintainer choice of option and release (v0.1.6 or a v0.1.5 patch)                                                                                                                    |
| Effort       | RR-31 docs: S; RR-31 code: M. RR-33: M–L depending on option (validation-only S–M; column/collation change with migration L)                                                                                                                      |
| Acceptance   | Reproducible upgrade path verified on MySQL from 1.6 to 1.7; for RR-33, tests on all adapters show no cross-scope read, write or delete for case-variant and >191-character ids, with a documented migration that was run on a populated database |

## WS-3 — Erasure and export performance for large outboxes

| Field        | Value                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Objective    | Erasure and export cost independent of total outbox size (RR-20, RR-32; BL-01, BL-17)                                             |
| Benefit      | Predictable erasure latency (measured 7–9 s per erasure at 10k retained rows on MySQL/MongoDB, RR-20)                             |
| Risks        | BL-01 is a schema change (indexed subject column) with migration; correctness of subject matching must be preserved (Legal §16.6) |
| Dependencies | Maintainer approval of a schema change; Legal look at any change to what is matched                                               |
| Effort       | M–L                                                                                                                               |
| Acceptance   | Benchmarks on all adapters at 10k/100k rows; all erasure contract tests unchanged and passing; ADR update                         |

## WS-4 — Correctness follow-ups

| Field        | Value                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Objective    | Close residual edges: BL-18 (RR-34 record-failure edge), BL-16 (scope-id validation, if not done in WS-2)                  |
| Benefit      | In-process handlers and webhooks agree in every failure path                                                               |
| Risks        | Re-emitting without a stored record could create a webhook/in-process mismatch (DX, D-140)                                 |
| Dependencies | Design approved by Legal (erasure path) and the Auditor                                                                    |
| Effort       | S–M                                                                                                                        |
| Acceptance   | Tests for every failure point after the delete on adapters with and without transactions; docs updated with test citations |

## WS-5 — Reduce per-test database setup cost

| Field        | Value                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Objective    | Lower PG/MySQL per-test setup (about 60% of MySQL test time, D24 evidence) so the 30 s test timeout can come back down (BL-19, RR-35) |
| Benefit      | Faster CI; real hangs caught sooner                                                                                                   |
| Risks        | Shared instances per file can leak state between tests; isolation must not weaken                                                     |
| Dependencies | None (test infrastructure only)                                                                                                       |
| Effort       | M                                                                                                                                     |
| Acceptance   | Slowest DB test under one third of a lowered timeout across several CI runs; no test weakened or skipped; Auditor review              |

## WS-6 — Threat model and external security review

| Field        | Value                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Objective    | A written threat model; an external security review (RR-26)                                                                            |
| Benefit      | Evidence for security claims; findings before wider adoption                                                                           |
| Risks        | Cost; findings may need code changes                                                                                                   |
| Dependencies | Maintainer approval and choice of reviewer (external engagement)                                                                       |
| Effort       | Threat model M (internal); external review: external                                                                                   |
| Acceptance   | Threat model covering tenant isolation (incl. D25/D26 lessons), webhooks (SSRF, secrets), erasure; review report with findings triaged |

## Recommended sequencing

1. Finish IMP-21 (in progress under D-158) so a re-approvable candidate exists.
2. In parallel: the maintainer decides on counsel engagement (WS-1) and on the
   MySQL options (WS-2) once Workstreams C and D are reviewed.
3. WS-3 to WS-6 after the release decision, in that order, unless the
   maintainer reorders them.
