# Data model

## Ownership categories

| Category                          | Entities                                                                                                        | Owner                                      | Notes                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| **Better Auth-owned**             | `user`, `session`, `account` (auth accounts), `verification`; `organization`, `member`, … (organization plugin) | Better Auth                                | Never duplicated or altered by the CRM. Optionally referenced by id (nullable, set null). |
| **CRM-owned**                     | `crmContact`, `crmAccount`, `crmDeal`, `crmActivity`, `crmNote`, `crmTag`                                       | this plugin                                | Prefixed with `crm` ([ADR 0010](../adr/0010-crm-model-naming-and-subject-references.md)). |
| **Relationship**                  | `crmContactTag`, `crmAccountTag`, `crmDealTag`, `crmDealContact`                                                | this plugin                                | Join tables with a compound unique index (Better Auth ≥ 1.7).                             |
| **Configuration (not persisted)** | lifecycle models, stages, transitions                                                                           | your `crm()` options                       | Rows store stage ids only ([lifecycle.md](lifecycle.md)).                                 |
| **Customizable fields**           | custom attributes                                                                                               | app-defined                                | ⏳ Storage undecided ([ADR 0008](../adr/0008-custom-attribute-storage.md)).               |
| **Event data**                    | `crmActivity.properties`                                                                                        | app-defined, or built-in for `crm.*` types | Opaque JSON. Not queryable across adapters.                                               |

## Conceptual model

```
 CRM (every record carries scopeId)                          Better Auth (optional references)
 ──────────────────────────────────                          ─────────────────────────────────
 crmAccount ──┬── * crmActivity / crmNote / crmAccountTag     user ◀── 0..1 crmContact.linkedUserId (identity link)
   ▲ 0..1  ▲ 0..1                                            user ◀──    * crmContact.ownerUserId, crmAccount.ownerUserId,
   │       └──────── * crmDeal ──┬── * crmActivity …                     crmDeal.ownerUserId (operators)
   │ accountId                   │ *                          user ◀──    * crmActivity.actorUserId, crmNote.authorUserId
 * crmContact ── crmDealContact ─┘                                       (all set null)
   └── * crmActivity / crmNote / crmContactTag               organization: not referenced (optional scope source only)
```

- **CRM entities are independent** of Better Auth entities
  ([ADR 0019](../adr/0019-independent-crm-domain-and-scope.md)). A contact
  needs no user; an account needs no organization. No CRM table has a
  required foreign key to a Better Auth table, and every reference to `user`
  is nullable with `set null`.
- **Scope:** every CRM-owned record has a required, immutable `scopeId`
  (opaque string, not a foreign key). Join tables inherit the scope of both
  sides, which services keep identical ([multi-tenancy.md](multi-tenancy.md)).
- **Deals stand alone.** They have an optional account and any number of
  contacts ([deals.md](deals.md)).
- **Subjects** (contact, account, deal) receive activities, notes and tags
  through one nullable FK per subject type. "Exactly one is set" is enforced
  by services.
- **Contact → account is 0..1** (`crmContact.accountId`, set null), same
  scope, when the accounts module is enabled. Deleting an account detaches
  its contacts and deals ([accounts.md](accounts.md),
  [ADR 0020](../adr/0020-accounts-api-and-contact-account-relationship.md)).

## Current physical schema (draft; ✅ migrates on SQLite with Better Auth 1.6.0, 1.6.35, 1.7.0, 1.7.28, 1.8.0-beta.11)

Logical names are shown. `id` is implicit. Fields that exist only when the
related module or lifecycle model is enabled are marked †.

### `crmContact` (contacts)

| Field                 | Type   | Constraints                                                                                              |
| --------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| scopeId               | string | required, indexed, immutable                                                                             |
| firstName / lastName  | string | optional (at least one of firstName, lastName, email — enforced by service)                              |
| email                 | string | optional, indexed, lower-cased, **not** unique                                                           |
| phone / jobTitle      | string | optional                                                                                                 |
| description           | string | optional                                                                                                 |
| lifecycleStage †      | string | only with `lifecycle.models.contact`. Required, indexed, default `defaultStage`.                         |
| ownerUserId           | string | optional, indexed, → `user` (set null). CRM operator.                                                    |
| linkedUserId          | string | optional, indexed, → `user` (set null). Identity link; ≤ 1 per user per scope (service-enforced).        |
| accountId †           | string | optional, indexed, → `crmAccount` (set null). Only with `accounts: true`; same scope (service-enforced). |
| createdAt / updatedAt | date   |                                                                                                          |
| _indexes_ (≥ 1.7)     |        | (scopeId, email), (scopeId, linkedUserId) — non-unique                                                   |

See [contacts.md](contacts.md#fields-crmcontact).

### `crmAccount` (accounts)

| Field                      | Type   | Constraints                                              |
| -------------------------- | ------ | -------------------------------------------------------- |
| scopeId                    | string | required, indexed, immutable                             |
| name                       | string | required                                                 |
| description                | string | optional                                                 |
| domain                     | string | optional, indexed, lower-cased host name, **not** unique |
| industry / website / phone | string | optional                                                 |
| lifecycleStage †           | string | only with `lifecycle.models.account`                     |
| ownerUserId                | string | optional, indexed, → `user` (set null). CRM operator.    |
| createdAt / updatedAt      | date   |                                                          |
| _indexes_ (≥ 1.7)          |        | (scopeId, domain) — non-unique                           |

No reference to `organization`; the accounts module does not require the
organization plugin ([accounts.md](accounts.md)).

### `crmDeal` (deals)

See [deals.md](deals.md#fields-crmdeal--in-schema): scopeId, name, pipeline, stage,
status, amount, currency, expectedCloseDate, closedAt, description,
ownerUserId, accountId †, timestamps. Index on (pipeline, stage).

### `crmDealContact` † (deals + contacts)

dealId, contactId, role?, createdAt. Unique (dealId, contactId).

### `crmActivity` (activities)

| Field                                | Type   | Constraints                                                |
| ------------------------------------ | ------ | ---------------------------------------------------------- |
| scopeId                              | string | required, indexed (the subject's scope)                    |
| contactId † / accountId † / dealId † | string | optional, indexed, cascade                                 |
| type                                 | string | required, indexed. `crm.*` is reserved for built-in types. |
| properties                           | json   | optional                                                   |
| occurredAt                           | date   | required, default now                                      |
| actorUserId                          | string | optional, set null                                         |
| createdAt                            | date   |                                                            |
| _indexes_                            |        | (subjectId, occurredAt) per enabled subject                |

### `crmNote` (notes)

scopeId, contactId † / accountId † / dealId †, authorUserId?, content
(≤ 10,000 characters), timestamps.

### Tags

`crmTag` (scopeId, name, slug, color?) with a compound unique index
`(scopeId, slug)`: slugs are unique per scope, not globally (enforced by the
database on Better Auth ≥ 1.7 only). `crmContactTag` †, `crmAccountTag` † and
`crmDealTag` † each have a compound unique index.

## Planned, not in the schema

| Entity                                                                    | Draft types                             | Blocking question                                                                                         |
| ------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Attribute definitions and values                                          | `CrmAttributeDefinition`                | JSON column vs typed EAV vs config-declared columns ([ADR 0008](../adr/0008-custom-attribute-storage.md)) |
| Segment                                                                   | `CrmSegment`, `CrmSegmentFilter`        | Dynamic evaluation only, or also static membership?                                                       |
| Custom lifecycle entities (projects, subscriptions with their own tables) | `LifecycleModelInput.entity` (reserved) | Generated schemas. Until then, use deal pipelines.                                                        |

## Resolved since the foundation

- **Lifecycle history** is stored as activities
  (`crm.lifecycle.stage_changed`), not in a dedicated table.
- **Stage storage** is free strings validated against configuration. Removing
  a stage requires remapping rows ([lifecycle.md › Known limitations](lifecycle.md#known-limitations)).

## Migrating from the pre-release contact schema

The pre-release schema (PR #2 before ADR 0019) had `crmContact.userId`
(required, unique, cascade) and `crmAccount.organizationId` (required,
unique). **The package has never been published**, so this project assumes
no production data exists and a **schema reset** of development databases is
the supported path: drop the `crm*` tables and run the Better Auth migration
again. This deletes all CRM rows in those databases.

Better Auth's migrator only **adds** tables and columns. Running it on a
pre-release database adds the new columns but leaves `userId` (NOT NULL,
unique) in place, so creating contacts would fail. If you must keep
pre-release data, migrate by hand, per table, before using the new version:

1. Add the new columns (run the Better Auth migration).
2. `crmContact`: set `scopeId = 'default'` (or your scope), copy
   `linkedUserId = userId`, optionally copy `firstName`/`email` from the
   linked `user` (they are now CRM data and will no longer follow the user),
   then drop `userId` and its unique index.
3. `crmAccount`: set `scopeId`, set `name` (e.g. from `organization.name`),
   drop `organizationId`.
4. `crmDeal`, `crmActivity`, `crmNote`, `crmTag`: set `scopeId`; drop the
   old unique index on `crmTag.slug`.

No data is lost this way; the identity link is preserved as `linkedUserId`.

## Open questions ❓

1. **Contact auto-provisioning** for applications that want a contact per
   signed-up user: an application `user.create.after` hook calling
   `crmCreateContact` with `linkedUserId` works today; a built-in option may
   follow.
2. ~~**Contact ↔ account relationship.**~~ Resolved: 0..1 `accountId` on
   contacts (ADR 0020). Secondary affiliations (a join table) remain open.
3. ~~**Owner on accounts.**~~ Resolved: `crmAccount.ownerUserId`. Team/queue
   ownership remains open.
