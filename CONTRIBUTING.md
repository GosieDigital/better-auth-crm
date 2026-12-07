# Contributing

Thanks for your interest! The project is in its foundation phase. Please open
an issue before starting larger work, so the design can be agreed first.

## Setup

```sh
corepack enable          # provides the pinned pnpm version
nvm use                  # Node 22 (see .nvmrc)
pnpm install
pnpm check               # lint, typecheck, test, build, package checks
```

## Workflow

1. Read the [architecture overview](docs/architecture/overview.md) and the
   [module conventions](docs/architecture/module-conventions.md).
2. Architectural changes need an ADR (`docs/adr/template.md`).
3. Add tests at the right layer: unit, integration (adapter-agnostic), and
   type tests for any public type.
4. Never document behavior as available before it is implemented. Update the
   status table in the README in the same PR.
5. Add a changeset (`pnpm changeset`) if the published package changes.

## Test before commit and push

This is a mandatory gate for every change, by people and by agents. CI still
runs after every push, but it does not replace local validation.

1. Make the change locally.
2. Run the targeted tests for the change.
3. Run the complete applicable test suite (`pnpm test`).
4. Run `pnpm lint` and `pnpm typecheck`.
5. Run the content and release guards: claims, release text, data sharing
   (egress) and security: `tests/unit/claims-guard.test.ts`,
   `tests/unit/release-guard.test.ts`, `tests/unit/egress-guard.test.ts`,
   `tests/unit/webhook-security-regressions.test.ts` and
   `tests/audit/imp01-guard-bypass.test.ts`.
6. Where the change touches database behavior, run every adapter: SQLite,
   PostgreSQL, MySQL, MongoDB and the in-memory adapter
   (`CRM_TEST_ADAPTERS=sqlite,postgres,mysql,mongodb pnpm test`; the memory
   suites run in every job).
7. Review every failure. Never skip, suppress, weaken or remove a test to get
   a passing result.
8. Record the commands, results, environment and commit scope in an evidence
   file.
9. Commit only after the checks pass.
10. Check that the commit holds exactly the tested changes: a clean working
    tree, and the same tree as the one tested.
11. Get the maintainer's explicit approval before pushing.

Rules that always apply:

- The tested tree and the committed tree must match. Any change after
  validation means running the affected checks again.
- No commit is pushed unless its exact contents passed the required checks.
- A push must not include unrelated or unreviewed commits without saying so.
- Local tests do not replace independent review, and approval to push is not
  a review approval.

How much to run depends on the change:

- **Documentation only:** the documentation tests (`docs-examples`,
  `erasure-contract-docs` and the guide's own tests) and every content and
  release guard. If the change touches executable examples, migrations or
  database behavior, also run the affected tests on the affected adapters.
- **Code, schema, migration, deletion, tenant isolation or security:** the
  full suite on every adapter and the relevant integration tests.

## Code style

Biome formats and lints everything (`pnpm lint:fix`). Use no `any`, no
database-specific code, and no imports from `@better-auth/core`. Use the public
`better-auth/*` entry points instead.

Releases are manual and follow [docs/guides/releasing.md](docs/guides/releasing.md).
