---
"better-auth-crm": minor
---

Deals HTTP API and deal relationships (ADR 0022).

- **Breaking:** `crmCreateDeal` and `crmMoveDealStage` are now HTTP endpoints
  (`/crm/deal/create`, `/crm/deal/move-stage`) with session, server-resolved
  CRM scope and the `authorize` policy, like contacts and companies. They no
  longer accept `scopeId` and are no longer policy-free: server code passes the
  acting user's `headers`, and the policy must allow `deal:create` /
  `deal:update`. This replaces the server-only deal endpoints described in
  earlier changesets.
- New endpoints (also on `auth.api` and `authClient.crm.deal.*` when a
  pipeline is configured): `crmGetDeal`, `crmListDeals` (filters: pipeline,
  stage, status, owner, company, creation date; cursor pagination),
  `crmUpdateDeal` (every field except pipeline/stage/status), `crmDeleteDeal`,
  `crmLinkDealContact`, `crmUnlinkDealContact`, `crmListDealContacts`.
- Deals can belong to one company (`companyId` on create/update, needs
  `company:read` on a company of the same scope) and relate to any number of
  contacts (`crmDealContact`, needs `contact:read`; duplicates are
  `409 DUPLICATE_RELATIONSHIP`). References are re-checked inside the write
  transaction.
- New `deal:assign` action: assigning, reassigning or unassigning a deal's
  owner requires it (with `targetUserId`).
- Deleting a deal removes its contact links, tag assignments, activities and
  notes through the declared referential actions; contacts and companies are
  kept.
- New events `deal.updated`, `deal.deleted`, `deal.contactLinked`,
  `deal.contactUnlinked`; new activities `crm.deal.updated`,
  `crm.deal.owner_changed`, `crm.deal.company_changed`,
  `crm.deal.contact_linked`, `crm.deal.contact_unlinked` (ids and field names
  only).
