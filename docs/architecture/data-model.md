# Data model

## Ownership categories

| Category                          | Entities                                                                                                        | Owner                                      | Notes                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| **Better Auth-owned**             | `user`, `session`, `account` (auth accounts), `verification`; `organization`, `member`, … (organization plugin) | Better Auth                                | Never duplicated or altered by the CRM. Referenced by id.                                 |
| **CRM-owned**                     | `crmContact`, `crmAccount`, `crmDeal`, `crmActivity`, `crmNote`, `crmTag`                                       | this plugin                                | Prefixed with `crm` ([ADR 0010](../adr/0010-crm-model-naming-and-subject-references.md)). |
| **Relationship**                  | `crmContactTag`, `crmAccountTag`, `crmDealTag`, `crmDealContact`                                                | this plugin                                | Join tables with a compound unique index (Better Auth ≥ 1.7).                             |
| **Configuration (not persisted)** | lifecycle models, stages, transitions                                                                           | your `crm()` options                       | Rows store stage ids only ([lifecycle.md](lifecycle.md)).                                 |
| **Customizable fields**           | custom attributes                                                                                               | app-defined                                | ⏳ Storage undecided ([ADR 0008](../adr/0008-custom-attribute-storage.md)).               |
| **Event data**                    | `crmActivity.properties`                                                                                        | app-defined, or built-in for `crm.*` types | Opaque JSON. Not queryable across adapters.                                               |

## Conceptual model

```
 Better Auth                          CRM
 ───────────                          ───
 user 1 ───────────── 1 crmContact ──┬── * crmActivity / crmNote / crmContactTag
   │                         │  *    │
   │ member (org plugin)     │  └── crmDealContact ── * crmDeal ──┬── * crmActivity / crmNote / crmDealTag
   │                         │                            │ 0..1  │
 organization 1 ─────── 1 crmAccount ◀────────────────────┘       │
                                     └── * crmActivity / crmNote / crmAccountTag
 user 1 ── * crmDeal.ownerUserId, crmActivity.actorUserId, crmNote.authorUserId (set null)
```

- **Contact ↔ user is 1:1, and account ↔ organization is 1:1.** Identity
  data is never copied.
- **Deals stand alone.** They have an optional account and any number of
  contacts ([deals.md](deals.md)).
- **Subjects** (contact, account, deal) receive activities, notes and tags
  through one nullable FK per subject type. "Exactly one is set" is enforced
  by services.
- Contact ↔ account membership is **not stored**. It is Better Auth's
  `member` table.

## Current physical schema (draft; ✅ migrates on SQLite with Better Auth 1.6.0–1.8.0-beta.11)

Logical names are shown. `id` is implicit. Fields that exist only when the
related module or lifecycle model is enabled are marked †.

### `crmContact` / `crmAccount`

| Field                   | Type   | Constraints                                                                                               |
| ----------------------- | ------ | --------------------------------------------------------------------------------------------------------- |
| userId / organizationId | string | required, unique, cascade                                                                                 |
| lifecycleStage †        | string | only if `lifecycle.models.contact` / `.account` is configured. Required, indexed, default `defaultStage`. |
| createdAt / updatedAt   | date   |                                                                                                           |

`crmContact` also has the CRM-only, nullable columns `ownerUserId` (→ `user`,
set null, indexed), `jobTitle`, `phone` and `description`
([contacts.md](contacts.md#fields-crmcontact)).

### `crmDeal` (deals)

See [deals.md](deals.md#fields-crmdeal--in-schema): name, pipeline, stage,
status, amount, currency, expectedCloseDate, closedAt, description,
ownerUserId, accountId †, timestamps. Index on (pipeline, stage).

### `crmDealContact` † (deals + contacts)

dealId, contactId, role?, createdAt. Unique (dealId, contactId).

### `crmActivity` (activities)

| Field                                | Type   | Constraints                                                |
| ------------------------------------ | ------ | ---------------------------------------------------------- |
| contactId † / accountId † / dealId † | string | optional, indexed, cascade                                 |
| type                                 | string | required, indexed. `crm.*` is reserved for built-in types. |
| properties                           | json   | optional                                                   |
| occurredAt                           | date   | required, default now                                      |
| actorUserId                          | string | optional, set null                                         |
| createdAt                            | date   |                                                            |
| _indexes_                            |        | (subjectId, occurredAt) per enabled subject                |

### `crmNote` (notes)

contactId † / accountId † / dealId †, authorUserId?, content (≤ 10,000
characters), timestamps.

### Tags

`crmTag` (name, slug unique, color?). `crmContactTag` †, `crmAccountTag` †
and `crmDealTag` † each have a compound unique index.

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

## Open questions ❓

1. **Contacts without users** (leads that never signed up) are still out of
   scope.
2. **Contact auto-provisioning:** a database hook on `user.create`, or lazy
   creation on the first CRM write?
3. ~~**Owner on contacts.**~~ Contacts have `ownerUserId`. Accounts are
   decided with the Accounts API.
