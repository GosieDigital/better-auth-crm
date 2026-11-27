# 0002. The plugin is headless

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

CRM products usually ship a dashboard. Better Auth users, however, build their
own applications, each with its own design system, framework and admin
tooling. A bundled UI would pick a framework, a styling approach and a hosting
model for them.

## Decision

The package provides data, APIs and types only. It ships no UI components,
dashboard, presentation layer or hosted service, and has no external CRM
dependency.

## Alternatives considered

- **A bundled admin UI.** It would force a framework choice and add a large
  maintenance surface.
- **A separate UI package now.** It is premature before the API is stable. It
  can be revisited later as a separate package without changing this one.

## Consequences

- Users build their own CRM views. The API must be complete and well-typed
  enough to make that pleasant.
- Documentation must show data access patterns, not screenshots.
