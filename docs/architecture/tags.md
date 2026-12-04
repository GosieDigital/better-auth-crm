# Tags

Tags are labels shared by everyone in a CRM scope. They can be put on
contacts, companies, deals and activity records, then used to find the
records that carry them. A tag is never owned by a user. Enable the module
with `tags: true` (it requires contacts, companies or deals). Decision record:
[ADR 0024](../adr/0024-tags-api.md).

```
              crmContactTag ──▶ crmContact
crmTag ◀──┬── crmCompanyTag ──▶ crmCompany
 (scope)  ├── crmDealTag    ──▶ crmDeal
          └── crmActivityRecordTag ──▶ crmActivityRecord
```

## Model

### `crmTag`

| Field       | Type    | Notes                                                                   |
| ----------- | ------- | ----------------------------------------------------------------------- |
| id          | string  | Stable identifier. Store this, not the slug.                            |
| scopeId     | string  | Server-resolved scope; never from input.                                |
| name        | string  | Display name: NFC, trimmed, whitespace collapsed, case kept; 1–64 chars |
| slug        | string  | Normalized name, unique per scope; derived, follows renames             |
| color       | string? | `#rgb` / `#rrggbb` presentation hint; the plugin never renders it       |
| description | string? | Up to 500 chars                                                         |
| createdAt   | date    |                                                                         |
| updatedAt   | date    |                                                                         |

Indexes: `(scopeId, slug)` unique (enforced by the database on Better Auth ≥ 1.7).

### Assignments

One join table per record type, each `(recordId, tagId, createdAt)` with a
compound unique index and `cascade` on both foreign keys:

| Record type | Table                  | Record field |
| ----------- | ---------------------- | ------------ |
| `contact`   | `crmContactTag`        | `contactId`  |
| `company`   | `crmCompanyTag`        | `companyId`  |
| `deal`      | `crmDealTag`           | `dealId`     |
| `activity`  | `crmActivityRecordTag` | `activityId` |

A table exists only when its module is enabled. Join tables have no
`scopeId`: an assignment is only ever created between a tag and a record of
the same scope. The API returns assignments as
`CrmTagAssignment { id, tagId, entityType, entityId, createdAt }`.

## Names and uniqueness

`slug` is the tag's identity in its scope (`crmTagSlug(name)`):

1. Normalize the name: Unicode NFC, remove invisible format characters, trim, and collapse whitespace runs to one space. The invisible characters removed are zero-width space, soft hyphen, BOM, bidi controls and other `Cf` characters. The zero-width (non-)joiner and emoji tag characters are kept.
2. Apply Unicode NFKC, lowercase it (locale-independent), and replace spaces with `-`.

| Name                | Stored `name`       | `slug`         |
| ------------------- | ------------------- | -------------- |
| `"VIP Customer"`    | `"VIP Customer"`    | `vip-customer` |
| `"  vip  customer"` | `"vip customer"`    | `vip-customer` |
| `"VIP-Customer"`    | `"VIP-Customer"`    | `vip-customer` |
| `"ＶＩＰ customer"` | `"ＶＩＰ customer"` | `vip-customer` |

All four are the same tag: creating a second one, or renaming another tag
to it, is `409 DUPLICATE_TAG`. Other scopes have their own namespace.
Changing only the case or spacing of a tag's own name keeps its slug. The
slug is computed in application code, so the rule does not depend on
database collations. Names reject control characters; emoji and other
symbols are allowed.

Punctuation and scripts are preserved, so `C++` and `C#`, or `東京` and
`京都`, are distinct tags. A name made only of invisible characters is
rejected. Lowercasing is not full Unicode case folding: `Straße` and
`STRASSE` are different tags.

## API

HTTP endpoints (session, server-resolved scope and `authorize`), also on
`auth.api.*` with `headers`, and on `authClient.crm.tag.*` with
`crmClient<M, { tags: true }>()`. They appear in `auth.api`'s type when the
server passes a literal `tags: true`.

| Key                    | Route                      | Input                                                                        | Returns                     |
| ---------------------- | -------------------------- | ---------------------------------------------------------------------------- | --------------------------- |
| `crmCreateTag`         | `POST /crm/tag/create`     | `{ name, color?, description? }`                                             | `CrmTag`                    |
| `crmGetTag`            | `GET /crm/tag/get`         | `?tagId`                                                                     | `CrmTag`                    |
| `crmListTags`          | `GET /crm/tag/list`        | `?limit&cursor&name` (by slug, A→Z; `name`: exact match after normalization) | `CrmPage<CrmTag>`           |
| `crmUpdateTag`         | `POST /crm/tag/update`     | `{ tagId, name?, color?, description? }` (`null` clears)                     | `CrmTag`                    |
| `crmDeleteTag`         | `POST /crm/tag/delete`     | `{ tagId }`                                                                  | `{ success: true }`         |
| `crmAssignTag`         | `POST /crm/tag/assign`     | `{ tagId, entityType, entityId }`                                            | `CrmTagAssignment`          |
| `crmUnassignTag`       | `POST /crm/tag/unassign`   | `{ tagId, entityType, entityId }`                                            | `{ success: true }`         |
| `crmListRecordTags`    | `GET /crm/tag/record-tags` | `?entityType&entityId&limit&cursor` (oldest assignment first)                | `CrmPage<CrmTag>`           |
| `crmListTaggedRecords` | `GET /crm/tag/records`     | `?tagId&entityType&limit&cursor` (oldest assignment first)                   | `CrmPage<CrmTagAssignment>` |

`entityType` is `contact | company | deal | activity`.

```ts
const vip = await auth.api.crmCreateTag({ body: { name: "VIP" }, headers });
await auth.api.crmAssignTag({
  body: { tagId: vip.id, entityType: "deal", entityId: deal.id },
  headers,
});
const { items } = await auth.api.crmListTaggedRecords({
  query: { tagId: vip.id, entityType: "deal" },
  headers,
});
const deals = await Promise.all(
  items.map((a) => auth.api.crmGetDeal({ query: { dealId: a.entityId }, headers })),
);
```

- **Idempotent assignment.** Assigning a tag the record already has returns
  the existing assignment and emits no event. Removing a tag the record
  does not have succeeds and does nothing.
- **Disabled modules.** For a record type whose module is disabled, assigning
  is `400 INVALID_REFERENCE`, listing its records returns an empty page, and
  reading a record's tags is `404`.

## Permissions

| Operation         | Needs                                                                      |
| ----------------- | -------------------------------------------------------------------------- |
| create            | `tag:create`                                                               |
| get               | `tag:read` on the tag                                                      |
| list              | `tag:list`                                                                 |
| update / delete   | `tag:update` / `tag:delete` on the tag                                     |
| assign / unassign | `tag:assign` on the tag **and** `<entity>:update` on the record            |
| a record's tags   | `tag:list` and `<entity>:read` on the record                               |
| a tag's records   | `tag:read` on the tag and `<entity>:list` (like that type's list endpoint) |

The policy receives the tag as `entity` (`{ type: "tag", id, scopeId }`) for
id-addressed tag actions, so it can protect particular tags. For example, it
can let only admins assign a "Churned" tag. Everything is denied without a
policy.

## Security

- The scope always comes from the server. `scopeId`, `slug`, `id` and
  timestamps in the input are stripped, never stored.
- Missing, other-scope and denied tags are all `404 TAG_NOT_FOUND`. Records
  are hidden the same way: `400 INVALID_REFERENCE` when assigning,
  `404 <ENTITY>_NOT_FOUND` when listing a record's tags.
- An assignment links a tag and a record of the same scope only. Both are
  loaded within the caller's scope, then checked again inside the write.
- Reading tags never discloses records: `crmListTaggedRecords` needs the
  record type's list permission (its list constraint applies) and returns
  ids only, of records that pass `<entity>:read`. `crmListTags` and
  `crmListRecordTags` likewise return only tags that pass `tag:read`
  ([ADR 0025](../adr/0025-list-authorization.md)).

## Relationship integrity

The join tables declare `cascade` to both sides. The relationship engine
(`applyCrmDeleteActions`, [relationships.md](relationships.md)) applies these
in the same transaction as the delete, on every adapter:

| Deleted                            | Effect                                                 |
| ---------------------------------- | ------------------------------------------------------ |
| a tag                              | all its assignments are deleted; records are untouched |
| a contact, company, deal, activity | its assignments are deleted; tags are untouched        |
| an assignment (`crmUnassignTag`)   | nothing else                                           |
| a Better Auth user                 | nothing: tags have no user references                  |

### Concurrency

- **Assign vs. delete.** The tag and the record are checked again inside the
  write transaction, so a tag or record deleted after the permission checks
  gets `400 INVALID_REFERENCE` and leaves no assignment behind. On SQL
  databases the foreign keys are a second guard. An insert that a foreign
  key rejects because of a delete in between is also reported as
  `400 INVALID_REFERENCE`, not a 500.
- **Duplicate assignments and names.** Each write looks up an existing
  assignment or slug inside its transaction before inserting. On Better Auth
  ≥ 1.7 the compound unique indexes are the final guard. An insert they
  reject is resolved by reading the winner again: the existing assignment, or
  `409 DUPLICATE_TAG`. It is never a 500.
- **Edits** to a tag's name, color and description are last-write-wins. A
  rename still respects uniqueness.

These guarantees are tested with ordered races (SQLite and the memory
adapter). A stub adapter simulates unique-index and foreign-key violations.

**Strongest guarantee per database.** Uniqueness of names and assignments
is enforced **by the database** only where the compound unique indexes
exist: SQL databases migrated by Better Auth ≥ 1.7. Elsewhere it is the
in-transaction check:

| Database                   | Duplicate names / assignments                                            |
| -------------------------- | ------------------------------------------------------------------------ |
| SQL, Better Auth ≥ 1.7     | prevented by the database (unique indexes); losers get 409 or the winner |
| SQLite, Better Auth 1.6    | prevented: SQLite serializes write transactions                          |
| Postgres / MySQL, 1.6      | best effort: two truly simultaneous requests can both insert             |
| MongoDB, Better Auth ≥ 1.7 | prevented: the adapter creates the unique indexes (tested on MongoDB 7)  |
| MongoDB, Better Auth 1.6   | best effort: 1.6 creates no compound indexes                             |
| Memory adapter             | best effort (one process, no transaction isolation; for tests)           |

Tested on SQLite, the memory adapter, and in CI on PostgreSQL 16 and MySQL 8.4
(Better Auth 1.7, unique indexes present).

## Errors

| Code                   | Status | When                                                                    |
| ---------------------- | ------ | ----------------------------------------------------------------------- |
| `TAG_NOT_FOUND`        | 404    | tag missing, in another scope, or denied                                |
| `DUPLICATE_TAG`        | 409    | another tag of the scope has the same normalized name                   |
| `INVALID_REFERENCE`    | 400    | record missing, in another scope, not updatable, or its module disabled |
| `<ENTITY>_NOT_FOUND`   | 404    | `crmListRecordTags`: record missing, in another scope, or unreadable    |
| `FORBIDDEN`            | 403    | `tag:create`, `tag:list` or `<entity>:list` denied                      |
| Better Auth validation | 400    | invalid name, color, description, `entityType` or limit                 |

## Events

Events are emitted after the transaction commits:

- `tag.created { tag }`
- `tag.updated { tag, changes }`: `changes` lists field names, never values
- `tag.deleted { tagId, scopeId }`
- `tag.assigned { tag, entityType, entityId }`: not emitted when the tag was
  already there
- `tag.unassigned { tag, entityType, entityId }`: not emitted for removals
  caused by deleting the tag or the record

Tag writes add no timeline entries.

## Limits

- Where the unique indexes are missing (see the table above), two truly
  simultaneous requests can create a duplicate tag or assignment. Unassigning
  removes every duplicate row, and `crmListRecordTags` shows a tag once per
  page. This is the same limit as deal ↔ contact links.
- **No tag filter on the entity list endpoints.** `crmListContacts`,
  `crmListCompanies`, `crmListDeals` and `crmListActivities` are unchanged
  and do not accept a `tagId`. "Records with tag X" is
  `crmListTaggedRecords`: one tag and one record type at a time, returning
  record ids in assignment order. Fetch the records with their get
  endpoints. There are no match-any or match-all filters over several tags,
  and no combination with other list filters. A filter inside the list
  endpoints needs either a join, which Better Auth's adapter interface does
  not offer portably, or an unbounded `id in (…)` (ADR 0024).
- Offset cursors: rows can shift between pages under concurrent writes.
- **MySQL compares slugs without accents.** The slug is compared by the
  database (lookup and unique index). MySQL's default collation
  (`utf8mb4_0900_ai_ci`) ignores accents and treats `ß` as `ss`, so on MySQL
  `Café` and `Cafe`, or `Straße` and `strasse`, are the same tag: the second
  gets `409 DUPLICATE_TAG`, and `crmListTags({ name: "cafe" })` finds `Café`.
  SQLite and PostgreSQL keep them apart. Changing the `slug` column to the
  binary collation `utf8mb4_bin` restores their behavior (slugs are already
  normalized and lowercase, so names stay case-insensitive); verified on
  MySQL 8.4. Better Auth's migration does not set it.
  (`tests/integration/database-portability.test.ts`.)
- Tested on SQLite (foreign keys enforced) and the memory adapter, and in CI
  on PostgreSQL 16, MySQL 8.4 and MongoDB 7.
