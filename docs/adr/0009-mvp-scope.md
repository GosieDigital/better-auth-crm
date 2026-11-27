# 0009. MVP scope and explicit non-goals

- **Status:** Partially superseded by [0015](0015-deal-entity-architecture.md) and [0019](0019-independent-crm-domain-and-scope.md) (CRM scope)
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.

## Decision

**In the MVP (0.1):** contacts, accounts, lifecycle stages, activities
(including server-only tracking), notes, tags, authorization policy, typed
events (in-process), client plugin, and documentation.

**Explicitly not in the MVP:**

| Non-goal                                                | Why                                                                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| UI, dashboard, components                               | ADR 0002                                                                                                          |
| Tenant-scoped CRMs (each organization runs its own CRM) | Different product. It would need scope columns everywhere ([multi-tenancy.md](../architecture/multi-tenancy.md)). |
| Contacts without a Better Auth user (anonymous leads)   | Conflicts with "no identity duplication". Revisit after 0.1.                                                      |
| Deals / pipelines / opportunities                       | A large domain of its own. It may become a module later.                                                          |
| Email sending, sequences, campaigns                     | Outside a customer-relationship _data_ layer                                                                      |
| Webhooks with delivery guarantees, automations          | Need an outbox design (extensibility.md)                                                                          |
| External CRM sync (HubSpot, Salesforce, …)              | Integrations are built on events later                                                                            |
| Import/export tooling                                   | After the schema freezes                                                                                          |
| Analytics / reporting aggregates                        | Not portable across adapters. Apps can query their own database.                                                  |
| Segments and custom attributes                          | Planned **after** the MVP core, pending ADR 0008                                                                  |

## Consequences

Scope requests outside this list need a new ADR.
