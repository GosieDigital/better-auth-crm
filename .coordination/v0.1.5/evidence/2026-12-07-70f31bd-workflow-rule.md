# Validation evidence: test-before-commit workflow rule (D-189)

- Agent / session: Orchestrator
- Base commit: `8daf0b6` · Final commit: `70f31bd`
- Tested tree: `a030b43b384206fd136e96f673dcff069b1a224e` (staged tree, exported with
  `git archive` into a clean directory); `70f31bd^{tree}` is the same hash.
- Working tree clean when tested: yes (only the three staged files differed from `8daf0b6`).
- Change type (WORKFLOW §4): documentation (`CONTRIBUTING.md`) plus coordination.
- Files changed: `CONTRIBUTING.md`, `.coordination/WORKFLOW-test-before-commit.md` (new),
  `.coordination/v0.1.5/01-status.md` (D-189).
- Commits in scope: `70f31bd` (new, not pushed).
- Environment: Linux container, Node v22.23.5, pnpm 10.28.0; no database server used
  (none required for a documentation change).

| #   | Command                                                                                                                                            | Result                            | Notes                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------- |
| 1   | `pnpm lint`                                                                                                                                        | passed (exit 0)                   | 1 pre-existing warning: size of `impl/imp15/evidence/mongodb-find-commands.json` |
| 2   | `pnpm typecheck`                                                                                                                                   | passed (exit 0)                   |                                                                                  |
| 3   | guards: claims, release, egress, webhook-security-regressions, imp01-guard-bypass                                                                  | 361 passed                        | 5 files                                                                          |
| 4   | docs and release-metadata tests: docs-examples, erasure-contract-docs, changeset-citations, changesets-contract, required-checks, package-metadata | 315 passed                        | 6 files                                                                          |
| 5   | `pnpm test` (complete default suite: SQLite and memory)                                                                                            | 3014 passed, 23 skipped, 0 failed | 108 files passed, 2 skipped                                                      |

- Failures: none.
- Not run: PostgreSQL, MySQL and MongoDB suites, build and package checks. The change
  touches no code, example, migration or database behavior.
- Reviewers informed: DX, Legal, Auditor (D-189).

## Retroactive check: the 34 feature commits carried by DX's pending push

DX's branch push `2983904..6b76005` carries 34 commits already on
`origin/feature/v0.1.5-privacy-compliance` (`2983904..66ca85f`). These are not new to
the remote, but they were not validated under this rule when they were made. Checked
now, per commit:

- **Lint at each commit** (`biome check .` in a detached worktree): **14 FAIL**:
  `b6db8b3`, `efedeaf`, `2177a54`, `1390d24`, `9fcc0d3`, `a0a0f52`, `46cd398`,
  `edfade4`, `0161fb1`, `471f430`, `eeea833`, `9eb6396`, `674cba9`, `fe730ee`. The
  cause is the Orchestrator's own unformatted `01-status.md` rows (D-165 to D-177).
  The other 20 pass. CI showed it: runs `47820651802` (`b6db8b3`) and
  `47826768401` (`674cba9`) failed only on lint; most other runs were cancelled by the
  next push.
- **CI per commit:** one green run in the range, `47833355771` on `324fd99` (10/10).
  `75adf81` (`47828836528`) and `b0be7f3` (`47830329563`) failed only on the
  audit probes that awaited `56977b8` (D-179). Commits after `324fd99`
  (`e5b58ec`, `bd8bdb0`, `54a8cb5`, `66ca85f`) change `.coordination/**` only and
  pass lint; their CI runs were cancelled.
- **Product changes in the range** (outside `.coordination`): `docs/legal/**` (Legal),
  `tests/audit/**` (`56977b8`, Auditor), and the IMP-21 merge `fe730ee` (DX's
  `2983904`, already on DX's remote branch). All are contained in `324fd99`, which
  passed full CI.
- **Not rewritten:** these commits are already public on the feature branch. The
  failure is recorded here and in D-189, and is not hidden by a history rewrite.

## Amendment (D-190): push approval is not review approval

- Base `174645b`; tested tree `c0934f6b35407fe667e797ef33c009438f26340f`, staged and exported with
  `git archive` into a clean directory. Files: `CONTRIBUTING.md`,
  `.coordination/WORKFLOW-test-before-commit.md`, `.coordination/v0.1.5/01-status.md`.
- `pnpm lint`: exit 0 (the same single pre-existing warning). `pnpm typecheck`: exit 0.
- All 5 guards plus the 6 docs and release-metadata test files: 676 passed.
- The complete default suite was not re-run: the change is two sentences of documentation,
  and run 5 above covers the rest of the tree unchanged.
- This evidence section is added in the same commit. That changes the tree only by this file,
  which is coordination-only and passes lint (WORKFLOW §4).
