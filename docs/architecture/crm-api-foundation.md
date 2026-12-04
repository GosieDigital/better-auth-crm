# CRM API foundation

> **Status:** ✅ implemented; used by the Contacts API. This is the contract
> that the Contacts, Companies and Deals endpoints must follow.
> Decision records: [ADR 0018](../adr/0018-tenant-scoped-access-and-list-contract.md),
> [ADR 0019](../adr/0019-independent-crm-domain-and-scope.md) (scope).

| Concern                     | Where                                                                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization               | `src/permissions/authorize.ts`, `src/permissions/statements.ts`                                                                                                         |
| Scope resolution            | `src/core/scope.ts`                                                                                                                                                     |
| Scoped access               | `src/core/access.ts`                                                                                                                                                    |
| Lists (filters, pagination) | `src/core/listing.ts`                                                                                                                                                   |
| Shared input schemas        | `src/validation/primitives.ts`                                                                                                                                          |
| Error codes                 | `src/core/errors.ts`                                                                                                                                                    |
| Tests                       | `tests/unit/permissions.test.ts`, `tests/unit/listing.test.ts`, `tests/unit/scope.test.ts`, `tests/integration/access.test.ts`, `tests/type-tests/foundation.test-d.ts` |

`tests/helpers/access-probe.ts` is a test-only plugin whose endpoints show the
intended endpoint shape end to end. Copy from it.

## 1. Authorization

Unchanged principles ([ADR 0011](../adr/0011-secure-by-default-authorization.md)):
deny by default, the `authorize` policy must return exactly `true`, HTTP and
server-only surfaces have different trust.

**Callers are explicit.** Every endpoint builds a `CrmAccess` first:

| Endpoint kind                                     | Constructor                                    | Scope                                            | Policy           | Missing session                       |
| ------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------ | ---------------- | ------------------------------------- |
| HTTP (`crmPath(...)`, `use: [sessionMiddleware]`) | `await crmSessionAccess(ctx, options)`         | resolved server-side (`403 SCOPE_NOT_RESOLVED`)  | always consulted | `401 UNAUTHORIZED` (defense in depth) |
| Server-only (`SERVER_ONLY_METADATA`, no path)     | `crmTrustedAccess(ctx, options, body.scopeId)` | explicit from trusted code (`400 INVALID_SCOPE`) | not consulted    | n/a                                   |

Every contact, company, deal, activity record and tag endpoint is an HTTP
endpoint. The trusted constructor is used by the server-only
`crmTrackActivity` ([ADR 0028](../adr/0028-server-only-activity-tracking.md));
imports are a planned second user.

**Policy context** (`CrmAuthorizeContext`):

| Field                          | Meaning                                                                                                                                                                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`                       | `"<resource>:<action>"` from `crmStatements`. `contact`, `company` and `deal` now have a separate **`list`** action: reading one subject never implies enumerating.                                                                                   |
| `session`                      | Caller's Better Auth session.                                                                                                                                                                                                                         |
| `scope`                        | The request's CRM scope, resolved server-side. Records outside it are never loaded, so the policy never sees them.                                                                                                                                    |
| `entity`                       | `{ type, id, scopeId, ownerUserId?, linkedUserId? }` (from the stored record) when the action concerns one record. `linkedUserId` exists for contacts.                                                                                                |
| `targetUserId`                 | The Better Auth user being assigned (`contact:assign`) or linked (`contact:link`); `null` when unassigning/unlinking.                                                                                                                                 |
| `getOrganizationMember(orgId)` | The caller's `member` row from Better Auth's `organization` plugin (same lookup as Better Auth's `requireOrgRole`), memoized per request. `null` if not a member or the plugin is not installed. `role` is the raw, possibly comma-separated, string. |

Example policy, with `scope: crmOrganizationScope()` (the scope is the
active organization; admins do everything, members work on deals, anyone
reads the contact linked to them):

```ts
authorize: async ({ action, session, scope, entity, getOrganizationMember }) => {
  const member = await getOrganizationMember(scope);
  if (member?.role.split(",").includes("admin")) return true;
  if (action.startsWith("deal:")) return member !== null;
  return action === "contact:read" && entity?.linkedUserId === session.user.id;
};
```

The plugin ships no default policy and no permission DSL. Roles built with
`crmAccessControl.newRole(...)` remain an option inside the policy.

## 2. Scope isolation

Every CRM-owned record has a required, immutable `scopeId`
([multi-tenancy.md](multi-tenancy.md)). Every `CrmAccess` carries exactly one
scope, and the helpers below add `scopeId = access.scopeId` to every query.
Authentication identity is never used as the scope, and no helper addresses
records by a Better Auth user or organization id from the input.

Access helpers (`src/core/access.ts`):

| Helper                                                             | Use for                                                                                                                                                                               | Not found / denied                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `authorizeCrmAction(access, { action, entity?, targetUserId? })`   | Create actions (before any read), and extra checks on a loaded record (`assign`, `link`).                                                                                             | `403 FORBIDDEN`                                               |
| `authorizeCrmList(access, type)`                                   | List actions (before any read). Returns the `CrmListGrant` every list reader requires (with the policy's constraint).                                                                 | `403 FORBIDDEN`; `500 INVALID_LIST_CONSTRAINT`                |
| `findCrmScopedPage(access, grant, { filters, where, sortBy })`     | One page of an entity list: scope + filters + constraint, then `<entity>:read` on every row.                                                                                          | `403 FORBIDDEN` if a row is unreadable                        |
| `findCrmRelatedPage(access, grant, { model, where, targetField })` | One page of a relationship list (join table → records of `grant.type`), same guarantees.                                                                                              | `403 FORBIDDEN`; `403 LIST_CONSTRAINT_LIMIT`                  |
| `findCrmRecord(access, { type, id, action })`                      | Any id-addressed contact/company/deal/activity. Loads **within the scope**, authorizes against the stored record.                                                                     | `404 <ENTITY>_NOT_FOUND` for missing, out-of-scope and denied |
| `findCrmRecordWhere(access, { type, action, where })`              | Same, by another field unique within the scope (a contact's `linkedUserId`).                                                                                                          | as above                                                      |
| `assertCrmReference(access, { type, id, action })`                 | The _other_ side of a relationship in a write; must be in the same scope.                                                                                                             | `400 INVALID_REFERENCE` for every case                        |
| `assertCrmScopeUser(access, { userId, reference }, adapter?)`      | An owner / linked-user reference: the user must exist **and** be in the scope (ADR 0026). Pass the transaction adapter to re-check inside a write. Never for clearing or attribution. | `400 INVALID_REFERENCE` (unknown and out-of-scope alike)      |
| `crmScopeWhere(access)`                                            | The scope clause for list queries and scoped writes.                                                                                                                                  | n/a                                                           |
| `assertCrmRelationshipAbsent(adapter, { model, where })`           | Before inserting a relationship row.                                                                                                                                                  | `409 DUPLICATE_RELATIONSHIP`                                  |
| `assertCrmRecordInScope(trx, access, { type, id })`                | Inside a write transaction: re-check a reference validated with `assertCrmReference` (concurrent deletes).                                                                            | `400 INVALID_REFERENCE`                                       |

Rules:

1. **No unscoped access.** A handler never reads a record with the raw
   adapter and returns it. It goes through `findCrmRecord`, which applies the
   scope and the policy.
2. **Existence is not observable.** Id-addressed lookups answer "missing",
   "other scope" and "not yours" identically. Create and list actions are
   authorized before reading.
3. **Relationships check both sides.** Load the primary record with the write
   action (`deal:update`), then the referenced record with at least its read
   action (`contact:read`). Both must be in the request's scope.
4. **Disabled modules** behave as "not found" / "invalid reference".
5. **Trusted callers** skip the policy but use the same scoped lookups.

## 3. Validation

- Endpoint input is a Zod schema passed to `createAuthEndpoint`'s `body` /
  `query`. Better Auth rejects invalid input with **HTTP 400** before the
  handler runs (code `VALIDATION_ERROR` on current Better Auth versions).
- Reuse `src/validation/primitives.ts`: `idSchema` (opaque, 1–255 chars),
  `paginationSchema`. Never put `scopeId` in an HTTP input schema. Module schemas live in `modules/<m>/validation.ts`.
- `GET` query values arrive as strings. Numeric query fields accept
  `number | decimal string` via an explicit union (see
  `paginationLimitSchema`), **not** `z.coerce`, which would widen the input
  type to `unknown` and lose client inference.
- `z.object` strips unknown keys, so clients cannot smuggle extra fields
  (e.g. a `where`) into the handler.
- Semantic checks that need configuration or the database (stage exists,
  transition allowed, reference accessible) throw CRM error codes (§4).

## 4. Errors

All errors are `APIError.from(status, CRM_ERROR_CODES.X)`; clients match on
`error.code`. Messages are fixed strings: they never contain ids, names or
other record data.

| Situation                                               | Status | Code                                                                                                                     |
| ------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| Schema validation failure                               | 400    | Better Auth's (`VALIDATION_ERROR`)                                                                                       |
| Invalid cursor                                          | 400    | `INVALID_CURSOR`                                                                                                         |
| Trusted call without / with a disallowed scope          | 400    | `INVALID_SCOPE`                                                                                                          |
| Unknown stage / disallowed transition                   | 400    | `INVALID_STAGE` / `INVALID_TRANSITION`                                                                                   |
| Pipeline mismatch / unconfigured                        | 400    | `PIPELINE_MISMATCH` / `PIPELINE_NOT_CONFIGURED`                                                                          |
| Referenced record missing or inaccessible               | 400    | `INVALID_REFERENCE`                                                                                                      |
| No session                                              | 401    | `UNAUTHORIZED` (Better Auth's `sessionMiddleware` answers first)                                                         |
| Scope resolver returned no scope                        | 403    | `SCOPE_NOT_RESOLVED`                                                                                                     |
| Policy denies a create, collection or extra action      | 403    | `FORBIDDEN`                                                                                                              |
| Id-addressed record missing, out of scope **or** denied | 404    | `CONTACT_NOT_FOUND` / `COMPANY_NOT_FOUND` / `DEAL_NOT_FOUND` / `ACTIVITY_NOT_FOUND` / `NOTE_NOT_FOUND` / `TAG_NOT_FOUND` |
| Relationship already exists                             | 409    | `DUPLICATE_RELATIONSHIP`                                                                                                 |
| Tag name already used in the scope (case-insensitive)   | 409    | `DUPLICATE_TAG`                                                                                                          |
| Lifecycle stage changed between the check and the write | 409    | `STAGE_CONFLICT`                                                                                                         |
| Task status changed between the check and the write     | 409    | `STATUS_CONFLICT`                                                                                                        |
| Contact link changed between the check and the write    | 409    | `LINK_CONFLICT`                                                                                                          |
| `status` / `dueAt` on a non-task activity               | 400    | `TASK_ONLY_FIELD`                                                                                                        |
| A `before*` lifecycle hook returned invalid input       | 500    | `INVALID_HOOK_RESULT` (the log names the invalid fields only; [hooks guide](../guides/hooks.md))                         |
| The record changed after a `before*` hook checked it    | 409    | `RECORD_CONFLICT` (reload and retry; [hooks guide](../guides/hooks.md#6-transactions-and-after-commit))                  |
| Unexpected failure                                      | 500    | none: not caught; Better Auth logs it and returns a generic error                                                        |

Add new codes to `core/errors.ts` in the PR that first throws them.

## 5. Pagination

**Input** (`paginationSchema`, extend it per endpoint):

| Field    | Type                         | Rule                                                                      |
| -------- | ---------------------------- | ------------------------------------------------------------------------- |
| `limit`  | `number \| string` (decimal) | 1–100, default **25**. Out-of-range values are **rejected**, not clamped. |
| `cursor` | `string`                     | Opaque, 1–4096 chars, from a previous `nextCursor`.                       |

**Response** (`CrmPage<T>`): `{ items: T[]; nextCursor: string | null }`.
`nextCursor` is `null` on the last page. No total count (it would cost a
second query on every adapter); add a separate count endpoint if needed.

**Order.** Every list has a documented sort field (`createdAt` for most
lists, `occurredAt` or `createdAt` for activities, `slug` for tags,
the link's `createdAt` for relationship lists). Rows with the same sort
value are ordered by their `id`, in the same direction. The page order is
therefore a total order, and walking the pages returns every matching row
exactly once — on every database, also when many rows share a timestamp
(timeline entries written by one update, imported activities with one
`occurredAt`).

**Keyset cursors** (`findCrmPage`, `src/core/listing.ts`). A cursor holds
the last returned row's sort value and, when rows with the same value may
follow, its `id`. The next page starts strictly after that position, so
rows created or deleted between page requests never shift other rows across
pages: an existing row is neither repeated nor skipped (a row created
meanwhile appears only if it sorts after the cursor). The cursor also names
its sort field and direction; a cursor used with another `sortBy` or
`sortDirection`, a tampered cursor, or a cursor of the earlier offset format
is rejected with `400 INVALID_CURSOR`. Cursor values only ever add AND-ed
range clauses on the sort field and `id` to the already scoped query, so a
tampered cursor can never widen the result set.

**Implementation.** Better Auth's adapter sorts by one field only, and the
CRM combines clauses with AND only (scope, filters, list constraints), so
the `(field, id)` order is assembled from AND-only `findMany` calls:

1. rows after the cursor's value: `field > v` (`<` descending), sorted by
   `field`, `limit + 2` rows. Rows whose value is unique in this result are
   in their final order and are used as they are;
2. at the first value shared by several rows (or the last value of a full
   result, which may continue), that value's rows are read with
   `field = v`, sorted by `id` in the database (after the cursor's `id` when
   the previous page ended inside the group). Then step 1 continues after
   `v`.

A page needs one query when its sort values are unique, two when its
boundary falls inside a group of equal values, and more only when it spans
several such groups. `id` is compared and sorted by the database with one
collation, so the order is consistent with itself on every SQL database.
The memory adapter is the exception: it sorts strings with `localeCompare`
but compares them with `<`/`>`, and `eq` never matches a `Date`. As it scans
the whole table on every query anyway, its rows are read at once and paged
in JavaScript with the same order and cursors (`sortCrmItems`,
`paginateCrmItems`). Constrained relationship lists, which already read
all (at most 1000) rows of the parent, are paged the same way.

**Limitations.**

- Sort fields must be required columns (`null` is ordered differently by
  each database).
- Timestamps are compared at millisecond precision, the precision the CRM
  writes. Rows whose timestamps were written outside the CRM with
  sub-millisecond precision (PostgreSQL `timestamptz` keeps microseconds)
  can repeat at a page boundary when they share a millisecond.
- A walk across a change of the caller's list constraint (unconstrained ↔
  constrained) keeps the order of the sort field but may order tied rows
  differently (database collation vs. JavaScript).
- Tested on SQLite, PostgreSQL 16, MySQL 8.4 and MongoDB 7 (all three in
  CI) and the memory adapter. MySQL's default collation compares strings
  without case and accents; the order stays consistent because the database
  both sorts and compares, but ids that differ only in case count as equal
  (random 32-character ids make that practically impossible within one
  group of equal sort values).

## 6. Filtering

- **Explicit filters per endpoint.** Each list endpoint declares its filters
  as optional fields in its own Zod schema (`paginationSchema.extend({ stage, status })`).
  There is no generic query language and no client-supplied `where`.
- **Equality only for now.** `findCrmScopedPage(access, grant, { filters, where })`
  prepends the server-resolved **scope**, then AND-s the defined filters
  (`eq`), extra AND-only clauses and the policy's list constraint, and
  refuses rows of another scope.
  `findCrmPage` is the scope-unaware primitive underneath; endpoints never
  call it directly. `undefined`
  filters are skipped. An `OR` in the scope is refused because it could
  widen the result set.
- **Scope first, then filters.** The scope always comes from the access,
  never from a filter; a filter that names another scope's record simply
  matches nothing.
- **List authorization ([ADR 0025](../adr/0025-list-authorization.md)).**
  `authorizeCrmList(access, type)` asks the policy `<entity>:list` before any
  read. `true` lists the whole scope; a `CrmListConstraint`
  (`{ where: { ownerUserId } }`) is AND-ed into the query, so restricted
  pages stay full and cursors count only visible rows. Every returned record
  is then checked with `<entity>:read`; if one is denied the request fails
  with `403 FORBIDDEN` instead of dropping it (dropping would leak hidden
  records through short pages). See [security.md](security.md#list-authorization).
- Range or text filters are added per endpoint when a feature needs them,
  using only portable adapter operators.

## 7. Checklist for new CRM endpoints

1. Key `crm<Verb><Noun>`, path `/crm/<resource>/<action>`, `GET + query` for reads, `POST + body` for writes.
2. HTTP: `use: [sessionMiddleware]` and `crmSessionAccess`; server-only: `SERVER_ONLY_METADATA` and `crmTrustedAccess`.
3. Validate input with Zod, built from the shared primitives.
4. Address CRM records by id through `findCrmRecord` (or `findCrmRecordWhere` for a field unique within the scope); write `scopeId` only from `access.scopeId`.
5. Validate every referenced record with `assertCrmReference` (and again inside the write transaction with `assertCrmRecordInScope`), and every new join-table row with `assertCrmRelationshipAbsent`. Declare new references in the schema; deletes apply them through `applyCrmDeleteActions` ([relationships.md](relationships.md)).
6. Lists: `authorizeCrmList(access, type)` first, then `findCrmScopedPage` (or `findCrmRelatedPage` for a join table) with that grant, return `CrmPage<T>`. Any endpoint that returns records (or ids) of a type authorizes that type's `list`.
7. Lifecycle changes go through `checkTransition` (see [lifecycle.md](lifecycle.md)).
8. Tests: authorized path, denied path, unresolved scope, cross-scope isolation (lookups, lists, relationships), not-found indistinguishable from denied, invalid input.
