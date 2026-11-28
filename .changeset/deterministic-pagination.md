---
"better-auth-crm": minor
---

Fix: list pagination is deterministic. Walking the pages of a list returns
every record exactly once, also when many records share the sort value.

Previously the cursor encoded an offset and the database sorted by one field
only. Records with the same sort value (for example the same `createdAt`, or
activities with the same `occurredAt`) had no defined order, so on
PostgreSQL a walk over the pages could return one record twice and skip
another. Records created or deleted between page requests also shifted the
following pages.

- Ties are now ordered by record `id`, in the list's sort direction.
- Cursors are keyset cursors: the next page starts after the previous page's
  last record, so records created or deleted between requests no longer
  shift other records across pages.
- Applies to `crmListContacts`, `crmListCompanies`, `crmListDeals`,
  `crmListActivities`, `crmListTags`, `crmListRecordTags`,
  `crmListTaggedRecords` and `crmListDealContacts`. Inputs, response shape
  (`{ items, nextCursor }`), sort orders and filters are unchanged.
- The maximum `cursor` length is now 4096 characters (was 256).

Breaking (opaque cursor format):

- Cursors issued by earlier versions are rejected with `400 INVALID_CURSOR`;
  restart the walk from the first page.
- A cursor is only valid for the sort it was issued for: reusing an
  activities cursor with another `sortBy` or `sortDirection` is rejected
  with `400 INVALID_CURSOR`.
