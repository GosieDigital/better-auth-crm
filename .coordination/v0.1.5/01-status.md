# v0.1.5 — Status, decision log, veto registry

## Phase status

| Phase | Status |
| --- | --- |
| 1 Repository discovery & baseline | done (WP-00) |
| 2 Legal assessment | in progress (WP-01, Legal & Privacy Agent) |
| 3 Technical gap analysis | in progress (WP-02, DX Engineer) |
| 4 Requirements review | pending (WP-03, Auditor + Orchestrator) |
| 5 Implementation planning | pending — **requires maintainer scope approval** |
| 6–9 | not started |

## Decision log

| ID | Date | Decision | Rationale |
| --- | --- | --- | --- |
| D-01 | 2026-12-05 | v0.1.5 branch `feature/v0.1.5-privacy-compliance` cut from `v0.1.4` (`2533f41`), not from `next` | `next` holds v0.1.4 integration history; v0.1.4 tag is the released baseline |
| D-02 | 2026-12-05 | Shared context lives in `.coordination/v0.1.5/` (not shipped: `package.json#files`) | Traceable in git, reviewable in PR |
| D-03 | 2026-12-05 | No tag, publish, version bump or merge to `main` by agents; release is maintainer-dispatched (ADR 0032) | Existing release process |
| D-04 | 2026-12-05 | Implementation does not start before maintainer approves the v0.1.5 scope (after WP-03) | "No speculative functionality without approval" |

## Veto registry

| ID | Owner | Scope | Evidence | Status |
| --- | --- | --- | --- | --- |
| — | — | — | — | none raised |

## Open questions (for the maintainer)

| ID | Question |
| --- | --- |
| Q-01 | Branch: the session's default branch is `claude/peaceful-davinci-eblfvn`; work is on `feature/v0.1.5-privacy-compliance` as instructed. Confirm. |
