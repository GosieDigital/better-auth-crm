---
"better-auth-crm": minor
---

Security: lists never return records the caller may not read (ADR 0025).

Previously a list endpoint was authorized once with `<entity>:list` and
returned every matching record of the scope, even records the policy denied
`<entity>:read` for (for example "users read only their own contacts").

- An `authorize` policy may now answer a `<entity>:list` action with a list
  constraint instead of `true`:
  `{ where: { ownerUserId: session.user.id } }`. Equality or membership
  (string array, max 1000) on allow-listed fields (`CRM_LIST_CONSTRAINT_FIELDS`),
  AND-ed with the scope and the client's filters. It can only narrow a list.
  New type `CrmListConstraint`; `CrmAuthorize` may return it.
- Every list checks `<entity>:read` on each returned record. If one is
  denied, the request fails with `403 FORBIDDEN` rather than leaking it or
  shortening the page.
- Applies to `crmListContacts`, `crmListCompanies`, `crmListDeals`,
  `crmListActivities`, `crmListTags`, `crmListRecordTags`,
  `crmListTaggedRecords` and `crmListDealContacts`.
- New error codes: `INVALID_LIST_CONSTRAINT` (500, malformed constraint) and
  `LIST_CONSTRAINT_LIMIT` (403, a constrained relationship list with more than
  `CRM_LIST_CONSTRAINT_MAX_ROWS` = 1000 rows).

Breaking:

- Policies that deny `read` for some records but return `true` for `list`
  now get `403` on lists that would include those records. Return a matching
  list constraint.
- `crmListDealContacts` now also requires `contact:list`.
