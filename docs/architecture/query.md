# Query model

> **Status:** ✅ Implemented in 0.1.2. Design:
> [ADR 0033](../adr/0033-custom-attributes-query-model-and-segments.md).
> Segments, which store query filters, follow in their own PR.

One validated filter language for contacts, companies and deals, over their
standard fields and their [custom attributes](custom-attributes.md):

```ts
const page = await authClient.crm.contact.query({
  filter: {
    and: [
      { field: "lifecycleStage", op: "eq", value: "customer" },
      { field: "attributes.seats", op: "gte", value: 10 },
      {
        or: [
          { field: "email", op: "endsWith", value: "@acme.com" },
          { field: "attributes.plan", op: "in", value: ["pro", "enterprise"] },
        ],
      },
    ],
  },
  sortBy: { field: "createdAt", direction: "desc" },
  limit: 25,
});
// { items: CrmContact[], nextCursor: string | null }
```

| Endpoint            | Path                      | Client                         |
| ------------------- | ------------------------- | ------------------------------ |
| `crmQueryContacts`  | `POST /crm/contact/query` | `authClient.crm.contact.query` |
| `crmQueryCompanies` | `POST /crm/company/query` | `authClient.crm.company.query` |
| `crmQueryDeals`     | `POST /crm/deal/query`    | `authClient.crm.deal.query`    |

Body: `{ filter?, sortBy?, limit?, cursor? }`. Each query endpoint exists
whenever its record type's module is enabled. Records come back exactly as
the entity's list endpoint returns them, with `attributes` when custom
attributes are enabled.

## Filters

```ts
type CrmQueryFilter =
  | { field: string; op: CrmQueryOperator; value?: CrmQueryValue | CrmQueryValue[] }
  | { and: CrmQueryFilter[] }
  | { or: CrmQueryFilter[] };
```

`field` is a standard field of the record type, or `attributes.<key>` for a
custom attribute of the scope.

| Record type | Standard fields                                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| contact     | `id`, `firstName`, `lastName`, `email`, `phone`, `jobTitle` (string); `ownerUserId`, `linkedUserId`, `companyId` (id); `lifecycleStage` (configured stages); `createdAt`, `updatedAt` (date)  |
| company     | `id`, `name`, `domain`, `industry`, `website`, `phone` (string); `ownerUserId` (id); `lifecycleStage`; `createdAt`, `updatedAt`                                                               |
| deal        | `id`, `name`, `currency` (string); `amount` (number); `pipeline`, `stage`, `status` (enum); `expectedCloseDate`, `closedAt`, `createdAt`, `updatedAt` (date); `ownerUserId`, `companyId` (id) |

`companyId` exists with the companies module, `lifecycleStage` with a
lifecycle model. Long text fields (`description`) and `scopeId` cannot be
filtered.

| Operator                             | string | id  | enum | number | date | boolean | multiEnum |
| ------------------------------------ | :----: | :-: | :--: | :----: | :--: | :-----: | :-------: |
| `eq`, `neq`                          |   ✓    |  ✓  |  ✓   |   ✓    |  ✓   |    ✓    |           |
| `gt`, `gte`, `lt`, `lte`             |        |     |      |   ✓    |  ✓   |         |           |
| `in`, `notIn` (list of 1–100)        |   ✓    |  ✓  |  ✓   |   ✓    |      |         | `in` only |
| `contains`, `startsWith`, `endsWith` |   ✓    |     |      |        |      |         |           |
| `isNull`, `isNotNull` (no value)     |   ✓    |  ✓  |  ✓   |   ✓    |  ✓   |    ✓    |     ✓     |

- **Value types** are checked against the field. Enums must be configured
  stages, pipelines or statuses, or the attribute's options. Dates are
  `Date`s or ISO 8601 date-times (`2027-03-31T00:00:00Z`).
- **`multiEnum` `in`** matches records that have any of the given options.
- **Missing values never match a comparison**, including `neq` and `notIn`,
  on every database, as in SQL. To include them for a standard field, add
  `{ field, op: "isNull" }` in an `or`. On a custom attribute, `isNull` is
  accepted only at the top level of a filter: as the whole filter, or in
  its top-level `and` (also in `and` groups nested in it), never under an
  `or`, where it is rejected with `400 INVALID_QUERY` (see
  [How a query runs](#how-a-query-runs)). The CRM adds `ne null` to every
  comparison, so MongoDB and the memory adapter behave like SQL databases.
- **Pattern values** must not contain `%`, `_` or `\`. SQL databases would
  treat them as wildcards, and the adapter cannot escape them. Case
  sensitivity follows the database: PostgreSQL and MongoDB are
  case-sensitive, SQLite (ASCII) and MySQL's default collation are not.
  Contact emails are stored lower-case.
- **No `not`.** Use the negated operators (`neq`, `notIn`, `isNull`). A
  general NOT would need the complement of a set, which the adapter cannot
  express without reading the whole scope.
- **Bounds** (`CRM_QUERY_LIMITS`): nesting depth 4, 20 conditions, 100
  values per list, 255 characters per string. Anything else is
  `400 INVALID_QUERY`, with a message naming the field or operator.

## Sorting and pagination

`sortBy.field`: `createdAt` (default, `desc`), `updatedAt`, and `name` for
companies and deals. Pages use the same opaque keyset cursor as every list:
pass `nextCursor` back with the **same** filter and sort. Sorting by
attributes is not supported.

## Authorization

A query is a list. It needs exactly what the record type's list endpoint
needs:

- `<entity>:list`, authorized before any read. A list constraint returned
  by the policy is AND-ed with the filter, so a filter can never widen it.
- `<entity>:read` on every returned record. As for lists, a page containing
  an unreadable record fails closed with `403`
  ([ADR 0025](../adr/0025-list-authorization.md)).

The scope is resolved server-side and is never part of a filter. Records,
attribute definitions and values of other scopes cannot match: another
scope's attribute key is `400 INVALID_QUERY`.

## How a query runs

1. Top-level `and` conditions on standard fields become AND clauses of one
   paginated query, next to the scope clause and the list constraint.
2. Everything else becomes a set of record ids: attribute conditions are one
   indexed query on `crmAttributeValue` each, and `or` groups are evaluated
   condition by condition. AND intersects, OR unites. The page query then
   adds `id in (…)`. A top-level `isNull` on an attribute becomes
   `id not_in (records that have a value)`; inside an `or` it is rejected,
   because it would need a complement.
3. **No OR clause is ever sent to the database adapter.** Adapters combine
   mixed AND/OR clause lists differently. Kysely groups them as
   `(AND…) AND (OR…)`, but Better Auth's memory adapter evaluates them left to
   right, `(a AND b) OR c`, which would widen the scope clause. Evaluating OR
   in the CRM keeps scope isolation independent of the adapter.
4. A **restricted list constraint** is applied first: attribute sets are
   computed only among the records the caller may list.

**Cost bound.** One evaluated set may hold at most 5,000 records
(`CRM_QUERY_LIMITS.maxMatches`). Above that the query fails with
`400 QUERY_TOO_BROAD`. Narrow it, typically with a more selective attribute
condition or fewer `or` alternatives. Because of step 4, this error never
reveals how many records the caller cannot list. A query runs at most one
database query per condition, plus one for the constraint and the page
reads.

Plain top-level AND filters on standard fields have no such bound: they are
a single paginated query, like the list endpoints.

**Rate limiting.** Query endpoints are ordinary CRM routes under Better
Auth's limiter (`/crm/contact/query`, …). They do more work per request than
a list, so consider a tighter `customRules` entry for them
([security.md](security.md)).

## Adapters

Verified on SQLite, PostgreSQL 16, MySQL 8.4, MongoDB 7 and the memory
adapter (`tests/integration/query.test.ts`).

On the memory adapter, `startsWith` / `endsWith` on standard fields are
evaluated by the CRM. That adapter evaluates every clause and fails on
missing values with those two operators.
