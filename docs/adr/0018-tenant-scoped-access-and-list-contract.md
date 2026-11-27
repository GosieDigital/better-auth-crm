# 0018. Tenant-scoped record access and the list contract

- **Status:** Accepted; decisions 1–2 superseded by [0019](0019-independent-crm-domain-and-scope.md) (scope replaces the identity-derived tenant)
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.

## Context

The Contacts, Accounts and Deals APIs are about to add HTTP endpoints. ADR
0011 settled _whether_ a caller may act (deny by default, an application
policy). It left open how a policy learns _which tenant_ a record belongs to,
what an endpoint returns when access is denied for an id-addressed record,
how listing is authorized, and what the list contract is. Without one
answer, each endpoint would invent its own, and an id-only lookup would leak
data across tenants.

## Decision

1. **Tenant = the Better Auth subject a record describes**, derived from the
   stored record: contact → `userId`, account → `organizationId`, deal →
   its account's `organizationId` (none if it has no account). This is not a
   new tenancy system, and the operator-CRM model of ADR 0009 stays.
2. The policy context gains `entity` (the loaded record reference) and
   `getOrganizationMember` (a read of the organization plugin's `member`
   model), so policies can decide on real tenant data.
3. **Id-addressed records: denied looks like missing** (`404 <ENTITY>_NOT_FOUND`).
   Subject-addressed input and collection actions are authorized before any
   read (`403 FORBIDDEN`). References in writes answer `400 INVALID_REFERENCE`
   for both cases.
4. **`list` is its own action** for contact, account and deal. A list is
   authorized once for its scope (a subject or operator-wide). It is not
   filtered row by row.
5. **Lists use an opaque cursor** `{ limit ≤ 100 (default 25), cursor }` →
   `{ items, nextCursor }`. The first implementation encodes an offset over
   `adapter.findMany`. Filters are explicit per endpoint and equality-only,
   AND-ed with the server-built scope.

## Alternatives considered

- **`FORBIDDEN` for denied id-addressed records.** It is simpler, but it
  lets callers probe which ids exist.
- **Row-level policy filtering of lists.** It is precise, but it breaks page
  sizes and cursors, and it calls the policy once per row.
- **Keyset pagination now.** It needs `(createdAt, id)` tuple comparisons
  that Better Auth's `where` cannot express portably (no nested AND/OR).
  The opaque cursor keeps this open.
- **Better Auth's `requireOrgRole` / `requireResourceOwnership` middlewares.**
  They hard-code ownership and role rules and return distinguishable errors.
  The CRM keeps the application policy as the single decision point and
  reuses the same `member` lookup.
- **A tenant column on every CRM table.** This is the tenant-scoped CRM that
  ADR 0009 rules out for the MVP.

## Consequences

- Every endpoint follows [crm-api-foundation.md](../architecture/crm-api-foundation.md).
- Reading a deal under a session costs one extra account read to derive its
  tenant.
- Offset-based cursors can skip or repeat rows under concurrent writes.
  Moving to keyset pagination later is a non-breaking change.
- Records without a tenant (deals without an account) are visible only to
  policies that allow actions without a subject, which in practice means staff.
