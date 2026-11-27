# 0014. Configurable lifecycle architecture

- **Status:** Accepted (supersedes the single `lifecycle.stages` option of the foundation)
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.

## Context

CRMs differ: B2C lead funnels, B2B account health, multiple sales pipelines,
renewals, onboarding projects. The foundation had one stage list shared by
contacts and accounts, with default stage names. That hardcodes one business
model.

## Decision

- **Generic lifecycle models** under `lifecycle.models`: a key → `{ stages,
  defaultStage?, transitions?, label?, description? }`. Stages are strings or
  `{ id, label?, description?, final?, outcome?, meta? }`.
- **No default stages.** Without a model, an entity has no lifecycle column.
- **Hybrid binding by key** (the "attached to existing entities" approach,
  generalized):
  - `contact` and `account` are reserved and bind to those entities'
    `lifecycleStage`.
  - Any other key is a deal pipeline.
  - `entity` is reserved for future custom entities.
- **Configuration is the source of truth for definitions.** The database
  stores only stage ids and pipeline keys.
- **The lifecycle core is pure** (`src/core/lifecycle/`):
  - `types.ts`: configuration and inference types
  - `configuration.ts`: normalization and validation
  - `transitions.ts`: rules
  - `validation.ts`: Zod schemas

  It never touches the database. Persistence lives in each entity's module
  service.

## Alternatives considered

- **A generic `crmRecord` table with `model` + `stage` for any workflow.**
  Maximally flexible, but untyped relations, no per-entity fields, and it
  duplicates contacts, accounts and deals.
- **Lifecycle definitions stored in tables.** Editable at runtime, but it
  loses type inference, needs migrations or seeding, and has to sync config
  with data. Can be added later as an optional source.
- **Separate tables per custom model.** Requires generated schemas. Deferred
  to a future "custom entities" module.

## Consequences

- Strong typing and zero migrations for stage changes.
- Non-sales workflows are modeled as deal pipelines until custom entities
  exist.
- Renaming or removing stage ids needs data remapping (documented
  limitation).
