---
"better-auth-crm": minor
---

Tags API (ADR 0024): tags shared by a CRM scope, on contacts, companies,
deals and activity records.

- New HTTP endpoints with `tags: true` (session + scope + `authorize`, also on
  `auth.api` and `authClient.crm.tag.*`): `crmCreateTag`, `crmGetTag`,
  `crmListTags` (A→Z, lookup by `name`), `crmUpdateTag`, `crmDeleteTag`,
  `crmAssignTag`, `crmUnassignTag`, `crmListRecordTags` (a record's tags) and
  `crmListTaggedRecords` (a tag's records of one type). Records are addressed
  by `entityType` (`contact` / `company` / `deal` / `activity`) + `entityId`.
  The endpoints appear in `auth.api`'s type with a literal `tags: true`; on
  the client use `crmClient<M, { tags: true }>()`.
- Schema (run your Better Auth migration): `crmTag` gains `description`; new
  join table `crmActivityRecordTag` when activities are enabled.
- Names are trimmed with whitespace collapsed and invisible format characters
  (zero-width space, soft hyphen, BOM, bidi controls) removed, case kept, and
  unique per scope ignoring case and spacing: `slug` is the normalized name (`crmTagSlug`),
  computed by the plugin, and follows renames. A duplicate is
  `409 DUPLICATE_TAG`. Use the tag `id` as the stable identifier.
- Assigning needs `tag:assign` on the tag and `<entity>:update` on the record
  (same scope); it is idempotent. Deleting a tag removes its assignments;
  deleting a record removes its assignments; neither touches the other side.
- New `tag:list` action. `CrmEntityType` / `CrmEntityRef["type"]` include
  `"tag"`: policies that switch exhaustively over entity types must handle
  it. Missing, other-scope and denied tags are `404 TAG_NOT_FOUND`.
- New error codes `TAG_NOT_FOUND`, `DUPLICATE_TAG`; new events `tag.created`,
  `tag.updated`, `tag.deleted`. The reserved `tag.assigned` /
  `tag.unassigned` events are now emitted with
  `{ tag, entityType, entityId }` (previously an unemitted per-subject shape).
- New exports: `CRM_TAGGABLE_TYPES`, `crmTagSlug`, `normalizeCrmTagName` and
  the types `CrmTagAssignment`, `CrmTaggableType`, `CrmActivityRecordTag`,
  `CreateTagInput`, `UpdateTagInput`, `ListTagsInput`, `TagAssignmentInput`,
  `ListRecordTagsInput`, `ListTaggedRecordsInput`.
- Types: `crm()`'s literal module toggles (`contacts`, `companies`,
  `activities`, `tags`) are now inferred as `const` type parameters instead
  of one overload per combination; `CrmPlugin` / `CrmEndpoints` gain a fifth
  type parameter for tags. Configuration errors in `lifecycle.models` are
  reported on the `crm(...)` call ("No overload matches") with the offending
  property in the explanation. **Type-level breaking change:** explicit type
  arguments (`crm<typeof models>({ companies: true, … })`) switch off toggle
  inference and no longer type-check with a non-default toggle. Pass the
  options without type arguments, as documented.
- The entity list endpoints get no tag filter in this release. Use
  `crmListTaggedRecords` (one tag, one record type, record ids).
