# 0025. List authorization: lists never expose records the caller cannot read

- **Status:** Accepted
- **Date:** 2026-11-28
- **Refines:** [0018](0018-tenant-scoped-access-and-list-contract.md) (list contract)

## Context

Before this decision, a list endpoint asked the policy one question,
`<entity>:list`, and returned every record of the scope that matched the
client's filters. A policy cannot express "users read only their own records"
for lists that way: it receives no filters and no rows. The MVP audit
reproduced the result. With a policy that allows `contact:list` and allows
`contact:read` only for `entity.ownerUserId === session.user.id`,
`crmGetContact` hid another user's contact (`404 CONTACT_NOT_FOUND`) and
`crmListContacts` returned it.

Eight paths enumerate records, not only the six named in the audit:
`crmListContacts`, `crmListCompanies`, `crmListDeals`, `crmListActivities`,
`crmListTags`, `crmListRecordTags` (tags of one record),
`crmListTaggedRecords` (records carrying a tag) and `crmListDealContacts`
(contacts of a deal).

Constraints:

- the adapter has no joins and no `OR` across groups we can rely on, and
  `findMany` sorts by one field;
- pagination uses opaque offset cursors (`core/listing.ts`), so dropping rows
  after the query would shorten pages and the cursor offset would count
  hidden rows. Both reveal that hidden records exist;
- policies must stay plain functions and the default must stay deny.

## Decision

1. **Invariant.** No list response contains a record whose `<entity>:read`
   the policy denies for that stored record.
2. **List constraints.** For a `<entity>:list` action, a policy may return a
   `CrmListConstraint` instead of `true`:
   `{ where: { ownerUserId: session.user.id } }`. Each entry is equality
   (string) or membership (string array, at most 1000 values, empty matches
   nothing) on a per-entity allow-list of fields (`CRM_LIST_CONSTRAINT_FIELDS`:
   `id`, ownership and relationship columns; never `scopeId`). Entries are
   AND-ed with the server-resolved scope and with the client's filters, so a
   constraint can only narrow a list. It is never read from the request. For
   every other action, anything but `true` still denies.
3. **Strict validation, fail closed.** An answer is a constraint only if it
   is a plain object with a `where` key. A constraint with any other key, an
   unknown field or a malformed value is a policy bug. The request fails with
   `500 INVALID_LIST_CONSTRAINT` and a server-side log line. Any other
   non-`true` answer is `403 FORBIDDEN`.
4. **Per-record read check.** Every record a list is about to return is
   checked in process with `<entity>:read` on the stored record, exactly as
   `findCrmRecord` would. If any is denied, the whole request fails with
   `403 FORBIDDEN` and a server-side warning. Silently dropping the record
   would leak hidden records through short pages and cursor offsets. This
   makes the invariant hold even for policies that were never updated.
5. **Grants.** `authorizeCrmList(access, type)` is the only way to obtain a
   `CrmListGrant`. `findCrmScopedPage` (entity lists) and
   `findCrmRelatedPage` (relationship lists) refuse a grant they did not
   issue for the same access, so a list cannot be read unauthorized.
6. **Relationship lists** authorize the listed record type:
   `crmListTaggedRecords` needs `<entity>:list`, `crmListRecordTags` needs
   `tag:list`, and `crmListDealContacts` now needs `contact:list`, which is
   new. The parent record still needs `<parent>:read`. Without a constraint,
   the join table is paginated directly. With one, the constraint applies to
   the target table, which cannot be joined. The parent's rows are read (at
   most `CRM_LIST_CONSTRAINT_MAX_ROWS` = 1000, else
   `403 LIST_CONSTRAINT_LIMIT`), the visible targets are resolved in one
   scoped, constrained query, and the visible rows are paginated in memory,
   so cursors count visible rows only.

## Alternatives considered

- **Filter unreadable rows after the query.** Simple, but pages shrink or
  come back empty with a `nextCursor`, and the offset cursor counts hidden
  rows, which leaks their existence and number. Rejected as the enforcement
  mechanism. Kept only as a fail-closed assertion (decision 4).
- **Pass the client's filters to the policy and let it deny.** The policy
  can only refuse. It cannot make "list my records" the default, and
  clients would have to know which filter the policy expects.
- **A built-in owner filter.** It solves only `ownerUserId` on contacts and
  hard-codes one policy shape. Rejected per the audit's guidance.
- **Policy-supplied adapter `Where[]`.** It would let a policy use `OR`,
  `ne` and arbitrary fields that could widen the scope or depend on adapter
  semantics. The allow-listed, AND-only shape is portable and cannot widen.
- **A separate `authorizeList` option.** It would keep two policies in
  sync by hand. Returning a constraint from the same policy keeps the rule
  next to the matching `read` rule.

## Consequences

- Policies that restrict `read` must return a matching constraint for
  `list`. Until they do, their lists fail with `403` instead of leaking.
  Policies that return `true` for reads are unaffected.
- `crmListDealContacts` requires `contact:list` (breaking for policies that
  granted deal access only).
- The constraint language is AND-only. "Owner is me **or** unassigned" needs
  an `id` membership list computed by the policy (≤ 1000 ids) or a
  later extension. A restricted relationship list is limited to 1000 rows
  per parent.
- A failed per-record check reveals, to a caller allowed to list, that some
  unreadable record matched the request. That is far less than the record
  itself, and it only happens when the policy is inconsistent.
- Per-record checks call the policy once per returned record (at most 100
  per page, in process, member lookups cached). Policies should keep `read`
  checks cheap.
