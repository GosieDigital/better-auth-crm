# 0008. Custom attribute storage

- **Status:** Superseded by [ADR 0033](0033-custom-attributes-query-model-and-segments.md): option B, runtime definitions (the options analysis below still holds)
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.

## Context

Applications need their own typed fields on contacts and accounts (plan,
MRR, industry, …). These fields must be filterable by segments. Better Auth's
adapter abstraction can filter on columns, but not inside JSON. Users can
already add static columns through the `schema` option, or through Better
Auth `additionalFields` on users and organizations.

## Options

| Option                                                                                                                          | Querying                     | Typing                   | Schema changes per attribute | Adapter portability |
| ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------ | ---------------------------- | ------------------- |
| A. `attributes` JSON column on contact/account                                                                                  | ❌ not via adapter `where`   | definitions in app layer | none                         | ✅                  |
| B. Typed EAV table `crmAttributeValue(definitionId, contactId?, accountId?, valueString, valueNumber, valueBoolean, valueDate)` | ✅ per attribute via `where` | definitions table        | none                         | ✅                  |
| C. Config-declared attributes become real columns through the plugin schema                                                     | ✅ best                      | ✅ fully inferred        | migration per change         | ✅                  |
| D. Hybrid: C for static attributes, B for runtime-defined ones                                                                  | ✅                           | ✅ / partial             | mixed                        | ✅                  |

## Leaning

**D**, starting with **C** in the MVP. Attributes declared in `crm()` options
are added to `crmContact` / `crmAccount` as schema fields, with full type
inference and native filtering. Runtime-defined attributes (B) follow if there
is demand.

## Open questions

- How do C-style attributes coexist with user `schema` overrides?
- Does B need multi-value support?
- Segment queries over B need one adapter query per condition, plus an
  intersection in memory or several round-trips. What does that cost at scale?

## Consequences

Until this ADR is accepted, the `customAttributes` module is `planned`. It
contributes no schema, and enabling it throws.
