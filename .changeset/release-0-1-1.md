---
"@gosiedigital/better-auth-crm": patch
---

First published release. `0.1.0` was versioned but never published to npm;
`0.1.1` contains everything described under 0.1.0 plus these fixes from a
security and correctness review:

- **Deal ↔ contact links:** `crmLinkDealContact` re-checks the deal inside
  its write transaction. A deal already deleted at that point is
  `404 DEAL_NOT_FOUND` and nothing is written (previously: an orphaned link
  and timeline entry on MySQL and the memory adapter, a raw 500 elsewhere). A
  delete that commits after the re-check is still a race; see Known
  limitations.
- **Contact ↔ user links are compare-and-set:** `crmLinkContactUser` and
  `crmUnlinkContactUser` no longer overwrite or clear a link that changed
  concurrently; they return the new `409 LINK_CONFLICT` (reload and retry).
- **Deal amounts** are limited to `0`…`CRM_DEAL_AMOUNT_MAX` (2,147,483,647
  minor units, new export), the range PostgreSQL and MySQL store. Larger
  amounts are rejected with `400` on every database instead of failing with a
  500 on PostgreSQL and MySQL.
- **Event handler failures are logged** to Better Auth's logger (`error`
  level). They still never fail the write.
- **`authorize` must be a function:** any other non-null value now fails at
  `crm()` with `CrmConfigurationError` instead of a 500 on every request.

**Known limitations** (documented, not regressions): a delete racing a write
that references the deleted record can leave an orphaned reference on MySQL
and fails with a raw database error on PostgreSQL; concurrent links of one
user to two contacts in a scope can both succeed on PostgreSQL and MySQL.
