# Data model

## Ownership categories

| Category                          | Entities                                                                                                        | Owner                                      | Notes                                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Better Auth-owned**             | `user`, `session`, `account` (auth accounts), `verification`; `organization`, `member`, … (organization plugin) | Better Auth                                | Never duplicated or altered by the CRM. Optionally referenced by id (nullable, set null).                                                            |
| **CRM-owned**                     | `crmContact`, `crmCompany`, `crmDeal`, `crmActivity`, `crmActivityRecord`, `crmNote`, `crmTag`, `crmSegment`    | this plugin                                | Prefixed with `crm` ([ADR 0010](../adr/0010-crm-model-naming-and-subject-references.md)).                                                            |
| **Relationship**                  | `crmContactTag`, `crmCompanyTag`, `crmDealTag`, `crmActivityRecordTag`, `crmDealContact`                        | this plugin                                | Join tables with a compound unique index (Better Auth ≥ 1.7).                                                                                        |
| **Configuration (not persisted)** | lifecycle models, stages, transitions                                                                           | your `crm()` options                       | Rows store stage ids only ([lifecycle.md](lifecycle.md)).                                                                                            |
| **Customizable fields**           | custom attributes: `crmAttributeDefinition`, `crmAttributeValue`                                                | app-defined                                | Defined at runtime, per scope ([custom-attributes.md](custom-attributes.md), [ADR 0033](../adr/0033-custom-attributes-query-model-and-segments.md)). |
| **Event data**                    | `crmActivity.properties`                                                                                        | app-defined, or built-in for `crm.*` types | Opaque JSON. Not queryable across adapters.                                                                                                          |

## Conceptual model

```
 CRM (every record carries scopeId)                          Better Auth (optional references)
 ──────────────────────────────────                          ─────────────────────────────────
 crmCompany ──┬── * crmActivity / crmNote / crmCompanyTag     user ◀── 0..1 crmContact.linkedUserId (identity link)
   ▲ 0..1  ▲ 0..1                                            user ◀──    * crmContact.ownerUserId, crmCompany.ownerUserId,
   │       └──────── * crmDeal ──┬── * crmActivity …                     crmDeal.ownerUserId (operators)
   │ companyId                   │ *                          user ◀──    * crmActivity.actorUserId, crmNote.authorUserId
 * crmContact ── crmDealContact ─┘                                       (all set null)
   └── * crmActivity / crmNote / crmContactTag               organization: not referenced (optional scope source only)

 crmActivityRecord ── 0..1 contactId / 0..1 companyId / 0..1 dealId  (each set null: the activity is kept)
                   ── 0..1 ownerUserId ──▶ user                      (set null)
```

- **CRM entities are independent** of Better Auth entities
  ([ADR 0019](../adr/0019-independent-crm-domain-and-scope.md)). A contact
  needs no user; a company needs no organization. No CRM table has a
  required foreign key to a Better Auth table, and every reference to `user`
  is nullable with `set null`.
- **Scope:** every CRM-owned record has a required, immutable `scopeId`
  (opaque string, not a foreign key). Join tables inherit the scope of both
  sides, which services keep identical ([multi-tenancy.md](multi-tenancy.md)).
- **Version:** contacts, companies, deals, activity records, notes, tags,
  attribute definitions and segments have a `version` column (`number`,
  nullable, default `0`, since 0.1.4). Every CRM write of the record
  increments it; guarded writes compare it
  ([ADR 0037](../adr/0037-record-version-counter.md)). It is omitted from
  the tables below.
- **Deals stand alone.** They have an optional company and any number of
  contacts ([deals.md](deals.md)).
- **Subjects** (contact, company, deal) receive activities, notes and tags
  through one nullable FK per subject type. "Exactly one is set" is enforced
  by services.
- **Relationships** are explicit foreign keys and join tables declared with
  `references`; their `onDelete` actions are applied by the plugin on every
  adapter ([relationships.md](relationships.md), [ADR 0021](../adr/0021-relationship-architecture.md)).
- **Contact → company is 0..1** (`crmContact.companyId`, set null), same
  scope, when the companies module is enabled. Deleting a company detaches
  its contacts and deals ([companies.md](companies.md),
  [ADR 0020](../adr/0020-companies-api-and-contact-company-relationship.md)).

## Physical schema (`0.1.0`; ✅ migrated by the test suite on SQLite with every Better Auth version in CI, and on PostgreSQL 16 and MySQL 8.4)

Logical names are shown. `id` is implicit. Fields that exist only when the
related module or lifecycle model is enabled are marked †.

### `crmContact` (contacts)

| Field                 | Type   | Constraints                                                                                               |
| --------------------- | ------ | --------------------------------------------------------------------------------------------------------- |
| scopeId               | string | required, indexed, immutable                                                                              |
| firstName / lastName  | string | optional (at least one of firstName, lastName, email — enforced by service)                               |
| email                 | string | optional, indexed, lower-cased, **not** unique                                                            |
| phone / jobTitle      | string | optional                                                                                                  |
| description           | string | optional                                                                                                  |
| lifecycleStage †      | string | only with `lifecycle.models.contact`. Required, indexed, default `defaultStage`.                          |
| ownerUserId           | string | optional, indexed, → `user` (set null). CRM operator.                                                     |
| linkedUserId          | string | optional, indexed, → `user` (set null). Identity link; ≤ 1 per user per scope (service-enforced).         |
| companyId †           | string | optional, indexed, → `crmCompany` (set null). Only with `companies: true`; same scope (service-enforced). |
| createdAt / updatedAt | date   |                                                                                                           |
| _indexes_ (≥ 1.7)     |        | (scopeId, email), (scopeId, linkedUserId) — non-unique                                                    |

See [contacts.md](contacts.md#fields-crmcontact).

### `crmCompany` (companies)

| Field                      | Type   | Constraints                                              |
| -------------------------- | ------ | -------------------------------------------------------- |
| scopeId                    | string | required, indexed, immutable                             |
| name                       | string | required                                                 |
| description                | string | optional                                                 |
| domain                     | string | optional, indexed, lower-cased host name, **not** unique |
| industry / website / phone | string | optional                                                 |
| lifecycleStage †           | string | only with `lifecycle.models.company`                     |
| ownerUserId                | string | optional, indexed, → `user` (set null). CRM operator.    |
| createdAt / updatedAt      | date   |                                                          |
| _indexes_ (≥ 1.7)          |        | (scopeId, domain) — non-unique                           |

No reference to `organization`; the companies module does not require the
organization plugin ([companies.md](companies.md)).

### `crmDeal` (deals)

See [deals.md](deals.md#fields-crmdeal--in-schema): scopeId, name, pipeline, stage,
status, amount, currency, expectedCloseDate, closedAt, description,
ownerUserId, companyId †, timestamps. Index on (pipeline, stage).

### `crmDealContact` † (deals + contacts)

dealId, contactId, role?, createdAt. Unique (dealId, contactId).

### `crmActivity` (activities: timeline entries)

| Field                                | Type   | Constraints                                                |
| ------------------------------------ | ------ | ---------------------------------------------------------- |
| scopeId                              | string | required, indexed (the subject's scope)                    |
| contactId † / companyId † / dealId † | string | optional, indexed, cascade                                 |
| type                                 | string | required, indexed. `crm.*` is reserved for built-in types. |
| properties                           | json   | optional                                                   |
| occurredAt                           | date   | required, default now                                      |
| actorUserId                          | string | optional, set null                                         |
| createdAt                            | date   |                                                            |
| _indexes_                            |        | (subjectId, occurredAt) per enabled subject                |

### `crmActivityRecord` (activities: calls, meetings, emails, tasks)

| Field                                | Type   | Constraints                                                            |
| ------------------------------------ | ------ | ---------------------------------------------------------------------- |
| scopeId                              | string | required, indexed                                                      |
| type                                 | string | required, indexed: `call` \| `meeting` \| `email` \| `task`            |
| title                                | string | required                                                               |
| description                          | string | optional                                                               |
| status                               | string | optional, indexed; tasks only: `open` \| `completed` \| `cancelled`    |
| dueAt                                | date   | optional; tasks only                                                   |
| completedAt                          | date   | optional; server-managed, set iff `status = completed`                 |
| occurredAt                           | date   | required, default now                                                  |
| ownerUserId                          | string | optional, indexed, set null                                            |
| contactId † / companyId † / dealId † | string | optional, indexed, **set null** (the activity outlives linked records) |
| createdAt / updatedAt                | date   |                                                                        |
| _indexes_                            |        | (linkId, occurredAt) per enabled subject                               |

See [activities.md](activities.md) and [ADR 0023](../adr/0023-activities-api.md).

### `crmNote` (notes)

scopeId, contactId † / companyId † / dealId † (exactly one, `cascade`),
authorUserId? (`set null`), content (≤ 10,000 characters), timestamps.
Indexes: (subjectId, createdAt) per enabled subject. See [notes.md](notes.md)
and [ADR 0030](../adr/0030-notes-api.md).

### Tags

`crmTag` (scopeId, name, slug, color?, description?, timestamps) with a
compound unique index `(scopeId, slug)`: `slug` is the normalized name
(case- and whitespace-insensitive), unique per scope, not globally (enforced
by the database on Better Auth ≥ 1.7 only; the service checks it on every
version). `crmContactTag` †, `crmCompanyTag` †, `crmDealTag` † and
`crmActivityRecordTag` † each have a compound unique index and `cascade` on
both sides. See [tags.md](tags.md).

### Custom attributes (`customAttributes: true`, 0.1.2)

`crmAttributeDefinition` (scopeId, entityType, key, label, type, options?,
timestamps) with a compound unique index `(scopeId, entityType, key)`
(enforced by the database on Better Auth ≥ 1.7 only; the service checks it on
every version). `crmAttributeValue` (scopeId, definitionId, the record's
`contactId` † / `companyId` † / `dealId` †, and one of `valueString`,
`valueNumber`, `valueBoolean`, `valueDate`) references its definition and its
record with `cascade`; `multiEnum` stores one row per selected option.
Compound indexes `(definitionId, value…)` make attribute filters indexed
queries. See [custom-attributes.md](custom-attributes.md).

### Segments (`segments: true`, 0.1.2)

`crmSegment` (scopeId, entityType, name, description?, filter, createdByUserId?,
timestamps) with an index `(scopeId, entityType)`. `filter` is the saved
[query model](query.md) filter as JSON; `createdByUserId` references the
Better Auth user (`set null`). Members are computed on read and never stored.
See [segments.md](segments.md).

### Webhooks (`webhooks: true`, 0.1.3)

- `crmWebhook` (scopeId, url, description?, events (JSON), enabled, secret
  (encrypted), previousSecret?, previousSecretExpiresAt?, secretRotatedAt?,
  createdByUserId? → user `set null`, timestamps).
- `crmOutbox` (scopeId, eventId (unique), event, payload (JSON text wrapper),
  status, attempts, availableAt, lockToken?, lastError?, timestamps), indexed
  on `(status, availableAt)`.
- `crmWebhookDelivery` (scopeId, webhookId → `crmWebhook` cascade, outboxId →
  `crmOutbox` cascade, eventId, event, status, attempts, responseStatus?,
  lastError?, nextAttemptAt?, deliveredAt?, lockToken?, timestamps), indexed
  on `(status, nextAttemptAt)`, with a unique `(webhookId, eventId)`.

The payload is stored once, in the outbox; deliveries reference it. See
[webhooks.md](webhooks.md#data-model).

## Planned, not in the schema

| Entity                                                                    | Draft types                             | Blocking question                                  |
| ------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------- |
| Custom lifecycle entities (projects, subscriptions with their own tables) | `LifecycleModelInput.entity` (reserved) | Generated schemas. Until then, use deal pipelines. |

## Resolved since the foundation

- **Custom attribute storage** is runtime definitions plus a typed value
  table, one column per type ([ADR 0008](../adr/0008-custom-attribute-storage.md)
  option B, decided in
  [ADR 0033](../adr/0033-custom-attributes-query-model-and-segments.md)).
  Shipped in 0.1.2.
- **Segment membership** is computed on every read, never stored or cached
  (ADR 0033). Shipped in 0.1.2.
- **Lifecycle history** is stored as activities
  (`crm.lifecycle.stage_changed`), not in a dedicated table.
- **Stage storage** is free strings validated against configuration. Removing
  a stage requires remapping rows ([lifecycle.md › Known limitations](lifecycle.md#known-limitations)).

## Migrating from the pre-release contact schema

The pre-release schemas (before ADRs 0019 and 0020) had `crmContact.userId`
(required, unique, cascade), the business entity under its old name
`crmAccount` (with `organizationId`, required, unique), `crmAccountTag`, and
`accountId` columns on contacts, deals, activities and notes. **The package has never been published**, so this project assumes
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
3. Rename `crmAccount` → `crmCompany`, `crmAccountTag` → `crmCompanyTag`,
   and every CRM `accountId` column → `companyId` (Better Auth's own
   `account` table is unrelated and stays as it is). In `crmCompany`: set
   `scopeId`, set `name` (e.g. from `organization.name`), drop
   `organizationId`.
4. `crmDeal`, `crmActivity`, `crmNote`, `crmTag`: set `scopeId`; drop the
   old unique index on `crmTag.slug`.

No data is lost this way; the identity link is preserved as `linkedUserId`.

## Open questions ❓

1. **Contact auto-provisioning** for applications that want a contact per
   signed-up user: an application `user.create.after` hook calling
   `crmCreateContact` with `linkedUserId` works today; a built-in option may
   follow.
2. ~~**Contact ↔ company relationship.**~~ Resolved: 0..1 `companyId` on
   contacts (ADR 0020). Secondary affiliations (a join table) remain open.
3. ~~**Owner on companies.**~~ Resolved: `crmCompany.ownerUserId`. Team/queue
   ownership remains open.
