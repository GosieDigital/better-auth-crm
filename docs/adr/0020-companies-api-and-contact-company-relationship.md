# 0020. Companies API and the contact ↔ company relationship

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

ADR 0019 made the CRM's business entity (then called "account") an
independent CRM entity (no `organizationId`, no organization plugin) but left
it schema-only and deferred the contact relationship. Implementing its API
is the next milestone. Decisions needed: the entity's **name**, the model,
how its endpoints appear in the types, how contacts relate to it, and what
deleting it does.

Naming: the entity was called "account" (as in many CRMs), stored as
`crmAccount`. Better Auth already owns the `account` model — a user's linked
sign-in methods (credential, OAuth) — and exposes it through its own API
(`listUserAccounts`, `unlinkAccount`, …) and documentation. The `crm` table
prefix avoided a _schema_ collision, but the shared word still caused
confusion in permissions (`account:read`), endpoint names, error codes,
events, docs and developer conversations.

## Decision

0. **The CRM business entity is called Company** — in types (`CrmCompany`),
   the module toggle (`companies: true`), the lifecycle key (`company`),
   endpoints (`crmCreateCompany`, `/crm/company/*`, `authClient.crm.company.*`),
   permissions (`company:*`), errors (`COMPANY_NOT_FOUND`), events
   (`company.*`), activities (`crm.company.*`), relations (`companyId`) and
   models (`crmCompany`, `crmCompanyTag`). The internal model keeps the `crm`
   prefix (ADR 0010) rather than a bare `company`: consistent with every other
   CRM model and safe against other plugins' model names. "Account" is no
   longer used for the CRM entity; it only ever refers to Better Auth's own
   model, which the CRM does not touch. There are no aliases for the old
   names: nothing was published.
1. **Model.** `crmCompany` keeps `scopeId`, `name` and the optional
   lifecycle stage, and adds `description`, `domain`, `industry`, `website`,
   `phone` and `ownerUserId`. `domain` is a normalized host name, indexed but
   **not unique**. No reference to Better Auth organizations, no workspace
   table.
2. **Endpoints** follow the contact conventions exactly: HTTP + session +
   server-resolved scope + `authorize`; `crmCreateCompany`, `crmGetCompany`,
   `crmListCompanies`, `crmUpdateCompany`, `crmDeleteCompany`; scoped lookups
   (`findCrmRecord`), scoped lists (`findCrmScopedPage`), scoped writes.
3. **Permissions** extend the existing `company` statement with `create`,
   `delete` and `assign`. `company:assign` (with `targetUserId`) guards every
   change of `ownerUserId`, mirroring `contact:assign`. No new authorization
   mechanism.
4. **Types.** Company endpoints appear in `auth.api` only with a literal
   `companies: true` (new `crm()` overloads; `CrmPlugin<M, C, Co>`), mirroring
   `contacts: false`. The client takes the same toggle:
   `crmClient<M, { companies: true }>()`.
5. **Contact ↔ company is 0..1 via `crmContact.companyId`** (nullable,
   indexed, `set null`), present only with the companies module. Setting it
   requires the contact action and `company:read` on a company of the same
   scope (`assertCrmReference`); clearing needs only the contact action.
6. **Deleting a company keeps its contacts and deals** and detaches them
   (`companyId = null`, scope-constrained), then deletes the company's own
   activities, notes and tag assignments, then the company — explicitly, in
   one transaction, independent of database `ON DELETE` support.
7. User deletion clears `crmCompany.ownerUserId` too (the `user.delete.after`
   hook, moved to `core/user-cleanup.ts`).

## Alternatives considered

- **Keep "account".** Industry-familiar, and the `crm` prefix prevents a
  table collision — but every permission, error, event and doc would keep
  saying "account" next to Better Auth's unrelated `account`. Rejected.
- **"Organization".** Collides conceptually with Better Auth's organization
  plugin, which ADR 0019 deliberately decoupled from. Rejected.
- **Bare `company` model name.** Shorter table, but breaks the `crm` prefix
  convention and could collide with other plugins or application tables.

- **Many-to-many contact ↔ company (join table).** Models people who work
  for several companies, but most CRM workflows need one primary company, and
  a join table adds a read to every "contacts of a company" query and
  check-then-insert dedupe on Better Auth 1.6. A join table can be added
  later for secondary affiliations without changing `companyId`.
- **Cascade-delete contacts with their company.** Destroys people data as a
  side effect of a company cleanup. Rejected.
- **Block company deletion while contacts exist.** Safe but unergonomic, and
  needs a count plus a race-prone check. Detaching is predictable.
- **Unique `(scopeId, domain)`.** Natural for dedupe, but many legitimate
  companies share a domain (subsidiaries, regions) and nullable compound
  unique indexes are not portable (ADR 0019). Deferred to a dedupe feature.
- **A separate `company:link`-style action for attaching contacts.** The
  existing "both sides of a relationship" rule (write on the contact, read on
  the company) already expresses it without a new action.

## Consequences

- Companies are usable with or without contacts, organizations or scopes
  configured; single-tenant and application-defined multitenancy work as for
  contacts.
- **Migration:** the rename changes table and column names
  (`crmAccount` → `crmCompany`, `crmAccountTag` → `crmCompanyTag`,
  `accountId` → `companyId` on contacts, deals, activities and notes). Better
  Auth's migrator only adds, so a development database created before this
  change keeps the old, now unused tables/columns. Nothing was published:
  **reset development databases** (or rename the tables/columns by hand).
  The new `crmCompany` columns and `crmContact.companyId` are nullable.
- On SQL databases the `set null` foreign key also clears references from
  rows of other scopes (which the API cannot create); the explicit detach
  step is scope-constrained, which only matters on adapters without foreign
  keys.
- Future work: deal ↔ company endpoints, company deduplication, parent
  companies, an optional organization mapping.
