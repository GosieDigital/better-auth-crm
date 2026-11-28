---
"better-auth-crm": minor
---

Owners and linked users must now belong to the request's CRM scope (audit F4,
ADR 0026). Before, `ownerUserId` (contacts, companies, deals, activity
records) and a contact's `linkedUserId` (create, `crmLinkContactUser`) were
only checked to exist, so a user of another organization or tenant could be
assigned or linked.

- New optional `scope.isUserInScope({ userId, scopeId, reference, adapter })`
  on `CrmScopeOptions` (`reference`: `"owner"` | `"linkedUser"`). Only an exact
  `true` admits the user. New exported types: `CrmScopeUserContext`,
  `CrmUserReferenceKind`.
- `crmOrganizationScope()` implements it with Better Auth organization
  membership: owners and linked users must be members of the active
  organization.
- **Behavior change:** a custom `scope` with only `resolve` now fails closed:
  assigning or linking any user other than the caller returns
  `400 INVALID_REFERENCE`. Implement `isUserInScope` with the same membership
  data as `resolve`. Single-tenant mode (no `scope`) is unchanged.
- Unknown and out-of-scope users get the same `400 INVALID_REFERENCE`. The
  check runs after authorization and again inside the write transaction.
  Clearing a reference, user-deletion cleanup and actor attribution are not
  affected.
