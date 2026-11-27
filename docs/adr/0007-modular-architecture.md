# 0007. Modular architecture with a static module registry

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

CRM capabilities have very different maturity and adoption. Many users want
contacts and activities but not segments. Each capability adds tables. Users
should not migrate tables they do not use, and capabilities should evolve
independently.

## Decision

- Each capability is a module in `src/modules/<name>/` that implements the
  internal `CrmModuleDefinition` contract: `id`, `status`, `requiresAnyOf`,
  `requiresPlugins`, and `schema(options)`. `endpoints` is to be added.
- Modules are listed in a **static, typed registry** (`CRM_MODULES`). There is
  no runtime registration, so the schema is deterministic.
- Modules are enabled through boolean options. Only enabled modules
  contribute tables, and relations adapt to the enabled set.
- Modules not ready for use have `status: "planned"`. Enabling one is a
  configuration error, so the API never pretends a capability exists.

## Alternatives considered

- **Separate plugins per capability** (`crmContacts()`, `crmNotes()`, …).
  This exposes dependency wiring to users and makes cross-module relations
  awkward.
- **Always create all tables.** It is simpler, but it creates unused tables
  and migrations.

## Consequences

- One `crm()` call, with dependency validation in one place.
- Enabling a module later adds tables, which requires a migration (expected).
- The module contract is internal and may change before 1.0.
