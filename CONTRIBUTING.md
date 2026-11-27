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

## Code style

Biome formats and lints everything (`pnpm lint:fix`). Use no `any`, no
database-specific code, and no imports from `@better-auth/core`. Use the public
`better-auth/*` entry points instead.

Releases are manual and follow [docs/guides/releasing.md](docs/guides/releasing.md).
