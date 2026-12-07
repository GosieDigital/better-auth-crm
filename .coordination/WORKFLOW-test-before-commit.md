# Workflow rule: test before commit and push (permanent)

> **Status:** in force from 2026-12-07 (D-189), by the maintainer's decision.
> Applies to every agent (Orchestrator, DX Engineer, Legal & Privacy,
> Independent Auditor) and every future version, not only v0.1.5. The
> contributor-facing summary is in [`CONTRIBUTING.md`](../CONTRIBUTING.md),
> "Test before commit and push".

## 1. The gate

No agent commits or pushes implementation changes before the required
validation has passed for the exact changes being committed.

1. Implement the change locally.
2. Run all relevant targeted tests.
3. Run the complete applicable test suite.
4. Run lint and typecheck.
5. Run every applicable guard: claims, release text, data sharing (egress) and
   security.
6. Where relevant, check database-adapter coverage: PostgreSQL, MySQL,
   MongoDB, SQLite and in-memory.
7. Review every failure. Never ignore, suppress, skip, weaken or remove a test
   to get a passing result. An expected failure (for example an audit probe
   waiting for a fix) is named, explained and accepted by the Auditor before
   the commit, never silenced.
8. Record the commands, results, environment and commit scope in an evidence
   file (template in §4).
9. Commit only after validation passes.
10. Check that the commit holds exactly the tested changes (§3).
11. Ask the maintainer for explicit approval before pushing.

## 2. Hard requirements

- The tested working tree and the committed tree must match.
- Nothing is added after validation without re-running the affected checks.
- No commit is pushed unless its exact contents passed the required checks.
- **Every push needs the maintainer's explicit approval in the pushing agent's
  own session.** A relayed approval is not enough. This includes
  coordination-only and register-only commits.
- A push lists every commit it carries. It never silently includes
  unrelated or previously unreviewed commits. Commits already on the remote
  that are carried along are named as such.
- CI remains mandatory after every push. A push freeze applies while a
  candidate's CI run is in progress.
- Local tests do not replace the Auditor's independent review or Legal's
  approval.
- A maintainer's approval of a push is not an audit or legal approval. A
  pushed commit is never presented as audited or legally reviewed until the
  Auditor or Legal says so for that commit (Auditor, D-190).
- The merge to `main`, tags, npm publication and announcements remain
  separate maintainer decisions (D-100) and are not covered by a push approval.

## 3. Tested tree equals committed tree

Before validation, and again right after the commit:

```sh
git status --porcelain          # must print nothing at validation time
git rev-parse HEAD^{tree}       # record it; must equal the tested tree
git diff --stat <base>..HEAD    # the scope you claim in the evidence file
```

Validate on a clean tree. A fresh worktree of the exact commit
(`git worktree add --detach <dir> <commit>`) is the preferred form, because it
excludes untracked and ignored local files.

## 4. Scope of validation

| Change type                                                                             | Required                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coordination or register only (`.coordination/**`, `docs/legal/**` registers)           | `pnpm lint` (formatting); the claims and egress guards if the file is scanned by them                                                                                                                                                                                                                |
| Documentation only                                                                      | `pnpm lint`, `pnpm typecheck`; the documentation tests (`docs-examples`, `erasure-contract-docs`, the guide's own tests, `changeset-citations`, `changesets-contract`); all guards. If the change touches executable examples, migrations or database behavior: those tests on the affected adapters |
| Release text (`.changeset/**`, `README.md`, `CHANGELOG.md`)                             | As documentation, plus `changeset version` in a throwaway worktree and the guards on the versioned text (Legal §35.5 (a)–(c))                                                                                                                                                                        |
| Tests only (`tests/**`)                                                                 | `pnpm lint`, `pnpm typecheck`, the changed tests on every adapter they run on, and the complete default suite                                                                                                                                                                                        |
| Code, schema, migration, deletion, tenant isolation, security (`src/**`, adapters, SQL) | Everything above, plus the complete suite on every adapter (`CRM_TEST_ADAPTERS=sqlite,postgres,mysql,mongodb`, memory included), `pnpm build`, `pnpm check:package`, and the Better Auth compatibility range (`scripts/compat.sh`) where the change touches the adapter layer                        |

The guards are: `tests/unit/claims-guard.test.ts`,
`tests/unit/release-guard.test.ts`, `tests/unit/egress-guard.test.ts`,
`tests/unit/webhook-security-regressions.test.ts` and
`tests/audit/imp01-guard-bypass.test.ts`.

## 5. Evidence file template

Store it under `.coordination/<version>/evidence/<date>-<short-hash>-<topic>.md`
and commit it with, or right after, the change it covers.

```md
# Validation evidence: <topic>

- Agent / session:
- Base commit: <hash> Final commit: <hash>
- Tested tree: <git rev-parse HEAD^{tree}>
- Working tree clean when tested: yes / no (explain)
- Change type (§4):
- Files changed (git diff --stat base..final):
- Commits in scope (git log --oneline base..final), each marked
  new / already on remote:
- Environment: OS, Node, pnpm, database versions, Better Auth version(s)

| #   | Command | Result (passed / failed / skipped) | Notes |
| --- | ------- | ---------------------------------- | ----- |

- Failures and how each was resolved (no test skipped, weakened or removed):
- Anything not run, and why:
- Reviewers to inform (Auditor, Legal):
```

## 6. Push request

A push request to the maintainer lists:

1. every commit the push carries, marked new or already on the remote;
2. what the change contains and why those commits belong together;
3. whether each commit was validated under this rule, and which were not;
4. the evidence file for the final commit state;
5. the Auditor's and Legal's pre-push position, where applicable.
