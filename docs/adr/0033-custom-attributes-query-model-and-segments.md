# 0033. Custom attributes, query model and segments

- **Status:** Accepted (custom attributes, the query model and segments
  implemented in 0.1.2)
- **Date:** 2026-11-30
- **Supersedes:** the leaning of [ADR 0008](0008-custom-attribute-storage.md)
  (option C first). The options table of ADR 0008 remains the analysis.

## Context

0.1.2 adds three capabilities that only work if they are designed together:

1. **Custom attributes:** CRM users define their own fields on contacts,
   companies and deals, at runtime and per scope, **without a database
   migration per field**.
2. **A query model:** one validated filter language over standard fields and
   custom attributes.
3. **Segments:** saved, named filters evaluated server-side, built on the
   query model.

Constraints verified in Better Auth 1.6.0 and 1.7.28 (`@better-auth/core`
adapter types, Kysely and MongoDB adapters):

- `where` is a **flat list**. Clauses form one AND group plus one OR group,
  with no nesting and no NOT. Operators: `eq`, `ne`, `lt`, `lte`, `gt`,
  `gte`, `in`, `not_in`, `contains`, `starts_with`, `ends_with`.
- How a mixed AND/OR list combines is an adapter implementation detail.
  Kysely does `(AND…) AND (OR…)`. Third-party adapters are not bound to it.
- `contains` / `starts_with` / `ends_with` compile to SQL `LIKE` without
  escaping, so `%` and `_` in a value act as wildcards. Case sensitivity
  follows the database (PostgreSQL and MongoDB: case-sensitive; MySQL
  default collation and SQLite ASCII: case-insensitive).
- Null handling differs by adapter. SQL `x <> 'a'` excludes NULL rows;
  MongoDB `$ne` and the memory adapter include them. The memory adapter
  compares `null < 5` as true.
- Field types: `string`, `number` (32-bit `integer` on PostgreSQL and
  MySQL; `bigint: true` gives 64-bit), `boolean`, `date`, `json`. An
  **indexed** string is `varchar(255)` on MySQL. JSON columns cannot be
  filtered through the adapter.
- Compound indexes (also unique) are created on Better Auth ≥ 1.7 only
  (ADR 0013), including on MongoDB (created lazily by the adapter).

## Decision

### 1. Custom attributes: runtime definitions, typed value table (ADR 0008 option B)

ADR 0008 leaned towards option C: config-declared attributes as real
columns. That needs a migration for every field change, which contradicts
the requirement. Runtime-defined attributes therefore use option B.

- The **module** is the reserved `customAttributes: true` option. It
  applies to contacts, companies and deals, each where its module is
  enabled. Activities, notes and tags are out of scope: no evidence of need.
- **Definitions** (`crmAttributeDefinition`, per scope): `entityType`,
  `key`, `label`, `type`, `options`.
  - `key` matches `^[a-z][a-z0-9_]{0,62}$` and is unique per scope and
    entity type. It is checked in the write transaction and also by a
    compound unique index on Better Auth ≥ 1.7.
  - `type` is one of `string` | `number` | `boolean` | `date` | `enum` |
    `multiEnum`. `options` holds the allowed values of `enum` / `multiEnum`.
  - `key`, `entityType` and `type` are **immutable**: changing them would
    silently reinterpret stored values. `label` and `options` can change.
    An option cannot be removed while a value uses it
    (`409 ATTRIBUTE_OPTION_IN_USE`).
  - Limits: 50 definitions per entity type per scope; 100 options of 1–100
    characters each.
- **Values** (`crmAttributeValue`): `scopeId`, `definitionId`, one subject
  reference (`contactId` | `companyId` | `dealId`, `cascade`), and one
  typed column per type: `valueString`, `valueNumber`, `valueBoolean`,
  `valueDate`.
  - Compound indexes `(definitionId, valueX)` make every attribute
    condition an indexed query.
  - `multiEnum` stores one row per selected option.
  - Deleting a record or a definition deletes its values through the
    existing relationship engine (ADR 0021). Nothing new is needed for
    portability.
- **Value types and limits:**
  - `string`: 1–255 characters, the MySQL indexed-column limit.
  - `number`: safe integers, stored in a 64-bit column. There is no decimal
    type in the adapter schema; use minor units, as deal amounts do.
  - `date`: within `CRM_STORED_DATE_RANGE`.
  - `enum`: one option. `multiEnum`: 1–100 distinct options.
  - `null` clears a value.
  - At most 50 attributes per write.
- **API:** create and update of contacts, companies and deals accept
  `attributes: { [key]: value | null }`. On update, only the given keys
  change. Reads return `attributes` with every set value when the module is
  enabled.
  - A write of attributes while the module is off is
    `400 ATTRIBUTES_DISABLED`, never silently dropped.
  - Unknown keys are `400 UNKNOWN_ATTRIBUTE`. Wrong types and values are
    `400 INVALID_ATTRIBUTE_VALUE`.
  - Validation runs in the service against the scope's definitions, on
    every path. Endpoints are thin, so `auth.api.*` and HTTP share it.
- **Concurrency:** an attribute write first updates the record row in the
  same transaction (`updatedAt`). On PostgreSQL and MySQL that row lock
  serializes concurrent writes to one record's attributes, so the
  delete-then-insert of a value cannot duplicate rows. SQLite serializes
  writers. On MongoDB the two transactions conflict on the record document.
  The transaction is retried; observed: both writes succeed, one value
  remains. A write conflict that survives the retries is mapped to
  `409 ATTRIBUTE_CONFLICT` (retry).
- **Authorization:**
  - Values follow the record: `<entity>:update` to write them, and whoever
    may read the record sees them. There is no per-attribute access control
    in 0.1.2.
  - Definitions are scope metadata with their own statements:
    `attribute:read | list | create | update | delete`. List constraints
    allow `id` and `entityType`.
  - Events and timeline entries name changed attributes as
    `attributes.<key>`, never values, as for standard fields.
- **TypeScript:**
  - Values are typed as `CrmAttributeValue` (`string | number | boolean |
    Date | string[]`).
  - Applications that keep their definitions in code can augment
    `CrmAttributeRegistry` (`{ contact: { industry: "saas" | "fintech" } }`)
    to type `attributes`. This follows the `CrmActivityTypeRegistry`
    pattern.
  - The registry is a convenience only. Definitions live in the database,
    so runtime validation stays authoritative.

### 2. Query model: validated AST, never passed to the adapter as is

- **Endpoints:** `crmQueryContacts | Companies | Deals`
  (`POST /crm/<entity>/query`), with body `{ filter?, sortBy?, limit?,
  cursor? }`.
  - Authorization is exactly that of the entity's list endpoint:
    `<entity>:list` with the policy's list constraint, then `<entity>:read`
    on every returned record (ADR 0025).
  - A filter can only narrow a list the caller could already page through.
- **Grammar:**
  `Filter = Condition | { and: Filter[] } | { or: Filter[] }` and
  `Condition = { field, op, value? }`.
  - `field` is an allow-listed standard field of the entity or
    `attributes.<key>`.
  - Operators: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`,
    `contains`, `startsWith`, `endsWith`, `isNull`, `isNotNull`. Each field
    type allows a subset, and values are validated against the field type.
  - `NOT` is **not** provided. Negated operators cover the practical cases,
    and a general NOT needs complements the adapter cannot express without
    loading the scope.
- **Semantics** are defined by the CRM, not by the database:
  - A comparison never matches a missing value; this includes `neq` and
    `notIn`. Use `or` with `isNull` when needed. The CRM adds `ne null` to
    every comparison it pushes down, so MongoDB and the memory adapter
    behave like SQL.
  - Pattern values must not contain `%`, `_` or `\`, so that they mean the
    same thing on every adapter.
  - The case sensitivity of pattern operators follows the database. This
    is documented per adapter.
- **Bounds:** depth ≤ 4, ≤ 20 conditions, ≤ 100 values per `in`, strings
  ≤ 255 characters. Violations are `400 INVALID_QUERY`.
- **Execution:**
  1. Top-level AND conditions on standard fields are pushed down as AND
     clauses, next to the scope clause and the list constraint.
  2. Every other node (attribute conditions, `or` groups) is evaluated to a
     set of matching record ids, one indexed query per condition. AND
     intersects, OR unites. The final page query adds `id in (set)`.
  3. Top-level `isNull` on an attribute becomes `id not_in (records with a
     value)`. Inside `or` it would need a complement and is rejected.
  4. The page query goes through `findCrmScopedPage`, so the scope, the list
     grant and the per-record read check apply unchanged.
- **No OR is ever passed to the adapter**, because adapters may combine
  mixed connectors differently. An OR that a third-party adapter evaluated
  left to right could widen the scope clause. Correctness and isolation do
  not depend on any adapter's connector semantics.
- **Cost bound:** at most 5,000 ids per evaluated set
  (`CRM_QUERY_MAX_MATCHES`); more is `400 QUERY_TOO_BROAD`, which asks the
  caller to narrow the filter.
  - With a restricted list grant, the records the caller may list are
    resolved first (also bounded), and attribute sets are confined to them.
    The error therefore never reveals how many unreadable records match.
  - A request runs at most one query per condition plus one.
- **Sorting** is by standard fields only (`createdAt`, `updatedAt`, plus
  `name` for companies and deals), with the existing keyset cursor.
  Sorting by attributes is out of scope.

### 3. Segments: stored query-model filters

- **Model** (`crmSegment`, module `segments: true`, per scope): `entityType`,
  `name`, `description`, `filter` (JSON `{ version: 1, filter }`),
  `createdByUserId` (attribution, `set null`). At most 200 segments per
  scope.
- **API:** create, get, list, update and delete, plus `crmListSegmentMembers`.
  - Members are the query model's execution with the stored filter. A
    segment can never widen access: it needs `segment:read` on the segment,
    then the entity's list grant and per-record read check.
  - Filters are validated on create and update against the current
    definitions, and again on execution. A filter that references a deleted
    attribute, or an option that no longer exists, is
    `409 SEGMENT_INVALID`. It is never ignored, because ignoring a
    condition would widen the result.
- **No membership cache:** results are always computed, so invalidation
  cannot go wrong.

### 4. Compatibility with the 0.1.1 draft types

The project follows semantic versioning with the 0.x rule of
[ADR 0031](0031-0-1-0-release-baseline.md): a patch release keeps the public
API it published, and this work ships as a patch (0.1.2).

- 0.1.1 exported three draft types from the package root:
  `CrmSegmentOperator`, `CrmSegmentCondition` and `CrmSegmentFilter`. They
  described a module that could not be enabled in 0.1.1, but TypeScript
  consumers could still import them. Removing them would break the
  compilation of such code, which a patch must not do.
- 0.1.2 therefore keeps all three, **unchanged** (copied from the 0.1.1
  package) and marked `@deprecated`. Nothing in the plugin reads or produces
  them. New code uses the query model's types: `CrmQueryFilter`,
  `CrmQueryCondition` and `CrmQueryOperator`; a segment's `filter` is a
  `CrmQueryFilter`.
- `CrmSegment` and the `CrmAttribute*` draft types keep their names, which
  ADR 0031 makes public, and now describe the implemented records. Their
  0.1.1 drafts described records that no 0.1.1 installation could hold, and
  the names cannot describe both.
- No runtime behaviour or schema changes: these are type-only exports.
- The deprecated types can be removed in a later minor release, marked
  **Breaking** under ADR 0031.

## Consequences

- Attribute values cost one extra indexed query per read (one per page for
  lists) when the module is enabled. Nothing changes when it is off.
- **Limits stated, not hidden:**
  - integer-only numbers;
  - 255-character strings;
  - no sorting by attributes;
  - no NOT;
  - `QUERY_TOO_BROAD` above 5,000 matches per evaluated condition;
  - pattern case sensitivity per database;
  - no per-attribute access control.
- **Additive:** new tables, endpoints, statements and error codes. Existing
  endpoints only gain an optional input field and, when enabled, an output
  field. Enabling the module needs a migration for the two new tables, once.
- **Rate limiting:** query and segment-member endpoints do at most 21
  database queries per request. They inherit Better Auth's limiter like
  every CRM route; [security.md](../architecture/security.md)
  shows how to tune them.
