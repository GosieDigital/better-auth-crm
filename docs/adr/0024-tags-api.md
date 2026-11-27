# 0024. Tags API: scope-shared tags, one join table per record type

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The CRM needs one tagging system for contacts, companies, deals and
activity records, so users can categorize records the same way everywhere and
find the records that carry a tag.

The schema already had the pieces from ADR 0010:

- `crmTag (scopeId, name, slug, color?)`, with `(scopeId, slug)` unique;
- one join table per subject: `crmContactTag`, `crmCompanyTag`, `crmDealTag`,
  each with a compound unique index and `cascade` on both sides.

The `tags` toggle and the `tag:*` permissions existed, but there was no
endpoint, no activity join table and no defined uniqueness rule.

Constraints that shaped the design:

- the relationship engine (ADR 0021) attaches one `onDelete` action to each
  declared reference and forbids nested cascades;
- compound unique indexes are enforced only on Better Auth ≥ 1.7 (ADR 0013);
- uniqueness must not depend on database collations, functional indexes or
  any one engine.

## Decision

1. **Tags belong to a scope, not to a user.** There is no `ownerUserId`.
   Every user of the scope who may `tag:read` sees the same tags.
2. **Identity is the normalized name, stored as `slug`.**
   - `name` is stored in NFC, with invisible format characters removed
     (zero-width space, soft hyphen, BOM, bidi controls; the joiners used by
     scripts and emoji are kept), trimmed, with every whitespace run
     collapsed to one space. Case is kept. Without the removal, `VIP` and
     `VIP` + zero-width space would be two look-alike tags.
   - `slug` is that name in NFKC, lowercased (locale-independent), with
     spaces replaced by `-`.
   - `slug` is computed in application code, so names that differ only in
     case, spacing, Unicode width or space-versus-hyphen are the same tag on
     every database.
   - Names are 1–64 characters with no control characters.
   - `slug` is not client-settable and follows renames. The stable identifier
     is `id`.
   - A duplicate in the same scope is `409 DUPLICATE_TAG`. Other scopes have
     their own namespace.
3. **Keep one join table per record type** and add `crmActivityRecordTag
   (activityId, tagId)`, which cascades from `crmActivityRecord`. This is
   allowed because activity records are never removed by a cascade. There is
   still no polymorphic association table: each assignment is two real
   foreign keys, so the engine removes assignments with either side on every
   adapter, and SQL databases enforce them too.
4. **One generic endpoint set addressed by `entityType` + `entityId`**
   (`contact | company | deal | activity`), instead of four copies per
   module.
   - `crmCreateTag`, `crmGetTag`, `crmListTags`, `crmUpdateTag`,
     `crmDeleteTag`
   - `crmAssignTag`, `crmUnassignTag`
   - `crmListRecordTags` (the tags of a record)
   - `crmListTaggedRecords` (a tag's assignments for one record type)
5. **Permissions combine the tag and the record.**
   - Tag CRUD uses `tag:create`, `tag:read`, `tag:list`, `tag:update` and
     `tag:delete`. `list` is new.
   - Assigning or removing a tag needs `tag:assign`, checked against the tag
     (so policies can protect particular tags), **and** `<entity>:update` on
     the record, because tagging changes how the record is categorized.
   - Listing a record's tags needs `<entity>:read` on the record and
     `tag:list`.
   - Listing a tag's records needs `tag:read` on the tag and `<entity>:list`,
     the same collection permission as that type's own list endpoint.
   - `tag` becomes a `CrmEntityType`, so get, update, delete and assign use
     the shared lookup that hides records: missing, other-scope and denied
     tags all return `404 TAG_NOT_FOUND`. A missing, other-scope or
     non-updatable record is `400 INVALID_REFERENCE`.
6. **Assignment is idempotent.** Assigning a tag the record already has
   returns the existing assignment and emits no event. Removing a tag the
   record does not have is a no-op.
7. **Integrity under concurrency.**
   - Inside the write transaction, the tag and the record are checked again
     and an existing assignment or slug is looked up before inserting.
   - On Better Auth ≥ 1.7 the compound unique indexes are the final guard. An
     insert they reject is resolved by re-reading the winner: the existing
     assignment, or `409 DUPLICATE_TAG`. It never surfaces as a 500.
8. **Deletes go through the relationship engine.**
   - Deleting a tag deletes its assignments in the same transaction
     (`applyCrmDeleteActions`). Records are untouched.
   - Deleting a contact, company, deal or activity deletes its assignments.
     The tag stays.
   - Deletes emit `tag.deleted` or the record's own deleted event, not
     `tag.unassigned`.
9. **No timeline entries.** Tags are categorization, not history. Changes
   emit the events `tag.created`, `tag.updated` (field names), `tag.deleted`
   (ids), `tag.assigned` and `tag.unassigned`. The two assignment events were
   reserved earlier with a per-subject shape and now carry
   `{ tag, entityType, entityId }`.
10. **Module toggles are typed by their literal values.**
    - Adding `tags: true` to the hand-written overloads would have doubled
      them to 32.
    - Instead, `crm()` infers only the four toggle values (`contacts`,
      `companies`, `activities`, `tags`) as generic parameters, and
      `CrmToggle` maps each to the endpoints it adds.
    - The rest of the options stays non-generic, so callbacks keep their
      contextual types (ADR 0017, point 1).
    - The non-generic overload for configurations without lifecycle models
      remains, so configurations without models never leak deal endpoints
      (ADR 0017, point 3).

## Alternatives considered

- **One polymorphic `crmTagAssignment (tagId, entityType, entityId)`.**
  Simpler listing across types, but `entityId` cannot be a foreign key. The
  relationship engine could not clean it up, SQL databases could not enforce
  it, and ADR 0010 and 0021 rule it out explicitly.
- **Case-insensitive uniqueness in the database** (citext, `COLLATE NOCASE`,
  `lower(name)` indexes). Engine-specific and unavailable through Better
  Auth's schema. A normalized column works everywhere.
- **Reusing `utils/toSlug`** (URL-safe ASCII slugs). It loses information:
  `C++` and `C#` both become `c`, and names in non-Latin scripts become
  empty strings, so distinct tags would collide or be impossible to create.
- **User-chosen slugs.** A second identifier to validate and keep unique,
  with no MVP use case. The `id` is the stable identifier.
- **A `tagId` filter on every module's list endpoint.** Filtering on a join
  table needs either joins, which Better Auth's adapter has no portable form
  for, or an unbounded `id in (…)`. `crmListTaggedRecords` pages the join
  table instead; combined filters are deferred.
- **409 on a duplicate assignment**, as for deal ↔ contact links. Tagging is
  a set operation, and idempotency makes retries and concurrent requests
  safe without extra error handling.

## Consequences

- Each tagged record type adds one join table (one migration for activity
  records).
- `CrmEntityType` and `CrmEntityRef["type"]` gain `"tag"`. Policies that
  switch exhaustively over entity types must handle it.
- Renaming a tag changes its `slug`. Integrations should store tag ids.
- Uniqueness is enforced by the database only where the compound unique
  indexes exist (SQL databases migrated by Better Auth ≥ 1.7). Elsewhere it is
  an in-transaction check. That check is safe on SQLite, which serializes
  writes. It is best effort on Postgres/MySQL with Better Auth 1.6, on
  MongoDB (no migrations, so no indexes, on any version) and on the memory
  adapter: two truly simultaneous inserts there can create a duplicate tag or
  assignment. Unassigning removes all duplicate rows, and
  `crmListRecordTags` lists a tag once per page. This is the same limitation
  as deal ↔ contact links.
- `crmListTaggedRecords` returns record ids, not records. Fetch the records
  with their get endpoints. The entity list endpoints (`crmListContacts`, …)
  get no `tagId` filter in this change, so there are no match-any or
  match-all filters over several tags, and no combination of a tag with other
  list filters. That needs its own design (join support or bounded id sets)
  and is a follow-up.
- Explicit type arguments switch off toggle inference:
  `crm<typeof models>({ companies: true, … })` no longer type-checks, because
  the toggles keep their defaults. It did with the earlier per-combination
  overloads. The documented form, without type arguments, is unaffected.
  Restoring the old behaviour would mean bringing back one overload per
  toggle combination.
