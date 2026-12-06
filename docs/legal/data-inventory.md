# Data inventory

What the CRM plugin stores, which of it can be personal data, and what
happens to it when a contact or a Better Auth user is deleted. It covers
every table of the plugin schema with every module enabled. Better Auth's
own tables (users, sessions, accounts) and your application's tables are
not covered. Tables and fields are listed under their default names; if you
rename them with the plugin's `schema` option (`modelName`, `fields`), the
same entries apply under your names. A unit test
(`tests/unit/data-inventory.test.ts`) fails when a schema field is missing
from this document, or when this document lists a field that no longer
exists.

This is a technical description for the people who deploy the plugin. It is
not legal advice, and it makes no statement about whether a deployment meets
any law: that depends on what you store, why, and how you run it.

Applies to version 0.1.5.

## Categories

| Code   | Category               | Meaning                                                                                                                              |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **DI** | Direct identifier      | Identifies a person on its own: a name, an e-mail address, a phone number.                                                           |
| **CD** | Contact data           | A way to reach a person: e-mail, phone, the website of a sole trader.                                                                |
| **FT** | Free text              | Text or JSON written by operators or by your application. It can hold anything, including sensitive data such as health information. |
| **PR** | Pseudonymous reference | An id that points to a person only through another table: a Better Auth user id or a contact id.                                     |
| **—**  | None                   | Technical data: ids of records that are not people, status, counters, timestamps.                                                    |

Timestamps and technical fields of a row about a person are personal data
together with that row.

The columns of the tables below:

- **On contact delete**: the effect of `crmDeleteContact` or
  `crmEraseContact` on the field, for rows about the deleted contact.
- **On user delete**: the effect of deleting the Better Auth user the field
  points to. The plugin's `user.delete.after` hook sets every CRM reference
  to that user to `null`, in every scope. It does not delete CRM data, and
  it does not look inside JSON columns.

Nothing happens to CRM rows when your application removes a tenant,
workspace or organization: the plugin has no tenant table and no purge
call.

## Common fields

These fields appear in most tables and are not repeated below.

| Field       | Category | Meaning                                                                      |
| ----------- | -------- | ---------------------------------------------------------------------------- |
| `id`        | —        | Primary key.                                                                 |
| `scopeId`   | —        | The CRM scope (tenant) of the row, an opaque string chosen by your resolver. |
| `version`   | —        | Optimistic-concurrency counter.                                              |
| `createdAt` | —        | Creation time.                                                               |
| `updatedAt` | —        | Time of the last change.                                                     |

## Contacts

### `crmContact`

A person. Deleted by `crmDeleteContact` and `crmEraseContact`.

| Field            | Category                                      | On contact delete | On user delete                                       |
| ---------------- | --------------------------------------------- | ----------------- | ---------------------------------------------------- |
| `firstName`      | DI                                            | row deleted       | kept                                                 |
| `lastName`       | DI                                            | row deleted       | kept                                                 |
| `email`          | DI, CD                                        | row deleted       | kept                                                 |
| `phone`          | DI, CD                                        | row deleted       | kept                                                 |
| `jobTitle`       | DI (in context)                               | row deleted       | kept                                                 |
| `description`    | FT                                            | row deleted       | kept                                                 |
| `lifecycleStage` | —                                             | row deleted       | kept                                                 |
| `ownerUserId`    | PR (the operator responsible for the contact) | row deleted       | set to `null`                                        |
| `linkedUserId`   | PR (the contact's own Better Auth account)    | row deleted       | set to `null`; the contact and its data are **kept** |
| `companyId`      | —                                             | row deleted       | —                                                    |

Deleting the Better Auth account of a person who is also a contact does not
delete the contact.

## Companies

### `crmCompany`

| Field            | Category                                                                   | On contact delete | On user delete |
| ---------------- | -------------------------------------------------------------------------- | ----------------- | -------------- |
| `name`           | — (identifies a person for a sole trader, or a firm named after its owner) | kept              | kept           |
| `description`    | FT                                                                         | kept              | kept           |
| `domain`         | — (identifies a person for a sole trader, or a firm named after its owner) | kept              | kept           |
| `industry`       | —                                                                          | kept              | kept           |
| `website`        | — (identifies a person for a sole trader, or a firm named after its owner) | kept              | kept           |
| `phone`          | CD (can be a person's number)                                              | kept              | kept           |
| `lifecycleStage` | —                                                                          | kept              | kept           |
| `ownerUserId`    | PR                                                                         | kept              | set to `null`  |

A contact's `companyId` is cleared when its company is deleted.

## Deals

### `crmDeal`

| Field               | Category                                                    | On contact delete | On user delete |
| ------------------- | ----------------------------------------------------------- | ----------------- | -------------- |
| `name`              | FT (often names a person or a company)                      | kept              | kept           |
| `pipeline`          | —                                                           | kept              | kept           |
| `stage`             | —                                                           | kept              | kept           |
| `status`            | —                                                           | kept              | kept           |
| `amount`            | — (financial; linked to people through the deal's contacts) | kept              | kept           |
| `currency`          | —                                                           | kept              | kept           |
| `expectedCloseDate` | —                                                           | kept              | kept           |
| `closedAt`          | —                                                           | kept              | kept           |
| `description`       | FT                                                          | kept              | kept           |
| `ownerUserId`       | PR                                                          | kept              | set to `null`  |
| `companyId`         | —                                                           | kept              | —              |

### `crmDealContact`

Links a deal to a contact.

| Field       | Category   | On contact delete | On user delete |
| ----------- | ---------- | ----------------- | -------------- |
| `dealId`    | —          | row deleted       | —              |
| `contactId` | PR         | row deleted       | —              |
| `role`      | FT (short) | row deleted       | —              |

## Activities

### `crmActivity`

The timeline: entries the CRM writes itself (`crm.contact.updated`,
`crm.deal.won`, …) and entries your server code writes with
`crmTrackActivity`. Entries are never changed, and the plugin never deletes
old ones.

| Field         | Category                                                                                                                         | On contact delete                                                                       | On user delete               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------- |
| `contactId`   | PR                                                                                                                               | the contact's own entries are deleted                                                   | —                            |
| `companyId`   | —                                                                                                                                | kept                                                                                    | —                            |
| `dealId`      | —                                                                                                                                | kept                                                                                    | —                            |
| `type`        | —                                                                                                                                | as the entry                                                                            | —                            |
| `properties`  | CRM entries: PR (user ids, contact ids, changed field **names**, never their values). Tracked entries: FT, any JSON up to 16 KiB | as the entry; a **deal's** entries keep the `contactId` of a linked or unlinked contact | user ids inside are **kept** |
| `occurredAt`  | —                                                                                                                                | as the entry                                                                            | —                            |
| `actorUserId` | PR                                                                                                                               | as the entry                                                                            | set to `null`                |

### `crmActivityRecord`

Calls, meetings, e-mails and tasks written by operators.

| Field         | Category | On contact delete                                                                                         | On user delete |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------- | -------------- |
| `type`        | —        | kept                                                                                                      | kept           |
| `title`       | FT       | **kept** by `crmDeleteContact`; `crmEraseContact`: see below                                              | kept           |
| `description` | FT       | **kept** by `crmDeleteContact`; `crmEraseContact`: see below                                              | kept           |
| `status`      | —        | kept                                                                                                      | kept           |
| `dueAt`       | —        | kept                                                                                                      | kept           |
| `completedAt` | —        | kept                                                                                                      | kept           |
| `occurredAt`  | —        | kept                                                                                                      | kept           |
| `ownerUserId` | PR       | kept                                                                                                      | set to `null`  |
| `contactId`   | PR       | set to `null` by `crmDeleteContact`: the record and its text stay, unlinked; `crmEraseContact`: see below | —              |
| `companyId`   | —        | kept                                                                                                      | —              |
| `dealId`      | —        | kept                                                                                                      | —              |

`crmEraseContact` (server-only) handles the records of a contact that
still exists by its `activityRecords` option. With `"erase"`, the default, a
record linked only to the contact is deleted, and a record also linked to a
company or deal keeps that link while its `title` becomes `"[erased]"`, its
`description` becomes `null` and its `contactId` is cleared. With `"keep"`,
the records stay as `crmDeleteContact` leaves them; that is a retention
exception you must justify (GDPR Art. 17(3)(b) or (e)), not an erasure of
the text. Records of a contact that is already deleted are no longer linked
to it, so no later call finds them: find and edit them yourself.

## Notes

### `crmNote`

| Field          | Category | On contact delete               | On user delete |
| -------------- | -------- | ------------------------------- | -------------- |
| `contactId`    | PR       | the contact's notes are deleted | —              |
| `companyId`    | —        | kept                            | —              |
| `dealId`       | —        | kept                            | —              |
| `authorUserId` | PR       | as the note                     | set to `null`  |
| `content`      | FT       | as the note                     | kept           |

Notes on a company or a deal can mention a person; they are not deleted
with a contact.

## Tags

Tags are labels. Do not put personal data in tag names.

### `crmTag`

| Field         | Category              | On contact delete | On user delete |
| ------------- | --------------------- | ----------------- | -------------- |
| `name`        | — (by convention)     | kept              | —              |
| `slug`        | — (by convention)     | kept              | —              |
| `color`       | —                     | kept              | —              |
| `description` | — (by convention; FT) | kept              | —              |

### `crmContactTag`

| Field       | Category | On contact delete | On user delete |
| ----------- | -------- | ----------------- | -------------- |
| `contactId` | PR       | row deleted       | —              |
| `tagId`     | —        | row deleted       | —              |

### `crmCompanyTag`

| Field       | Category | On contact delete | On user delete |
| ----------- | -------- | ----------------- | -------------- |
| `companyId` | —        | kept              | —              |
| `tagId`     | —        | kept              | —              |

### `crmDealTag`

| Field    | Category | On contact delete | On user delete |
| -------- | -------- | ----------------- | -------------- |
| `dealId` | —        | kept              | —              |
| `tagId`  | —        | kept              | —              |

### `crmActivityRecordTag`

| Field        | Category | On contact delete | On user delete |
| ------------ | -------- | ----------------- | -------------- |
| `activityId` | —        | kept              | —              |
| `tagId`      | —        | kept              | —              |

## Custom attributes

### `crmAttributeDefinition`

The fields your application defines. Not data about a person.

| Field        | Category | On contact delete | On user delete |
| ------------ | -------- | ----------------- | -------------- |
| `entityType` | —        | kept              | —              |
| `key`        | —        | kept              | —              |
| `label`      | —        | kept              | —              |
| `type`       | —        | kept              | —              |
| `options`    | —        | kept              | —              |

### `crmAttributeValue`

The values of those fields. They can hold any kind of data, including
special categories, depending on what your application defines.

| Field          | Category                                                                                             | On contact delete            | On user delete |
| -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------- | -------------- |
| `definitionId` | —                                                                                                    | as the value                 | —              |
| `contactId`    | PR                                                                                                   | the contact's values deleted | —              |
| `companyId`    | —                                                                                                    | kept                         | —              |
| `dealId`       | —                                                                                                    | kept                         | —              |
| `valueString`  | FT (any data, including direct identifiers or sensitive data, depending on the attribute definition) | as the value                 | kept           |
| `valueNumber`  | FT (any data, including direct identifiers or sensitive data, depending on the attribute definition) | as the value                 | kept           |
| `valueBoolean` | FT (any data, including direct identifiers or sensitive data, depending on the attribute definition) | as the value                 | kept           |
| `valueDate`    | FT (any data, including direct identifiers or sensitive data, depending on the attribute definition) | as the value                 | kept           |

## Segments

### `crmSegment`

| Field             | Category                                                                         | On contact delete | On user delete |
| ----------------- | -------------------------------------------------------------------------------- | ----------------- | -------------- |
| `entityType`      | —                                                                                | kept              | kept           |
| `name`            | FT                                                                               | kept              | kept           |
| `description`     | FT                                                                               | kept              | kept           |
| `filter`          | FT; can contain literal values such as an e-mail address, a name or a contact id | **kept**          | kept           |
| `createdByUserId` | PR                                                                               | kept              | set to `null`  |

Filter by ids, tags or attributes instead of by a person's e-mail or name
where you can. A segment that names a person must be edited or deleted
separately.

## Webhooks

### `crmWebhook`

A receiver configured by an operator.

| Field                     | Category                                | On contact delete | On user delete |
| ------------------------- | --------------------------------------- | ----------------- | -------------- |
| `url`                     | — (the address of the receiving system) | —                 | —              |
| `description`             | FT                                      | —                 | —              |
| `events`                  | —                                       | —                 | —              |
| `enabled`                 | —                                       | —                 | —              |
| `secret`                  | — (signing secret, stored encrypted)    | —                 | —              |
| `previousSecret`          | — (signing secret, stored encrypted)    | —                 | —              |
| `previousSecretExpiresAt` | —                                       | —                 | —              |
| `secretRotatedAt`         | —                                       | —                 | —              |
| `createdByUserId`         | PR                                      | —                 | set to `null`  |

### `crmOutbox`

One stored event per row, waiting for delivery or kept for retries and
inspection. An event is stored only if an enabled webhook of its scope
subscribes to it.

| Field         | Category                                                    | On contact delete                                                                                                                     | On user delete               |
| ------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `eventId`     | —                                                           | kept                                                                                                                                  | —                            |
| `event`       | —                                                           | kept                                                                                                                                  | —                            |
| `payload`     | a copy of the event: DI, CD, FT, PR (see "Event payloads")  | events **about the contact** are replaced by `{ "erased": true, "subject": { "type": "contact", "id": "…" } }`; other events are kept | user ids inside are **kept** |
| `status`      | —                                                           | events about the contact that were not yet fanned out are closed                                                                      | —                            |
| `attempts`    | —                                                           | kept                                                                                                                                  | —                            |
| `availableAt` | —                                                           | kept                                                                                                                                  | —                            |
| `lockToken`   | —                                                           | replaced, so a dispatcher holding the event cannot finish                                                                             | —                            |
| `lastError`   | — (a fixed text, never a database message or response body) | `"subject erased"` on closed events                                                                                                   | —                            |

### `crmWebhookDelivery`

One row per event and receiver.

| Field            | Category                                                      | On contact delete                                        | On user delete |
| ---------------- | ------------------------------------------------------------- | -------------------------------------------------------- | -------------- |
| `webhookId`      | —                                                             | kept                                                     | —              |
| `outboxId`       | —                                                             | kept                                                     | —              |
| `eventId`        | —                                                             | kept                                                     | —              |
| `event`          | —                                                             | kept                                                     | —              |
| `status`         | —                                                             | deliveries not yet made are canceled; done ones are kept | —              |
| `attempts`       | —                                                             | kept                                                     | —              |
| `responseStatus` | —                                                             | kept                                                     | —              |
| `lastError`      | — (a fixed text: `HTTP 500`, a timeout, a network error code) | `"subject erased"` on canceled deliveries                | —              |
| `nextAttemptAt`  | —                                                             | cleared on canceled deliveries                           | —              |
| `deliveredAt`    | —                                                             | kept                                                     | —              |
| `lockToken`      | —                                                             | replaced on canceled deliveries                          | —              |

Delivery rows stay after an erasure: they record which receivers already
got the data. A receiver keeps what it received. It learns of the deletion
only if its webhook subscribes to `contact.deleted` (or `*`); that event
carries ids only. Otherwise you must tell it another way.

### Event payloads

What the stored events, and your in-process `events` handlers, receive.

| Events                                                                                        | Data                                                                                   | Erased with the contact                                                           |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `contact.created`, `contact.updated`, `contact.linked`, `contact.unlinked`                    | the whole contact, with its custom attributes; `updated` also names the changed fields | yes                                                                               |
| `note.created`, `note.updated`                                                                | the note with its `content` and `authorUserId`                                         | when the note is about the contact                                                |
| `activity.created`, `activity.updated`                                                        | the activity record with its title and description                                     | when the record is about the contact                                              |
| `activity.tracked`                                                                            | the timeline entry with its `properties`                                               | when the entry is about the contact                                               |
| `company.created`, `company.updated`, `deal.created`, `deal.updated`, `deal.won`, `deal.lost` | the whole company or deal, with its custom attributes                                  | no (not about a contact)                                                          |
| `deal.contactLinked`, `deal.contactUnlinked`                                                  | ids                                                                                    | no (ids only)                                                                     |
| `tag.assigned`, `tag.unassigned`, `lifecycle.stageChanged`                                    | ids and configured labels                                                              | no (ids and labels only)                                                          |
| `segment.*`                                                                                   | the segment, with its `filter`                                                         | no: a filter naming the person stays                                              |
| `tag.*`, `attribute.*` (definitions)                                                          | the definition                                                                         | no (not about a person)                                                           |
| `contact.deleted`, `note.deleted`, `activity.deleted`, other `*.deleted`                      | ids                                                                                    | no (ids only; `contact.deleted` reaches only webhooks subscribed to it or to `*`) |

## Retention

The plugin deletes nothing on a schedule.

- **CRM records** stay until they are deleted through the API.
- **Timeline entries** (`crmActivity`) are never deleted except with their
  subject.
- **Webhook rows** (`crmOutbox`, `crmWebhookDelivery`) stay until your job
  calls `crmPruneWebhookEvents`. It deletes finished rows older than
  `olderThanSeconds` (default 30 days). Failed and canceled deliveries and
  failed events, together with the payloads they keep, stay **indefinitely**
  unless you pass `includeFailed` or set `failedOlderThanSeconds`.
- **Stored events of contacts deleted before 0.1.5** keep their data until
  they are pruned or `crmEraseContact` is called with that contact's id.

## Data outside the database

- **Logs.** The plugin writes ids, event names, error class names and
  error codes to the Better Auth logger, not record values, with these
  exceptions:
  - Errors thrown by your own hooks and event handlers are passed to the
    logger as error objects, so their messages are yours. After an
    incomplete contact erasure, a failing `afterDelete` hook is logged by
    its error class only.
  - For two internal database operations, the error object from the
    database driver is passed as it is: releasing held webhook events, and
    preparing the MongoDB indexes at startup. These operations carry event
    ids, lock tokens, times and index names, not record values, so that is
    what such a message can contain.
- **Error responses.** Fixed messages and codes, without record values.
  Query errors name fields and operators, not the values searched for.
- **URLs.** `crmListContacts` is a `GET` request, and its `email` filter is
  a query parameter, so an e-mail address can appear in access logs and
  browser history. List cursors carry the last row's sort value in plain
  base64url JSON; for lists sorted by name, that is the name.
- **Hooks and event handlers** receive records and payloads in your process.
  What they do with them is up to your application.
- **Webhook receivers** get the payloads above, signed, over HTTPS unless
  you enable `webhooks.allowHttp` or supply your own `webhooks.transport`.
  With `allowHttp`, a webhook with an `http:` URL receives its payloads
  unencrypted; a custom transport sends them however it is written. Whether
  that is acceptable is part of your own security assessment (GDPR
  Art. 32). Receivers get copies of the data, chosen by the operators who
  configure webhooks. Whether a receiver is one of your own systems, a service
  provider working for you, or another organization depends on your setup.
- **The client package** stores and sends nothing itself.
