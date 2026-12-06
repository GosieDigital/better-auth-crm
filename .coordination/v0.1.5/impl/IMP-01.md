# IMP-01 — T-CLAIMS and T-EGRESS guards

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED (rework)** —
first submission `9146a1e` REJECTED (audit §R4.6, D-25); rework below,
resubmitted for audit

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

## Rework after audit §R4.6 (AUD-015-Q03, AUD-015-D02)

All 14 bypasses of `tests/audit/imp01-guard-bypass.test.ts` are now found.
That audit test is **inverted** in place (each case expects a finding),
and every case is also a positive fixture in the guard tests.

### T-EGRESS (Q03, cases 1–8; §R4.3 item 2)

Added rules, outside `transport.ts`:

| Rule                                                                                                                                                                                        | Cases   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| A global object (`globalThis`, `window`, `self`, `global`) may only be used as `X.<plain member>` (code or type); element access, aliases, arguments, `X.fetch` / `X.navigator` are flagged | 1, 2, 8 |
| `process.getBuiltinModule`, `process.binding`, `_linkedBinding`, `dlopen`; element access on `process`                                                                                      | 3       |
| `child_process` / `node:child_process` in any specifier form                                                                                                                                | 4       |
| `eval` and `Function` used as values (`Function` as a type passes)                                                                                                                          | 5, 6    |
| `.require(x)` on any receiver with a non-literal argument                                                                                                                                   | 7       |
| `Reflect.get` / `getOwnPropertyDescriptor` with a non-literal key (a global target is already caught by the global-object rule)                                                             | 8       |

New positive fixtures: 16 (the 8 cases and variants: `window[name]`,
global as argument, `process.binding`, `process["…"]`, bare
`child_process`, `Function(...)`, Reflect with a run-time key). New
negatives: `globalThis.crypto.getRandomValues`, `typeof
globalThis.crypto.subtle…` (type query), `fn: Function` (type), `Reflect.get`
with a literal key, `Reflect.ownKeys`, `process.env["…"]`. The repository
scan passes: `src/` uses globals only as `globalThis.crypto` outside the
transport.

### T-CLAIMS (D02, cases 9–14; §R4.3 item 3)

- **Normalisation** before matching (`normaliseClaimText`): Markdown links,
  reference links and images keep their text; HTML comment delimiters and
  tags become spaces; named, decimal and hex entities are decoded; Unicode
  spaces (U+00A0, U+2000–U+200A, U+202F, …) become spaces; U+2010–U+2015 and
  U+2212 become `-`; invisible characters (soft hyphen, zero-width) are
  removed; whitespace is collapsed and spaces around `-` are removed.
- **Setext headings** (`===` / `---` under a non-blank line) count as
  section boundaries in the allowlist span check, as do ATX headings with up
  to three leading spaces.
- **Scanned set** now also: `SECURITY.md`, `CONTRIBUTING.md`, and the
  comments (JSDoc and line/block comments, via the TypeScript scanner) of
  every `src/**/*.ts`, which ship in the `.d.ts` files. The scanned-set test
  asserts these entries.
- New fixtures: 16 split forms (link, reference link, image alt, tag, tag
  with attributes, `&nbsp;`, `&#8209;`, `&#x2013;`, U+2011, U+00A0, spaced
  en dash, em dash, minus sign, zero-width space, soft hyphen, text inside an
  HTML comment), source-comment detection (string literals are not
  comments), setext span with `===` and `---`.

### Commands run (rework)

| Command                                                                                                                                                           | Result                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `pnpm exec vitest run tests/unit/claims-guard.test.ts tests/unit/egress-guard.test.ts tests/audit/imp01-guard-bypass.test.ts`                                     | 3 files, 130 passed                                                     |
| mutation: alias `const g = globalThis` in `src/core/events.ts`; `[GDPR](…) compliant` in a JSDoc of `src/core/compose.ts`; `GDPR&nbsp;compliant` in `SECURITY.md` | each caught (2 tests failed, 3 findings); reverted                      |
| `pnpm lint`                                                                                                                                                       | 303 files, no findings                                                  |
| `pnpm typecheck`                                                                                                                                                  | pass                                                                    |
| `pnpm test`                                                                                                                                                       | 79 files; 2217 passed, 5 skipped (includes IMP-02's tests at `a275026`) |

### Remaining limitations

- Code built and run through means the AST cannot see (e.g. a dependency
  that performs egress itself) is out of reach of a source scan; `vm` and
  `worker_threads` are flagged since IMP-01b. New runtime dependencies are reviewed
  separately (there are none: the package has peer dependencies only).
- T-CLAIMS runs in `pnpm test`; "runs in CI" still needs Q-02 or a CI run on
  the branch (D02 stays open for that part).
- String literals in `src/` (error messages) are not scanned; error texts
  are fixed codes reviewed with each package.

## IMP-01b — hardening (P2, `70` §2.3, audit §R4.8)

**Scope statement.** T-EGRESS and T-CLAIMS are **regression guards, not a
sandbox**: they catch accidental egress and accidental claims, and the
deliberate obfuscations listed by the audit, in the files they scan. A
determined author can still hide behaviour from a source scan, so code review
remains part of R-10 for every change to `src/` and to the shipped documents.

| Item (`70` §2.3)                                | Change (`tests/helpers/source-guards.ts`)                                                                                                   | Fixtures (fail on the previous helper)                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `vm`, `worker_threads` in the module list       | added to `NETWORK_BUILTIN` (with `node:` prefix and subpaths)                                                                               | `node:vm`, `import("vm")`, `node:worker_threads`                                           |
| flag `data:` / `blob:` specifiers               | `INLINE_MODULE`: any string or template text starting with `data:` / `blob:`                                                                | `data:` URL in `new Worker`, `data:` import, `blob:` import (`data:` template: regression) |
| flag `process` aliases and `globalThis.process` | `process` allowed only as `process.<member>` (loaders still flagged), `typeof process` or in a type; `X.process` on a global object flagged | alias, destructuring, argument, comma expression, `globalThis.process`                     |
| drop HTML-comment content                       | `dropHtmlComments`; `findClaims` scans the text without comments **and** with comment text kept, reporting phrases from either              | `GDPR<!-- note -->compliant`; the existing "phrase inside a comment" fixture still fails   |
| handle `{@link …}`                              | `normaliseClaimText` replaces `{@link target label}`, `{@link target \| label}`, `@linkcode`, `@linkplain` by the label (else the target)   | link label, `@linkplain`, target only (bar form: regression)                               |

Not a weakening: comment text is not dropped from the scan, it is scanned in
both readings. Passing fixtures added: `typeof process`, `process` in a type,
`data:` not at the start of a string.

### Commands run (IMP-01b)

| Command                                                                                                                       | Result                                                |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| new fixtures against the previous helper (`git show HEAD:tests/helpers/source-guards.ts`)                                     | 15 fail (the items above); reverted to the new helper |
| `pnpm exec vitest run tests/unit/egress-guard.test.ts tests/unit/claims-guard.test.ts tests/audit/imp01-guard-bypass.test.ts` | 151 passed                                            |
| `pnpm lint`                                                                                                                   | 305 files, no findings                                |
| `pnpm typecheck`                                                                                                              | pass                                                  |
| `pnpm test`                                                                                                                   | 80 files; 2271 passed, 5 skipped                      |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15)                                                                     | 80 files; 2271 passed, 5 skipped                      |
