# IMP-19 — T-CLAIMS guards "No migration is needed" (Legal §32.4, §35.5)

Owner: DX Engineer · Date: 2026-12-06 · Status: **submitted for review**.
Test only (`tests/unit/claims-guard.test.ts`), no changeset (D-24), no
other change to the guard.

Scope (Legal §35.5, via the Orchestrator):

- Every document T-CLAIMS scans; exact phrase, any case; the same
  normalisation as T-CLAIMS (wraps, emphasis, HTML comments). No
  `docs/legal/` exemption and no allowlist markers.
- Only path exclusion: `docs/legal/privacy-requirements-v0.1.5.md`.
- `CHANGELOG.md`: from the top to the first line that is exactly
  `## 0.1.4` (section boundary; the 0.1.3 line stays as written).
  **Fails closed:** without that line, the whole file is checked.

Fixtures: flagged in a changeset, a guide (lower case), a wrapped bold
phrase, an allowlist pair, a source comment; the five scope fixtures (0.1.5
section flagged; below `## 0.1.4` not flagged; `docs/legal/data-inventory.md`
flagged; register not flagged; CHANGELOG without `## 0.1.4` flagged); three
ordinary texts pass.

| Mutation                                   | Result (87 tests) |
| ------------------------------------------ | ----------------- |
| M1 check the whole CHANGELOG               | 3 failed          |
| M2 fail open (nothing when heading absent) | 1 failed          |
| M3 drop the register exclusion             | 2 failed          |
| M4 exempt all of `docs/legal/`             | 1 failed          |

Runs:

- Current tree: `tests/unit/claims-guard.test.ts` 87 passed.
- Throwaway worktree with `changeset version` (exit 0; `## 0.1.5` at line
  3, `## 0.1.4` at line 61): 87 passed. With the phrase injected into the
  generated 0.1.5 section (earlier draft, same boundary), the repository
  check failed on `CHANGELOG.md`. Worktree removed; nothing committed from
  it, no version bump on the branch.
- Lint 0 (1 pre-existing size warning), typecheck 0, default suite 2960
  passed / 21 skipped.

## Follow-up: two more fail-closed fixtures (Orchestrator, Legal §35.5)

Added: the phrase in a `## 0.1.5` section of a CHANGELOG without
`## 0.1.4` is flagged; a CHANGELOG with no headings at all is flagged.
`tests/unit/claims-guard.test.ts`: 89 passed. Lint 0, typecheck 0.
