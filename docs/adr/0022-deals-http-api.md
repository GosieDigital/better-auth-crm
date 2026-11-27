# 0022. Deals HTTP API and deal relationships

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Deals had a schema, lifecycle integration and two **server-only** endpoints
(`crmCreateDeal`, `crmMoveDealStage`): path-less, no session, no `authorize`,
with trusted code naming the CRM scope in the body (`scopeId`). Contacts and
companies already had full HTTP APIs with session, server-resolved scope and
the policy (ADR 0018–0020), and ADR 0021 deferred the deal ↔ contact and
deal → company endpoints to the Deals API.

Completing deals raised four questions:

1. Keep the server-only endpoints next to new HTTP ones, or replace them?
2. How is a deal's company set, and how are contacts linked?
3. Who may assign a deal's owner?
4. What may `crmUpdateDeal` change, given that stage moves have their own
   rules (transitions, `status`, `closedAt`, lifecycle events)?

## Decision

1. **Deals are an HTTP API, like contacts and companies.** Every deal
   endpoint uses `sessionMiddleware` and `crmSessionAccess`: the scope is
   resolved server-side and every action goes through `authorize`
   (deny-by-default). The server-only `crmCreateDeal` / `crmMoveDealStage`
   are **replaced** (same keys, now HTTP routes under `/crm/deal/*`, no
   `scopeId` input). Trusted server code calls them through `auth.api.*`
   with the acting user's `headers`. The package is unreleased (0.0.0), so
   this is the moment to remove the second, policy-free path rather than
   keep two surfaces with different trust. A trusted variant can come back
   later as a separate, explicitly server-only endpoint if a use case needs
   it (imports, automation).
2. **Relationships follow ADR 0021 and are owned by the Deals API.**
   - Deal → company (0..1) is the `companyId` field of `crmCreateDeal` /
     `crmUpdateDeal` (no separate "set company" endpoint), and a
     `crmListDeals` filter — the same shape as contact → company.
   - Deal ↔ contact (n..m) is managed with `crmLinkDealContact` /
     `crmUnlinkDealContact` and read with `crmListDealContacts`, all
     authorized as `deal:update` / `deal:read` on the deal plus `contact:read`
     on the linked contact. Duplicates are `409 DUPLICATE_RELATIONSHIP`.
   - Every new reference is validated with `assertCrmReference` and
     re-checked inside the write transaction (`assertCrmRecordInScope`).
   - Delete uses `applyCrmDeleteActions`; no hand-written delete list.
3. **Owner assignment is a separate permission, `deal:assign`**, like
   `contact:assign` and `company:assign`. It is checked with the target user
   as `targetUserId` on create (when an owner is given) and on every owner
   change, including unassigning (`targetUserId: null`). The user must exist
   and is re-checked inside the transaction.
4. **`crmUpdateDeal` changes everything except pipeline, stage and status.**
   Stage changes go only through `crmMoveDealStage`, so transition rules,
   `status`, `closedAt`, lifecycle activities and `deal.won` / `deal.lost`
   have a single owner. A deal never changes pipeline.

## Alternatives considered

- **Keep the server-only endpoints and add HTTP ones under other names**
  (e.g. `crmCreateDealTrusted`). Two ways to write deals with different
  security, one of which skips the policy entirely. Rejected while nothing
  depends on it.
- **A generic `crmLinkRelationship` endpoint.** Rejected in ADR 0021.
- **`crmSetDealCompany` endpoint.** Duplicates `companyId` on update, as the
  contact → company link endpoint would have (ADR 0021). Rejected.
- **Stage in `crmUpdateDeal`.** Two paths into the lifecycle with subtly
  different checks. Rejected.
- **Updating a link's `role` in place.** Not needed yet; unlink and link
  again. Can be added as `crmUpdateDealContact` without breaking anything.

## Consequences

- Breaking (unreleased): `crmCreateDeal` / `crmMoveDealStage` need a session
  and a policy allowing `deal:create` / `deal:update`, and no longer accept
  `scopeId`. The changeset says so.
- `authClient.crm.deal.*` exists when the server has a pipeline;
  `crmClient<typeof models>()` keeps stages typed.
- `deal:assign` is a new statement in `crmStatements`; policies that allowed
  "everything" keep working, narrower policies must grant it to assign owners.
- Not covered: concurrent duplicate links on Better Auth 1.6 (no compound
  unique index there; on ≥ 1.7 the index rejects the second insert with a
  database error, not `409`), and adapters other than SQLite and memory are
  not tested.
