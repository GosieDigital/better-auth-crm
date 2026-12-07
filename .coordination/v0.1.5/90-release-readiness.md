# v0.1.5 — Release Readiness Report (Mission 002, deliverable 11)

> **Status:** as of D-182 (2026-12-07). Owner: Orchestrator. This report
> covers release candidate `324fd99ea214a48e65cfd98f8a5fdf67d8510aad` on
> `feature/v0.1.5-privacy-compliance`. The product content is that of `75adf81`
> plus the Auditor's probe commit `56977b8` (tests only). It is not a legal
> certification, and v0.1.5 makes no claim of compliance with any law.

## Verdict

**Review gates met; release NOT authorised.** v0.1.5 is unreleased.

- Legal & Privacy: VETO-LEG-001 lifted for `75adf81` (§41, D-180) on the
  §37.3 terms, with the probe fix covered under §37.6. VETO-LEG-002 is armed,
  not triggered.
- Independent Auditor: R46 (D-181). D25 and D26 are closed, and the R43
  suspension is lifted for `75adf81` + `56977b8`, conditional on one green CI
  run. That condition is met by run `47833355771`.
- CI: run `47833355771` on `324fd99`, attempt 1, 10 of 10 jobs passed.
- Release-commit checks (Legal §35.5 (a)–(c)): run by the Orchestrator on
  `fe730ee`/`75adf81` (D-178). Changes since then are `docs/legal`,
  `tests/audit` and `.coordination` only; lint 0 and guards 154/154 after
  each merge.

The maintainer has authorised a draft PR only (D-100). Merging into `main`,
tagging v0.1.5, publishing to npm and announcing all remain **not
authorised**. They are the maintainer's decision.

Before any publication, Legal recommends counsel review of the citations
marked [u] (unverified) and of open legal questions Q-L-01…07 (§37.3 term 5).
No counsel has been contacted; that needs the maintainer's approval.

Open non-blocking items: D27 (LOW, docs: the §6 duplicate query should
collate as binary) and nit N46-1. RR-31 and RR-33 code options await a
maintainer decision (`96-outstanding-items.md` OI-07, OI-08).

## 1. Release gates

| #   | Gate                                                         | State                                                                                       | Evidence                                                                      |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| G-1 | VETO-LEG-001 lifted for the candidate                        | Met for `75adf81`: Legal §41 (D-180), on §37.3 terms                                        | Legal register §39, §39.5, §39.6; D-148–155; D25 assessment requested (D-157) |
| G-2 | No release-blocking audit finding                            | Met: D25/D26 closed; suspension lifted (R46, D-181/182)                                     | `50-audit-report.md` R46; CI `47833355771`                                    |
| G-3 | Full suite on real databases and supported Better Auth range | Met: PG 16, MySQL 8.4, Mongo 7; BA 1.6.0, release-1.6, 1.7.0, latest, 1.8 beta              | CI `47833355771`: 3014/23 skipped (1.7.x, beta, DBs); 2967/67 (1.6.x)         |
| G-4 | Claims and egress guards on the versioned release text       | Met: 154/154 after `changeset version` (throwaway); Auditor 281/281 with erasure-docs tests | D-150; Auditor R39                                                            |
| G-5 | Maintainer decisions implemented                             | Met: Q-01…Q-05, ADR 0038, D21 Remedy B (D-141)                                              | §2                                                                            |
| G-6 | Release authorisation                                        | **Not given**                                                                               | D-100                                                                         |

## 2. Maintainer decisions

| Question   | Decision                                                                                  | State                     |
| ---------- | ----------------------------------------------------------------------------------------- | ------------------------- |
| Q-01       | Release candidate stays on `feature/v0.1.5-privacy-compliance` (base `2533f41`)           | Done                      |
| Q-02       | Draft PR approved, never merged: PR #41                                                   | Draft                     |
| Q-03 A     | `crmDeleteContact` change ships as a patch, with the documented delivery consequences     | IMP-17 approved           |
| Q-03 B     | 30 / 90 days as recommended documentation values, not plugin defaults                     | Done                      |
| Q-03 C     | No first-class consent storage in v0.1.5 (BL-06)                                          | Done                      |
| Q-03 D     | Optional `reason?: "erasure"` on `contact.deleted`, only from `crmEraseContact`           | IMP-04 approved           |
| Q-04       | Keep the warning; add a re-enable warning; advisory only                                  | IMP-16 approved           |
| Q-05       | Outbox index `crmOutbox (scopeId, createdAt)`; migration required                         | IMP-15 approved           |
| ADR 0038   | Accepted once updated                                                                     | IMP-18 approved           |
| D21 remedy | Remedy B (code fix) for best-effort erasure on adapters without transactions (D-141)      | IMP-20 approved           |
| Open       | RR-31 (MySQL first migrated by BA 1.6, then BA 1.7 migrate), D16 handled by documentation | Maintainer view requested |

## 3. What is done

Every implementation package is approved by both reviewers: IMP-01 to IMP-20
([`70-implementation-backlog.md`](70-implementation-backlog.md)).
Per-requirement detail:
[`80-requirement-traceability.md`](80-requirement-traceability.md).

Package change against v0.1.4 that ships: `src/` (erasure, export, outbox
index, webhook warnings), release text (six changesets), docs (new erasure,
privacy, retention, scope-purge and upgrading guides; updated architecture
docs including contacts and webhooks; ADR 0038; data inventory). `vitest.config.ts` is test
configuration and is not in the npm package.

### Test evidence on the candidate

| Source                                 | Result                                                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| CI `47792583809` (attempt 1)           | 10/10 jobs; 2,979 passed / 23 skipped on 1.7.x and beta; 2,932 / 67 on 1.6.x                         |
| Orchestrator, clean worktree (d9c45cb) | Same code as `5f1773d` except the timeout line: identical counts; lint, typecheck, build, package OK |
| Auditor R42                            | Diff check, headroom, timeout mutation check; read every CI log                                      |

Earlier candidates and why they were replaced:

| Commit    | Why not the candidate                                                               |
| --------- | ----------------------------------------------------------------------------------- |
| `624ba54` | BA 1.6 CI jobs failed (test gating); erasure-handler gap found (D21)                |
| `9a7f40b` | Order-dependent MySQL test (D22) and ADR wording (D23)                              |
| `d9c45cb` | MySQL CI job timed out in an unchanged test (D24); fixed by test configuration only |

## 4. Known limitations shipped in the release text

From `.changeset/upgrade-notes-0-1-5.md` and the erasure guide, reviewed by
Legal and the Auditor:

- in best-effort mode, a delete that fails after the erasure pass (for
  example `409` from a veto or a conflict) has already erased the contact's
  stored events while the contact stays (A08; corrected D-159);
- after any `500 CONTACT_ERASURE_FAILED`, deployers check their own downstream
  cleanup; a repeat never runs hooks or handlers again; on adapters without
  transactions, if storing `contact.deleted` fails, the in-process handler
  does not run (RR-34);
- the export scans the scope's whole outbox (O-1 / RR-20);
- recipient history is bounded by retention and webhook deletion (F-11);
- data already delivered to receivers is outside the CRM (A04-M1);
- `crmDeleteContact` keeps the text of activity records;
- MySQL: Better Auth 1.7 migrate can fail on databases first migrated by
  Better Auth 1.6 (RR-31, pre-existing; documented in `docs/guides/upgrading.md`, "MySQL databases first migrated
  with Better Auth 1.6").
- MySQL scope ids (RR-33): ids of 192–255 characters are rejected in strict
  SQL mode (the default) but silently truncated to 191 without it (D26); and
  MySQL's default collation compares ids case- and accent-insensitively
  (D25). Documented in `docs/guides/upgrading.md` and the changeset (IMP-21), including the paths compared only in the database (uniqueness, limits, `crmPruneWebhookEvents`, stats).

## 5. Process notes

- Messages between sessions crossed several times; each submission was
  checked against the tree before it was routed.
- DX's pushes were refused by its session's permission check four times. The
  Orchestrator did not route around it; each push happened after the user
  approved it in DX's session.
- The CI workflow cancels in-progress runs on every push, so a push freeze
  was kept while a candidate's run was in progress.
- Three timeouts in unchanged tests (D-135, D-143, D-151) led to D24. The
  Orchestrator's earlier "no timeout change" ruling was revised on that
  evidence (D-153), and no failed job was re-run to get a green result.
