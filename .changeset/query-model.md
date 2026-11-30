---
"@gosiedigital/better-auth-crm": patch
---

**Query model** (ADR 0033): `crmQueryContacts`, `crmQueryCompanies` and
`crmQueryDeals` (`POST /crm/<entity>/query`) filter records with one
validated language over standard fields and custom attributes.

- `and` / `or` groups, nesting depth 4, at most 20 conditions.
- Operators: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`,
  `contains`, `startsWith`, `endsWith`, `isNull`, `isNotNull`. Each is
  checked against the field's type, and values are checked too.
- Missing values never match a comparison, on every database.
- Sorting by `createdAt`, `updatedAt` and `name`; the same keyset cursor as
  every list.

Authorization is that of the entity's list endpoint: `<entity>:list` with
the policy's list constraint, and `<entity>:read` per record. No OR clause is
ever passed to the database adapter, so scope isolation does not depend on
how an adapter combines connectors. Conditions the final query cannot answer
(attributes, `or` groups) are evaluated to bounded id sets: above 5,000
matches a query fails with `400 QUERY_TOO_BROAD`. New error codes:
`INVALID_QUERY`, `QUERY_TOO_BROAD`. Additive; the existing list endpoints are
unchanged.
