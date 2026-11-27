# 0012. Tooling choices

- **Status:** Accepted
- **Date:** 2026-11-27

## Decision

| Concern            | Tool                                    | Rationale                                                                                                                                                                                                   |
| ------------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package manager    | **pnpm 10** (`packageManager` pinned)   | Strict dependency resolution catches undeclared imports (for example `@better-auth/core`). Same as Better Auth.                                                                                             |
| Language           | **TypeScript 6.0**                      | Same major as Better Auth. TypeScript 7 (native port) is available, but tsdown's declaration build and the vitest typecheck still rely on the JS compiler API. Revisit later.                               |
| Build              | **tsdown** (rolldown)                   | Used by Better Auth. ESM + `.d.ts` bundling with almost no configuration. Peers and dependencies are kept external.                                                                                         |
| Lint + format      | **Biome 2**                             | One fast tool and one config. Used by Better Auth.                                                                                                                                                          |
| Tests              | **Vitest 5**                            | Unit, integration and type tests (`expectTypeOf`, `--typecheck`) in one runner. Better Auth's `getTestInstance` integrates with it.                                                                         |
| Package validation | **publint** + **@arethetypeswrong/cli** | Catches broken `exports` and type resolution before publishing.                                                                                                                                             |
| Releases           | **Changesets** + `changesets/action`    | Changelog and semver from PR-level changesets. npm provenance through OIDC.                                                                                                                                 |
| CI                 | **GitHub Actions**                      | Node 22/24 matrix, plus a Better Auth compatibility matrix (1.7.0 and latest).                                                                                                                              |
| Git hooks          | **None**                                | CI enforces every check, and `pnpm check` runs them locally. Hooks would add a dependency (husky/lefthook) and slow down commits for little gain. Revisit if contributors repeatedly push unformatted code. |

**Output format:** ESM only. Better Auth itself is ESM-first, and every
supported runtime supports ESM. CJS consumers can use `import()`.

**Node requirement:** `>=22.13` for development only (`.nvmrc`). The tests
use `node:sqlite`. The published package declares no `engines` field, because
its runtime code uses no Node APIs and must also run on Bun, Deno and edge
runtimes.

## Consequences

- Contributors need pnpm, which `corepack enable` provides.
- Tool versions track Better Auth's own choices, which reduces friction when
  reading or contributing upstream.
