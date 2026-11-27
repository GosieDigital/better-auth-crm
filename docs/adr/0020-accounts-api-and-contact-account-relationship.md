# 0020. Accounts API and the contact ↔ account relationship

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

ADR 0019 made accounts independent CRM entities (no `organizationId`, no
organization plugin) but left them schema-only and deferred the contact ↔
account relationship. The Accounts API is the next milestone. Decisions
needed: the account model, how account endpoints appear in the types, how
contacts relate to accounts, and what deleting an account does.

## Decision

1. **Model.** `crmAccount` keeps `scopeId`, `name` and the optional
   lifecycle stage, and adds `description`, `domain`, `industry`, `website`,
   `phone` and `ownerUserId`. `domain` is a normalized host name, indexed but
   **not unique**. No reference to Better Auth organizations, no workspace
   table.
2. **Endpoints** follow the contact conventions exactly: HTTP + session +
   server-resolved scope + `authorize`; `crmCreateAccount`, `crmGetAccount`,
   `crmListAccounts`, `crmUpdateAccount`, `crmDeleteAccount`; scoped lookups
   (`findCrmRecord`), scoped lists (`findCrmScopedPage`), scoped writes.
3. **Permissions** extend the existing `account` statement with `create`,
   `delete` and `assign`. `account:assign` (with `targetUserId`) guards every
   change of `ownerUserId`, mirroring `contact:assign`. No new authorization
   mechanism.
4. **Types.** Account endpoints appear in `auth.api` only with a literal
   `accounts: true` (new `crm()` overloads; `CrmPlugin<M, C, A>`), mirroring
   `contacts: false`. The client takes the same toggle:
   `crmClient<M, { accounts: true }>()`.
5. **Contact ↔ account is 0..1 via `crmContact.accountId`** (nullable,
   indexed, `set null`), present only with the accounts module. Setting it
   requires the contact action and `account:read` on an account of the same
   scope (`assertCrmReference`); clearing needs only the contact action.
6. **Deleting an account keeps its contacts and deals** and detaches them
   (`accountId = null`, scope-constrained), then deletes the account's own
   activities, notes and tag assignments, then the account — explicitly, in
   one transaction, independent of database `ON DELETE` support.
7. User deletion clears `crmAccount.ownerUserId` too (the `user.delete.after`
   hook, moved to `core/user-cleanup.ts`).

## Alternatives considered

- **Many-to-many contact ↔ account (join table).** Models people who work
  for several companies, but most CRM workflows need one primary company, and
  a join table adds a read to every "contacts of an account" query and
  check-then-insert dedupe on Better Auth 1.6. A join table can be added
  later for secondary affiliations without changing `accountId`.
- **Cascade-delete contacts with their account.** Destroys people data as a
  side effect of a company cleanup. Rejected.
- **Block account deletion while contacts exist.** Safe but unergonomic, and
  needs a count plus a race-prone check. Detaching is predictable.
- **Unique `(scopeId, domain)`.** Natural for dedupe, but many legitimate
  accounts share a domain (subsidiaries, regions) and nullable compound
  unique indexes are not portable (ADR 0019). Deferred to a dedupe feature.
- **A separate `account:link`-style action for attaching contacts.** The
  existing "both sides of a relationship" rule (write on the contact, read on
  the account) already expresses it without a new action.

## Consequences

- Accounts are usable with or without contacts, organizations or scopes
  configured; single-tenant and application-defined multitenancy work as for
  contacts.
- Applications enabling accounts must run their migration: `crmAccount`
  gains columns and `crmContact` gains `accountId` (all nullable). Databases
  created from the schema-only account table (`scopeId`, `name`) need no data
  migration.
- On SQL databases the `set null` foreign key also clears references from
  rows of other scopes (which the API cannot create); the explicit detach
  step is scope-constrained, which only matters on adapters without foreign
  keys.
- Future work: deal ↔ account endpoints, account deduplication, parent
  accounts, an optional organization mapping.
