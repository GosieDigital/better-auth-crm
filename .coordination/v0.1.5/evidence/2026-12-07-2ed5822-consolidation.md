# Validation evidence: consolidation of Auditor R49 and Legal register into feature (D-194)

- Agent: Orchestrator
- Remote feature before: `bf9d9546f93a9a93667eb91b8625b0404eaeb450` (CI run 47864991264: success, 10/10 jobs).
- Integrated, each pushed to its own agent branch with the maintainer's approval in that agent's session:
  - Auditor, `claude/r49-verdict-evidence` at `5ecac6d`: `1a6c6c7` (R49, parent `bf9d954`) and `5ecac6d`
    (R49 evidence). Integrated by fast-forward; original SHAs kept.
  - Legal, `claude/epic-albattani-anhs4q` at `87b5636`: `b413a17` (§41.4), `1fb7ec1` (§41.5), `87b5636` (§41.6).
    Integrated by the merge commit `2ed5822` (parents `5ecac6d`, `87b5636`); original SHAs kept.
- Merge commit `2ed5822796d9d1e9ffa9ad7ac6d5037200e13034` has tree `14af481b31d9c5015eb06a8ca57c8a38af2a3f16`. This
  tree was computed with `git merge-tree --write-tree` and validated **before** the merge commit was created. The
  committed tree is identical to it. After the test runs, the tested export was compared with a fresh
  `git archive 14af481b`, excluding node_modules and build output: no differences.
- Change type (WORKFLOW §4): coordination and legal register only. The full gate was run anyway, at the maintainer's request.
- Files changed, `git diff --stat bf9d954 2ed5822`: `.coordination/v0.1.5/50-audit-report.md` (+74),
  `.coordination/v0.1.5/evidence/2026-12-07-1a6c6c7-auditor-r49.md` (+20),
  `docs/legal/privacy-requirements-v0.1.5.md` (+74). There are no source, test, schema, package, changeset or README changes.
- Environment: Linux 6.18 container, Node v22.23.5, pnpm 10.28.0, Better Auth 1.7.28 (pinned devDependency).
  Docker images from mirror.gcr.io/library (Docker Hub rate-limited), started as in CI:
  - MySQL 8.4.13 (`--max-connections=300`);
  - PostgreSQL 16.16 (`-c max_connections=300`);
  - MongoDB 7.0.48 (single-node replica set rs0, CI's WiredTiger file-manager settings).

## Checks on tree 14af481b (clean `git archive` export, `pnpm install --frozen-lockfile`)

| #   | Command                                                                                                                                                  | Result                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | `pnpm lint`                                                                                                                                              | exit 0                                                                                |
| 2   | `pnpm typecheck`                                                                                                                                         | exit 0                                                                                |
| 3   | `pnpm build`                                                                                                                                             | exit 0                                                                                |
| 4   | `pnpm check:package`                                                                                                                                     | exit 0                                                                                |
| 5   | Guards: claims, release, egress, webhook-security-regressions, imp01-guard-bypass                                                                        | 361 passed, exit 0                                                                    |
| 6   | Docs tests (docs-examples, docs-findmany-limit, erasure-contract-docs, changeset-citations, changesets-contract)                                         | 311 passed, exit 0                                                                    |
| 7   | Docs set as in D-192 plus docs-findmany-limit (11 files incl. required-checks, package-metadata, feature-consistency, data-inventory, scope-purge-guide) | 613 passed, exit 0                                                                    |
| 8   | `pnpm test` (default: SQLite and memory)                                                                                                                 | 3014 passed, 23 skipped, 0 failed (3037), exit 0                                      |
| 9   | `CRM_TEST_ADAPTERS=mysql pnpm test`                                                                                                                      | 3014 passed, 23 skipped, 0 failed, exit 0; 774 databases created                      |
| 10  | `CRM_TEST_ADAPTERS=postgres pnpm test`                                                                                                                   | 3014 passed, 23 skipped, 0 failed, exit 0; 155170 transactions committed              |
| 11  | `CRM_TEST_ADAPTERS=mongodb pnpm test`                                                                                                                    | 3014 passed, 23 skipped, 0 failed, exit 0; 22535 inserts, 7575 transactions committed |

The 23 skipped tests are the same as on every earlier run and in CI. No test was skipped, weakened or removed.

## Not run locally, and why

- The Better Auth compatibility matrix (`scripts/compat.sh` for 1.6.0, release-1.6, 1.7.0, latest and beta) and
  Node 24. These cover runtime code, and this integration changes no runtime code. CI runs them on the pushed head.

## Follow-up commit

- The commit that adds this file and log entry D-194 changes `.coordination/**` only. It is validated separately (lint and
  the five guards on its exact tree), and the push request reports the result.

## Reviews

- Legal and the Auditor are asked to confirm that their approvals (Legal §41.6 lift; Auditor R49) hold for the
  integrated head. A push approval is not an audit or legal approval (D-190).
