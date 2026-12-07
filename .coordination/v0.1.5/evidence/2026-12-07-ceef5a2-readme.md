# Validation evidence: README review changes (D-199)

- Agent: Orchestrator
- Base: feature `934616d` (remote; CI 47882584844 success, 10/10). Local commits: `c73c4ca` (README), `76e10bf`
  (evidence, D-198), `ceef5a2cffd1ea8639d5a1a8d932ff03a61991ac` (Legal's §37.6 review changes).
- Tested tree: `e9d4cf7aaf35b36b035650b9f63f356feb407ca9` (equals `git rev-parse ceef5a2^{tree}`), validated before the
  commit. README blob `4ebf8a615e7568c1a4dc87348659040ea888ff22`, sha256
  `e99fd3a3d16591ce6d2f7e2d9efb772498810c3a174453d499aa7805168f3468`, 43,423 bytes.
- Change type (WORKFLOW §4): release text (`README.md`). Legal's three Musts (SaaS processor role and Art. 28 with link
  to privacy guide §1; erasure precedes at-least-once delivery, with the check-to-send window and its link, referenced
  from the webhooks paragraph and the Upgrading bullet; rollback to 0.1.4) and one Should (maintainers are not the
  deployer's processor).
- Environment: Linux, Node v22.23.5, pnpm 10.28.0, Better Auth 1.7.28.

| #   | Command                                                                                         | Result                            |
| --- | ----------------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | `pnpm lint`                                                                                     | exit 0                            |
| 2   | `pnpm typecheck`                                                                                | exit 0                            |
| 3   | `pnpm build`                                                                                    | exit 0                            |
| 4   | `pnpm check:package`                                                                            | exit 0                            |
| 5   | Guards: claims, release, egress, webhook-security-regressions, imp01-guard-bypass               | 361 passed                        |
| 6   | Docs tests (11 files)                                                                           | 613 passed                        |
| 7   | `pnpm test` (default: SQLite and memory, incl. type tests)                                      | 3014 passed, 23 skipped, 0 failed |
| 8   | Link and anchor check of README.md                                                              | 107 links, 0 broken               |
| 9   | `changeset version` in a throwaway copy (→ 0.1.5), then claims, egress, A04-M1 and imp01 guards | exit 0; 366 passed                |

- Not run: the database adapter matrix (documentation only; reason as in the c73c4ca evidence). CI runs it after a push.
- Reviews of the README blob above, by message (the commits are not pushed):
  - **Legal:** cleared under §37.6 (all three Musts and the Should met; no qualifier needed in the status-table row;
    deferring the upgrading.md "Rolling back" sentence is accepted and recorded as open). Conditions: pushed README blob
    equals 4ebf8a6, the Auditor's review, the maintainer's push approval, green CI on the pushed head. Recorded locally
    in Legal's register §42 (commit 50b6ccd on Legal's branch, not pushed). Not a compliance statement.
  - **Auditor (R51):** rebuilt the README from the content diff and matched the blob id, sha256 and size; nothing
    removed besides the three replaced lines and the old roadmap item 10; all new anchors resolve; guards 614/614 on the
    rebuilt README; every technical claim checked against src/ and the approved docs. No finding, no veto. Role
    statements are Legal's remit. The Auditor did not see this commit's other files.
- Note for the release step: the "not yet released" markers must be updated if 0.1.5 is released, with a §37.6 look.
