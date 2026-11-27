# CRM API foundation

> **Status:** ✅ implemented foundation, no CRUD endpoints yet. This is the
> contract that the Contacts, Accounts and Deals endpoints must follow.
> Decision record: [ADR 0018](../adr/0018-tenant-scoped-access-and-list-contract.md).

| Concern                     | Where                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization               | `src/permissions/authorize.ts`, `src/permissions/statements.ts`                                                                             |
| Tenant-scoped access        | `src/core/access.ts`                                                                                                                        |
| Lists (filters, pagination) | `src/core/listing.ts`                                                                                                                       |
| Shared input schemas        | `src/validation/primitives.ts`                                                                                                              |
| Error codes                 | `src/core/errors.ts`                                                                                                                        |
| Tests                       | `tests/unit/permissions.test.ts`, `tests/unit/listing.test.ts`, `tests/integration/access.test.ts`, `tests/type-tests/foundation.test-d.ts` |

`tests/helpers/access-probe.ts` is a test-only plugin whose endpoints show the
intended endpoint shape end to end. Copy from it.

## 1. Authorization

Unchanged principles ([ADR 0011](../adr/0011-secure-by-default-authorization.md)):
deny by default, the `authorize` policy must return exactly `true`, HTTP and
server-only surfaces have different trust.

**Callers are explicit.** Every endpoint builds a `CrmAccess` first:

| Endpoint kind                                     | Constructor                      | Policy           | Missing session                       |
| ------------------------------------------------- | -------------------------------- | ---------------- | ------------------------------------- |
| HTTP (`crmPath(...)`, `use: [sessionMiddleware]`) | `crmSessionAccess(ctx, options)` | always consulted | `401 UNAUTHORIZED` (defense in depth) |
| Server-only (`SERVER_ONLY_METADATA`, no path)     | `crmTrustedAccess(ctx, options)` | not consulted    | n/a                                   |

**Policy context** (`CrmAuthorizeContext`):

| Field                          | Meaning                                                                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`                       | `"<resource>:<action>"` from `crmStatements`. `contact`, `account` and `deal` now have a separate **`list`** action: reading one subject never implies enumerating.                                                                                     |
| `session`                      | Caller's Better Auth session.                                                                                                                                                                                                                           |
| `subject`                      | Tenant of the target: `{ userId }` or `{ organizationId }`. For id-addressed records it is **derived from the stored record**, never from input. Absent for collection-wide actions and for records not linked to a tenant (a deal without an account). |
| `entity`                       | `{ type, id, ownerUserId? }` when the action concerns one stored record.                                                                                                                                                                                |
| `getOrganizationMember(orgId)` | The caller's `member` row from Better Auth's `organization` plugin (same lookup as Better Auth's `requireOrgRole`), memoized per request. `null` if not a member or the plugin is not installed. `role` is the raw, possibly comma-separated, string.   |

Example policy (staff can do everything; members work on their
organization's deals; users read their own contact):

```ts
authorize: async ({ action, session, subject, getOrganizationMember }) => {
  if (isStaff(session.user)) return true;
  if (!subject) return false; // collection-wide or tenant-less records: staff only
  if ("userId" in subject) return action === "contact:read" && subject.userId === session.user.id;
  return (
    action.startsWith("deal:") && (await getOrganizationMember(subject.organizationId)) !== null
  );
};
```

The plugin ships no default policy and no permission DSL. Roles built with
`crmAccessControl.newRole(...)` remain an option inside the policy.

## 2. Tenant isolation

The CRM is an **operator CRM** ([multi-tenancy.md](multi-tenancy.md)): users
and organizations are the CRM's _subjects_, not owners of separate CRMs. The
"tenant" of a record is the Better Auth identity it describes. No new tenancy
columns or tables exist.

| Record                                | Tenant (`subject`)                                                         |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `crmContact`                          | `{ userId }`                                                               |
| `crmAccount`                          | `{ organizationId }`                                                       |
| `crmDeal`                             | `{ organizationId }` of its account, if `accountId` is set; otherwise none |
| notes, activities, tag assignments ⏳ | the tenant of the contact/account/deal they attach to                      |

Access helpers (`src/core/access.ts`):

| Helper                                                   | Use for                                                                                      | Not found / denied                                                  |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `authorizeCrmAction(access, { action, subject? })`       | Collection actions (`deal:list`) and subject-addressed input. Runs **before** any read.      | `403 FORBIDDEN`                                                     |
| `findCrmSubjectRecord(access, { subject, action })`      | Contact of a user / account of an organization (the preferred addressing). Authorizes first. | `403 FORBIDDEN`, then `404 CONTACT_NOT_FOUND` / `ACCOUNT_NOT_FOUND` |
| `findCrmRecord(access, { type, id, action })`            | Any id-addressed contact/account/deal. Loads, derives the tenant, authorizes.                | `404 <ENTITY>_NOT_FOUND` for **both** missing and denied            |
| `assertCrmReference(access, { type, id, action })`       | The _other_ side of a relationship in a write.                                               | `400 INVALID_REFERENCE` for both missing and denied                 |
| `assertCrmRelationshipAbsent(adapter, { model, where })` | Before inserting a relationship row.                                                         | `409 DUPLICATE_RELATIONSHIP`                                        |

Rules:

1. **No id-only access.** A handler never reads a record by id with the raw
   adapter and returns it. It goes through `findCrmRecord`, which applies the
   policy to the record's actual tenant.
2. **Existence is not observable.** Id-addressed lookups answer "missing" and
   "not yours" identically. Subject-addressed lookups authorize before
   reading, so `FORBIDDEN` reveals nothing either.
3. **Relationships check both sides.** Load the primary record with the write
   action (`deal:update`), then the referenced record with at least its read
   action (`contact:read`). Both must be in the caller's permitted context.
4. **Disabled modules** behave as "not found" / "invalid reference".
5. **Trusted callers** skip the policy but still use the same lookups.
   Existing server-only deal endpoints read by id, which is acceptable for
   that surface.

## 3. Validation

- Endpoint input is a Zod schema passed to `createAuthEndpoint`'s `body` /
  `query`. Better Auth rejects invalid input with **HTTP 400** before the
  handler runs (code `VALIDATION_ERROR` on current Better Auth versions).
- Reuse `src/validation/primitives.ts`: `idSchema` (opaque, 1–255 chars),
  `crmSubjectSchema` (exactly one of `userId` / `organizationId`),
  `paginationSchema`. Module schemas live in `modules/<m>/validation.ts`.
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

| Situation                                              | Status | Code                                                              |
| ------------------------------------------------------ | ------ | ----------------------------------------------------------------- |
| Schema validation failure                              | 400    | Better Auth's (`VALIDATION_ERROR`)                                |
| Invalid cursor                                         | 400    | `INVALID_CURSOR`                                                  |
| Invalid subject                                        | 400    | `INVALID_SUBJECT`                                                 |
| Unknown stage / disallowed transition                  | 400    | `INVALID_STAGE` / `INVALID_TRANSITION`                            |
| Pipeline mismatch / unconfigured                       | 400    | `PIPELINE_MISMATCH` / `PIPELINE_NOT_CONFIGURED`                   |
| Referenced record missing or inaccessible              | 400    | `INVALID_REFERENCE`                                               |
| No session                                             | 401    | `UNAUTHORIZED` (Better Auth's `sessionMiddleware` answers first)  |
| Policy denies a subject-addressed or collection action | 403    | `FORBIDDEN`                                                       |
| Id-addressed record missing **or** denied              | 404    | `CONTACT_NOT_FOUND` / `ACCOUNT_NOT_FOUND` / `DEAL_NOT_FOUND`      |
| Relationship already exists                            | 409    | `DUPLICATE_RELATIONSHIP`                                          |
| Unexpected failure                                     | 500    | none: not caught; Better Auth logs it and returns a generic error |

Add new codes to `core/errors.ts` in the PR that first throws them.

## 5. Pagination

**Input** (`paginationSchema`, extend it per endpoint):

| Field    | Type                         | Rule                                                                      |
| -------- | ---------------------------- | ------------------------------------------------------------------------- |
| `limit`  | `number \| string` (decimal) | 1–100, default **25**. Out-of-range values are **rejected**, not clamped. |
| `cursor` | `string`                     | Opaque, 1–256 chars, from a previous `nextCursor`.                        |

**Response** (`CrmPage<T>`): `{ items: T[]; nextCursor: string | null }`.
`nextCursor` is `null` on the last page. No total count (it would cost a
second query on every adapter); add a separate count endpoint if needed.

**Implementation** (`findCrmPage`): one `adapter.findMany` with `where`,
`sortBy`, `limit + 1` and `offset`. These options exist in every supported
Better Auth version and every adapter. The cursor currently encodes an offset
(`base64url("o:<n>")`); because it is opaque, it can move to keyset
pagination later without changing the public contract. A tampered cursor
can only change the offset within the already-scoped query: it can never
widen the result set. Every list must pass a deterministic `sortBy`
(prefer `createdAt`). Rows inserted or deleted between page requests can
shift offsets: this is the accepted trade-off of the first version.

## 6. Filtering

- **Explicit filters per endpoint.** Each list endpoint declares its filters
  as optional fields in its own Zod schema (`paginationSchema.extend({ stage, status })`).
  There is no generic query language and no client-supplied `where`.
- **Equality only for now.** `crmListWhere(scope, filters)` AND-s the
  server-built tenant **scope** with the defined filters (`eq`). `undefined`
  filters are skipped. An `OR` in the scope is refused because it could
  widen the result set.
- **Scope first, then filters.** The scope comes from the authorized subject
  (e.g. `accountId` of the requested organization). A list without a subject
  is operator-wide and needs a policy that allows the action without a
  subject.
- **One authorization per list.** Lists are authorized once with
  `authorizeCrmAction({ action: "<entity>:list", subject })`, then the query
  is constrained to that scope. Results are not filtered row by row by the
  policy, which would break pagination.
- Range or text filters are added per endpoint when a feature needs them,
  using only portable adapter operators.

## 7. Checklist for new CRM endpoints

1. Key `crm<Verb><Noun>`, path `/crm/<resource>/<action>`, `GET + query` for reads, `POST + body` for writes.
2. HTTP: `use: [sessionMiddleware]` and `crmSessionAccess`; server-only: `SERVER_ONLY_METADATA` and `crmTrustedAccess`.
3. Validate input with Zod, built from the shared primitives.
4. Address subjects by `{ userId }` / `{ organizationId }`; address CRM-owned records by id through `findCrmRecord`.
5. Validate every referenced record with `assertCrmReference`, and every new relationship with `assertCrmRelationshipAbsent`.
6. Lists: `authorizeCrmAction(<entity>:list)`, scope, `crmListWhere`, `findCrmPage`, return `CrmPage<T>`.
7. Lifecycle changes go through `checkTransition` (see [lifecycle.md](lifecycle.md)).
8. Tests: authorized path, denied path, cross-tenant isolation (another user and another organization), not-found indistinguishable from denied, invalid input.
