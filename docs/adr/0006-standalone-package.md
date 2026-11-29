# 0006. Start as a standalone npm package

- **Status:** Accepted
- **Date:** 2026-11-27
- **Amended by:** [0031](0031-0-1-0-release-baseline.md): the package is
  published as `@gosiedigital/better-auth-crm`.

## Context

A monorepo (`core`, `client`, `adapters`, `ui`, …) is common for plugins of
this kind. Today there is one deliverable with two entry points (server and
client), and no second package with an independent release cycle.

## Decision

Publish a single package, `better-auth-crm`, with subpath exports `.` and
`./client`. Use no workspace tooling.

## Alternatives considered

- **A pnpm workspace with several packages.** It adds tooling, versioning and
  CI complexity with no current benefit.

## Consequences

- Simple build, release (Changesets with one package) and contributor setup.
- If a second package appears (for example a UI kit or integrations), migrate
  to a workspace then. Subpath exports keep the public import paths stable
  across that migration.
