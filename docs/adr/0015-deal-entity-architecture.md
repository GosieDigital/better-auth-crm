# 0015. Deal entity architecture

- **Status:** Accepted (partially supersedes [0009](0009-mvp-scope.md): deals are now in scope)
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.

## Context

Deals must be first-class, without assuming a company, a single contact, or a
fixed pipeline.

## Decision

- `crmDeal` is a standalone table. It has `pipeline` + `stage` (lifecycle),
  a derived `status`, an integer `amount` in minor units, a `currency`
  (ISO 4217), `expectedCloseDate`, `closedAt`, `description`, `ownerUserId`,
  and an optional `accountId` (set null).
- Contacts relate many-to-many through `crmDealContact (dealId, contactId,
  role?)`.
- Deals are a **subject** like contacts and accounts. `dealId` is added to
  activities and notes, and `crmDealTag` is added, when deals are enabled.
  This extends ADR 0010's "one FK per subject type" pattern.
- `status` is denormalized from the stage's `outcome` for portable
  filtering.
- The first endpoints are **server-only** (create, move stage), to validate
  the architecture end to end. HTTP and CRUD endpoints follow. _(Superseded
  by [ADR 0022](0022-deals-http-api.md): the deal endpoints are HTTP
  endpoints with session, scope and policy; the server-only variants were
  replaced.)_

## Alternatives considered

- **Deals as tagged activities or notes.** No lifecycle and no fields.
- **A required account.** Breaks B2C and self-serve use.
- **Floating-point or string amounts.** Precision problems, or values that
  are not numerically comparable through adapter `where`.

## Consequences

- Three subject FKs on activities and notes. The "exactly one" rule is
  enforced in services.
- Account deletion keeps deal history.
