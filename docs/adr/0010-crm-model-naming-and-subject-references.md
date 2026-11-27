# 0010. CRM model naming and subject references

- **Status:** Accepted; decision 4 superseded for contacts and accounts by [0019](0019-independent-crm-domain-and-scope.md)
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.

## Context

1. Better Auth already defines a model named `account` (linked OAuth and
   credential accounts). A CRM "Account" (a company) would collide with it.
2. Activities, notes and tag assignments belong to either a contact or an
   account.

## Decision

1. Every CRM model is prefixed with `crm`: `crmContact`, `crmAccount`,
   `crmActivity`, `crmNote`, `crmTag`, `crmContactTag`, `crmAccountTag`.
   Users can still rename tables through the `schema` option.
2. Subject references use **two nullable foreign keys** (`contactId`,
   `accountId`), not a polymorphic `subjectType` + `subjectId` pair. Each FK
   exists only when its module is enabled. The validation layer enforces
   "exactly one is set".
3. Tag assignments use **one join table per subject type**, each with a
   compound unique index.
4. CRM entities reference Better Auth entities (`user`, `organization`) and
   never copy their fields.

## Alternatives considered

- **Polymorphic references.** One column pair, but no foreign keys, no cascade
  deletes, and adapters cannot enforce integrity.
- **Adding CRM fields to `user` / `organization` through `additionalFields`.**
  No separate tables, but it pollutes the session payload, couples CRM
  lifecycle to auth tables, and does not fit 1:N data such as activities and
  notes.

## Consequences

- Referential integrity and cascades work on every SQL adapter.
- Adding a third subject type later means adding a column and a join table.
  That is acceptable, because subject types are rare.
