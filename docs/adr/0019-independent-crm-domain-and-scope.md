# 0019. Independent CRM domain: contacts are not users, scope is not identity

- **Status:** Accepted
- **Date:** 2026-11-27

> **Terminology:** the CRM business entity this ADR calls "account" (`crmAccount`, `accountId`, `account:*`) is named **company** (`crmCompany`, `companyId`, `company:*`) since [ADR 0020](0020-companies-api-and-contact-company-relationship.md). The decision itself is unchanged. Mentions of Better Auth's own `account` model are unaffected.
- **Supersedes:** [0009](0009-mvp-scope.md) (the "tenant-scoped CRM is out of
  scope" non-goal), [0010](0010-crm-model-naming-and-subject-references.md)
  decision 4 for contacts and accounts, and
  [0018](0018-tenant-scoped-access-and-list-contract.md) decisions 1–2
  ("tenant = the Better Auth subject", `subject` in the policy context).
  The rest of those ADRs stays in force.

## Context

The goal of this package is a headless, database-agnostic CRM engine that
developers use to build CRM products of their own. The first implementation
modeled the CRM as an _operator CRM over the application's own users_:

- `crmContact.userId` was **required, unique and cascaded** from `user.id`.
  A contact could not exist without a registered Better Auth user, and
  deleting the user deleted the CRM data.
- `crmAccount.organizationId` was required and unique: an account _was_ a
  Better Auth organization, and the accounts module required the
  `organization` plugin.
- The "tenant" of a record was the Better Auth identity it described
  (`{ userId }` / `{ organizationId }`), passed to policies as `subject`, and
  helpers such as `findCrmSubjectRecord` addressed records by identity.

This conflated four distinct concepts — CRM identity (who the contact is),
authentication identity (who can log in), ownership (which operator is
responsible) and isolation scope (which CRM a record belongs to). It made
the most basic CRM use case impossible: tracking a lead who never signed up.
It also tied every future entity (accounts, deals, activities) to the shape
of Better Auth's tables. Since nothing has been released (the package is not
published, PR #1 and PR #2 are unmerged), this is the moment to correct it.

## Decision

1. **CRM entities are independent of Better Auth entities.**
   - A **contact** is a person the CRM tracks. It has its own `firstName`,
     `lastName`, `email`, `phone`, `jobTitle`, `description`. At least a name
     or an email is required. A display name is derived
     (`crmContactDisplayName`), not stored.
   - An **account** is a company / business entity with its own `name`. It
     does not reference `organization` and the accounts module no longer
     requires the organization plugin. (Schema only; no API yet.)
   - **Activities** reference CRM records; `actorUserId` is the
     authenticated CRM operator who caused the change (or `null` for trusted
     calls), never the contact.
2. **Better Auth identity linking is optional and explicit.** A contact may
   carry `linkedUserId` → `user.id`:
   - nullable, `set null` on user deletion, never copied data;
   - at most one contact per user **per scope**, enforced by the service;
   - set on create (with the `contact:link` action) or through dedicated
     `crmLinkContactUser` / `crmUnlinkContactUser` endpoints — never through
     `crmUpdateContact` (no mass assignment);
   - relinking to a different user requires an explicit unlink.

   Linking is a separate action because self-service policies key off it
   ("a user may read the contact linked to them"): granting the link is
   granting access.
3. **Ownership is assignment, not identity.** `ownerUserId` stays a Better
   Auth user reference because CRM operators authenticate through Better
   Auth. It is distinct from `linkedUserId`, guarded by `contact:assign`, and
   assigning never links.
4. **CRM scope is a CRM-native, application-defined boundary.** Every
   CRM-owned record (contact, account, deal, activity, note, tag) has a
   required, immutable `scopeId` — an opaque string, not a foreign key. The
   plugin owns no workspace table.
   - The scope of an HTTP request is resolved **server-side** by
     `scope.resolve({ session, headers, getOrganizationMember })`. It never
     sees the request body or query. `null` → `403 SCOPE_NOT_RESOLVED`.
   - Without a `scope` option the plugin runs in **single-scope mode**: every
     record is in `"default"`.
   - `crmOrganizationScope()` is an optional adapter that resolves the
     session's active Better Auth organization (re-checking membership).
     It is one scope source, not the tenant model.
   - Trusted server-only calls pass `scopeId` explicitly: optional in
     single-scope mode (must be `"default"`), required otherwise.
5. **The access layer enforces scope structurally.** Every record lookup
   adds `scopeId = <resolved scope>` to its `where`; records of other scopes
   are never loaded and therefore indistinguishable from missing ids. List
   queries AND the scope with explicit filters. Relationship checks require
   both records in the same scope. The policy receives `scope`, `entity`
   (with `scopeId`, `ownerUserId`, `linkedUserId`) and, for `contact:assign`
   / `contact:link`, `targetUserId`. `subject`, `CrmSubjectRef`,
   `findCrmSubjectRecord`, `crmSubjectSchema` and `INVALID_SUBJECT` are
   removed.
6. **Better Auth user deletion never destroys CRM data.** All user
   references from contacts are `set null`. Because not every adapter
   enforces foreign keys, the plugin registers a `user.delete.after` database
   hook that clears `linkedUserId` / `ownerUserId` on contacts portably.

## Alternatives considered

Scope architecture (decision 4):

| Option                                                          | Isolation                        | Portability                     | DX                                                                       | Better Auth fit                      | Integrity                                    | Migration                          | Verdict                                                                     |
| --------------------------------------------------------------- | -------------------------------- | ------------------------------- | ------------------------------------------------------------------------ | ------------------------------------ | -------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| **A. Dedicated `crmWorkspace` table** (+ membership)            | strong                           | fine                            | heavy: the plugin must own workspace CRUD, membership, invites and roles | duplicates the `organization` plugin | FK from every record                         | new table + FKs                    | Rejected: turns the plugin into a tenant-management product.                |
| **B. Application-provided opaque scope id**, no table           | strong, if enforced in one place | best: one string column + index | light; single-tenant needs no config                                     | neutral                              | no FK (scope existence is the app's concern) | one column per table               | **Chosen core.**                                                            |
| **C. Better Auth organization = scope** (mandatory)             | strong                           | fine                            | easy for org-based SaaS                                                  | native                               | FK possible                                  | requires the org plugin everywhere | Rejected as _the_ model: excludes single-tenant, agency and team use cases. |
| **D. Hybrid: CRM-native scope + optional organization mapping** | strong                           | as B                            | as B, plus a one-line org integration                                    | optional                             | as B                                         | as B                               | **Chosen**, implemented as B + `crmOrganizationScope()`.                    |
| Status quo: scope = Better Auth user/org (`subject`)            | per identity only                | fine                            | confusing                                                                | tight                                | forced 1:1 FKs                               | none                               | Rejected: the problem this ADR fixes.                                       |

Identity linking (decision 2):

- **Nullable field on create/update** like any other field: simplest, but
  makes a privilege-relevant change a side effect of a profile edit (mass
  assignment risk). Rejected for update; kept for create behind
  `contact:link`.
- **Separate `crmContactIdentity` link table**: allows many identities per
  contact, but no current use case needs it and it adds a join to every
  self-service lookup. The field can be migrated to a table later if needed.
- **Compound unique index `(scopeId, linkedUserId)`**: rejected because SQL
  Server (and MongoDB unique indexes) treat `NULL`s as equal, which would
  allow only one unlinked contact per scope. Uniqueness is enforced by the
  service; a non-unique index supports the lookup.

Accounts (decision 1): an optional `linkedOrganizationId` mapping was
deferred until the Accounts API needs it; adding a nullable column later is
non-breaking. The contact ↔ account relationship (primary `accountId` vs. a
join table) is likewise decided with the Accounts API.

## Consequences

- Contacts can be created, read, listed, updated and deleted without any
  Better Auth user. Applications that _want_ the old behavior link the
  contact on creation (for example in a `user.create.after` hook).
- Multi-tenant applications get structural isolation from one resolver; the
  same code runs single-tenant with no configuration.
- **Breaking (pre-release) changes:** `crmContact.userId` → `linkedUserId`
  (optional); new required `scopeId` on CRM tables; `crmAccount.organizationId`
  removed, `name` added; tag `slug` unique per scope instead of globally;
  `crmGetContact({ userId })` → `({ linkedUserId })`; policy `subject` →
  `scope` / `entity` / `targetUserId`; `contact.deleted` payload
  `{ contactId, userId }` → `{ contactId, scopeId }`; `CONTACT_ALREADY_EXISTS`
  and `INVALID_SUBJECT` removed; deal server endpoints accept `scopeId`.
- **Migration:** nothing was published, so a schema reset of development
  databases is the documented path. Better Auth's migrator only adds
  tables/columns; it does not drop `crmContact.userId` or the old unique
  index, so a database created from the pre-release schema must be reset
  or migrated by hand (see [data-model.md](../architecture/data-model.md#migrating-from-the-pre-release-contact-schema)).
- **Security:** the resolver is a new trust boundary. A resolver that reads a
  client-selected scope without verifying it would expose that scope; the
  docs require verification and the tests cover header-selected scopes. The
  `contact:link` action must not be granted for existing contacts to
  ordinary users, or they could claim someone else's record.
- Race conditions: "one linked contact per user per scope" and tag-slug
  uniqueness on Better Auth 1.6 are check-then-insert. Concurrent requests can
  produce duplicates; this is documented.
- Future extension points: an optional organization mapping on accounts,
  team/queue ownership in addition to `ownerUserId`, scope-level settings,
  and a migration helper if the package is ever released with data.

## Addendum (same PR, before release): explicit operating models

A review of the scope mechanism confirmed the three operating models —
single-tenant (no `scope`), multi-tenant with an application-defined
resolver, and the optional organization resolver — and kept the API. Targeted
hardening only:

- The default `"default"` scope is documented as a **single-tenant** shared
  data context, explicitly not an isolation mechanism between customers.
- Lists go through `findCrmScopedPage`, which always prepends the scope
  (endpoints can no longer forget it) and refuses foreign-scope rows; the deal
  stage update repeats the scope in its `where`.
- `CrmScopeOptions.requiresPlugins`: `crmOrganizationScope()` declares
  `["organization"]`, so a missing organization plugin fails at
  initialization instead of denying every request. Custom resolvers need no
  plugin. A non-function `scope.resolve` is a configuration error.
