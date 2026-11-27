# Data model

## Ownership categories

| Category                | Entities                                                                                                        | Owner                    | Notes                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------- |
| **Better Auth-owned**   | `user`, `session`, `account` (auth accounts), `verification`; `organization`, `member`, … (organization plugin) | Better Auth              | Never duplicated or altered by the CRM. The CRM references them by id.                    |
| **CRM-owned**           | `crmContact`, `crmAccount`, `crmActivity`, `crmNote`, `crmTag`                                                  | this plugin              | Prefixed with `crm` ([ADR 0010](../adr/0010-crm-model-naming-and-subject-references.md)). |
| **Relationship**        | `crmContactTag`, `crmAccountTag`                                                                                | this plugin              | Join tables with a compound unique index.                                                 |
| **Customizable fields** | custom attributes                                                                                               | this plugin, app-defined | ⏳ Storage undecided ([ADR 0008](../adr/0008-custom-attribute-storage.md)).               |
| **Event data**          | `crmActivity.properties`                                                                                        | app-defined              | Opaque JSON. Not queryable across adapters.                                               |

## Conceptual model

```
 Better Auth                          CRM
 ───────────                          ───
 user 1 ───────────── 1 crmContact ──┬── * crmActivity
   │                         │       ├── * crmNote
   │ member (org plugin)     │       └── * crmContactTag * ── 1 crmTag
   │                         │                                   │
 organization 1 ─────── 1 crmAccount ┬── * crmActivity           │
                                     ├── * crmNote               │
                                     └── * crmAccountTag * ──────┘

 user 1 ── * crmActivity.actorUserId   (who caused it; set null on delete)
 user 1 ── * crmNote.authorUserId      (who wrote it;  set null on delete)
```

- **Contact ↔ user is 1:1.** A contact is the CRM view of one Better Auth
  user. Name, email and image stay on `user` and are never copied.
- **Account ↔ organization is 1:1.** The same rule applies to organizations.
- Contact ↔ account membership is **not stored**. It is Better Auth's `member`
  table, which the CRM reads instead of duplicating.
- **Subjects.** Activities and notes belong to exactly one subject (a contact
  or an account) through two nullable foreign keys.

## Current physical schema (draft, ✅ migrates on SQLite)

Logical names are shown. Every table also has `id`, which Better Auth adds
implicitly. Fields that only exist when the related module is enabled are
marked †.

### `crmContact` (contacts)

| Field                 | Type   | Constraints                                         |
| --------------------- | ------ | --------------------------------------------------- |
| userId                | string | required, unique, → `user.id` (cascade)             |
| lifecycleStage        | string | required, indexed, default `lifecycle.defaultStage` |
| createdAt / updatedAt | date   | required, set by the plugin                         |

### `crmAccount` (accounts, requires the organization plugin)

| Field                 | Type   | Constraints                                         |
| --------------------- | ------ | --------------------------------------------------- |
| organizationId        | string | required, unique, → `organization.id` (cascade)     |
| lifecycleStage        | string | required, indexed, default `lifecycle.defaultStage` |
| createdAt / updatedAt | date   |                                                     |

### `crmActivity` (activities)

| Field       | Type   | Constraints                                          |
| ----------- | ------ | ---------------------------------------------------- |
| contactId † | string | optional, indexed, → `crmContact.id` (cascade)       |
| accountId † | string | optional, indexed, → `crmAccount.id` (cascade)       |
| type        | string | required, indexed, e.g. `feature_used`               |
| properties  | json   | optional                                             |
| occurredAt  | date   | required, default now                                |
| actorUserId | string | optional, → `user.id` (set null)                     |
| createdAt   | date   |                                                      |
| _indexes_   |        | (contactId, occurredAt) †, (accountId, occurredAt) † |

### `crmNote` (notes)

| Field                     | Type   | Constraints                           |
| ------------------------- | ------ | ------------------------------------- |
| contactId † / accountId † | string | optional, → subject (cascade)         |
| authorUserId              | string | optional, → `user.id` (set null)      |
| content                   | string | required, ≤ 10,000 chars (validation) |
| createdAt / updatedAt     | date   |                                       |

### `crmTag`, `crmContactTag` †, `crmAccountTag` † (tags)

| Table         | Fields                                   | Constraints                                      |
| ------------- | ---------------------------------------- | ------------------------------------------------ |
| crmTag        | name, slug, color?, createdAt, updatedAt | slug unique                                      |
| crmContactTag | contactId, tagId, createdAt              | unique (contactId, tagId), cascade on both sides |
| crmAccountTag | accountId, tagId, createdAt              | unique (accountId, tagId), cascade on both sides |

## Planned, not in the schema

| Entity                           | Draft types                      | Blocking question                                                                                |
| -------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------ |
| Attribute definitions and values | `CrmAttributeDefinition`         | JSON column versus typed EAV table ([ADR 0008](../adr/0008-custom-attribute-storage.md))         |
| Segment                          | `CrmSegment`, `CrmSegmentFilter` | Dynamic evaluation only, or also static membership? How do segments filter on custom attributes? |

## Open questions ❓

1. **Contacts without users.** Should leads that never signed up be
   supported? That would make `userId` nullable and require identity fields
   such as email on the contact, which conflicts with "no duplication". It is
   currently out of scope.
2. **Contact auto-provisioning.** Should a `crmContact` be created by a
   database hook on `user.create`, or lazily on first CRM write? Lazy creation
   keeps the plugin passive. A hook makes segments complete.
3. **Lifecycle history.** Should transitions be stored as activities (a
   `lifecycle.changed` type), or in a dedicated table? The leaning is
   activities.
4. **Owner/assignee.** Is a `ownerUserId` on contacts and accounts needed for
   the MVP?
5. **Stage storage.** Stages are stored as free strings, validated against
   configuration. Removing a stage from the configuration leaves orphaned
   values. A migration story is needed.
