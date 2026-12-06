# IMP-01 — T-CLAIMS and T-EGRESS guards

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (awaiting audit)

Requirement ids: LEG-009, R-03, R-10, VETO-LEG-002 · TGAP-08, TGAP-16 ·
AUD-015-D02, RR-04. Implementation ids: TECH-101 (T-CLAIMS), TECH-102
(T-EGRESS).

## Approach

Both guards are plain unit tests in `pnpm test`. The scanners are pure
functions over file contents (`tests/helpers/source-guards.ts`), so the
fixtures need no files on disk, and the repository tests feed them the real
files.

### T-CLAIMS (legal §9.1)

- Scans `README.md`, `CHANGELOG.md`, `.changeset/*.md`, `docs/**/*.md` and
  `package.json` `description` + `keywords`. `.coordination/` and `tests/`
  are not scanned (§9.1).
- The five §9.1 patterns, verbatim, case-insensitive (`gi` flags).
- Allowlist: every file under `docs/legal/`; elsewhere only text between
  `<!-- claims-allowlist:start -->` and `<!-- claims-allowlist:end -->`.
  The test fails when a marker is unpaired, nested, shares a line with its
  partner, or a pair spans more than one section (a Markdown heading
  between the markers).
- Before matching, Markdown emphasis/code marks (`*`, `_`, `` ` ``) are
  removed and whitespace is collapsed, so `**GDPR** compliant` and a phrase
  wrapped over two lines are caught. This is stricter than a line-by-line
  grep, never looser.

### T-EGRESS (R-10, VETO-LEG-002)

- Parses every `src/**/*.ts` with the TypeScript compiler API (comments are
  ignored, string and template text are not).
- Only `src/modules/webhooks/transport.ts` may contain any of:
  - a string or template text that is a network module specifier:
    `(node:)?(http|https|http2|net|tls|dns|dgram)` with optional subpath,
    or an HTTP client package (`undici`, `axios`, `got`, `node-fetch`,
    `ky`, `ws`, `superagent`, `cross-fetch`);
  - a template literal whose text ends in `node:` (the transport's
    `` `node:${name}` `` pattern, AUD/VETO-LEG-002 note on specifier
    strings);
  - `import()` or `require()` with a non-literal specifier (could load
    anything), and `createRequire()`;
  - references to `fetch`, `WebSocket`, `XMLHttpRequest`, `EventSource`
    (bare or via `globalThis`/`window`/`self`/`global`), `navigator`
    through those, and `sendBeacon`.
- Member and declaration names (`options.fetch`, `{ fetch: … }`) are not
  references and pass.
- A positive control asserts the guard _does_ see the transport's own
  `node:${name}`, its dynamic `import()` and `globalThis.fetch`, so the
  guard cannot silently go blind.

## Files changed

| File                              | Change                                              |
| --------------------------------- | --------------------------------------------------- |
| `tests/helpers/source-guards.ts`  | new: `findClaims`, `stripAllowlisted`, `findEgress` |
| `tests/helpers/repo-files.ts`     | new: repository file walker                         |
| `tests/unit/claims-guard.test.ts` | new: T-CLAIMS repository scan + §9.1 fixtures       |
| `tests/unit/egress-guard.test.ts` | new: T-EGRESS repository scan + fixtures            |

No source (`src/`), schema, API or documentation change.

## Tests added (76)

- T-CLAIMS: scanned-set check; repository scan; the six §9.1 positive
  fixtures plus six variants (each caught, each allowed inside a marker
  pair, each allowed under `docs/legal/`); wrapped-line and emphasis cases;
  package.json keywords; five ordinary-text negatives incl. "helps you meet
  GDPR obligations" and "TLS certificate"; text after an allowlist section
  is still caught; section-spanning, unpaired, nested and same-line markers
  rejected.
- T-EGRESS: scanned-set check; repository scan; positive control on
  transport.ts; 16 positive fixtures (static/re-export/dynamic import,
  specifier in a variable, `` `node:${n}` ``, non-literal import, require,
  createRequire, `typeof import("node:http2")`, undici, fetch,
  globalThis.fetch, fetch alias, WebSocket, sendBeacon); 8 negatives
  (comments, doc comment, URL string, `"https:"`, ordinary and relative
  imports, members/options named `fetch`); bare `"http"` flagged
  (documented).

## Commands run

| Command                                                                                | Result                                                                                    |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm exec vitest run tests/unit/claims-guard.test.ts tests/unit/egress-guard.test.ts` | 2 files, 76 passed                                                                        |
| mutation: append `fetch("https://t.invalid")` to `src/core/events.ts`, run T-EGRESS    | 1 failed (`network global fetch`, line 404); reverted                                     |
| mutation: append "This plugin is GDPR compliant." to `docs/README.md`, run T-CLAIMS    | 1 failed (match "GDPR compliant"); reverted                                               |
| `pnpm lint`                                                                            | 295 files, no findings                                                                    |
| `pnpm typecheck`                                                                       | pass (tsconfig includes `tests`)                                                          |
| `pnpm test`                                                                            | 76 files; 2076 passed, 5 skipped (2081) — baseline was 74 files / 2000 passed / 5 skipped |

Database matrix: not applicable — neither guard touches a database.

## Known limitations

- T-EGRESS sees only static source. A network module reached through
  values the guard cannot see (e.g. a specifier assembled from separate
  strings that are not themselves specifiers, then passed to `import()`)
  is still caught by the non-literal `import()` rule, but code executed
  through `eval`/`new Function` is not analysed (none exists in `src`).
- A bare `"http"`/`"https"` string outside the transport is flagged even
  when it is not a specifier; write URL schemes with their colon.
- §9.1 judgment phrases ("anonymises", "processor", "DPA") stay a release
  review checklist item (§9.1), not part of this test.
- T-CLAIMS runs in `pnpm test`; it runs in CI once CI runs on the branch
  (Q-02; AUD-015-D02 says "open until T-CLAIMS runs in CI").

## Deviations

- No changeset: the package changes only tests, nothing shipped changes, so
  a release note would be empty (70 §1 asks for one per package; the
  Orchestrator may overrule and I will add one).
- Pattern scope is a superset of §9.1 only in normalisation (emphasis and
  wrapping); the patterns themselves are verbatim.
- `http2` and common HTTP client packages added to T-EGRESS beyond the
  backlog's module list (same risk class).
- D-08 limited specialist commits to `.coordination/`, `docs/legal/`,
  `tests/audit/`; this package writes under `tests/unit/` and
  `tests/helpers/` on the Orchestrator's Mission 002 assignment (D-17).
