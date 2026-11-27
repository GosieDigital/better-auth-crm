# CRM scope (multi-tenancy)

> Decision record: [ADR 0019](../adr/0019-independent-crm-domain-and-scope.md).

## Four separate concepts

| Concept               | What it answers                       | Where it lives                                        |
| --------------------- | ------------------------------------- | ----------------------------------------------------- |
| **CRM identity**      | Who is this contact / account?        | The CRM record's own fields (`firstName`, `name`, …)  |
| **Authentication**    | Who is calling, and can they log in?  | Better Auth `user` / `session`                        |
| **Ownership**         | Which operator is responsible?        | `ownerUserId` (a Better Auth user acting as operator) |
| **Scope (isolation)** | Which CRM does this record belong to? | `scopeId` on every CRM-owned record                   |

None of them is derived from another. A contact is not a user, a scope is
not a user, and a scope is not necessarily an organization.

## What a scope is

A scope is an **opaque, application-defined string** stored as `scopeId` on
every CRM-owned record (contacts, accounts, deals, activities, notes, tags).
It can mean whatever your product needs:

- one CRM for the whole application (single-scope mode, the default);
- a SaaS tenant or workspace;
- an agency's client workspace;
- a sales team or business unit;
- a Better Auth organization.

The plugin owns **no** workspace/tenant table and no membership model. It
does not claim to be a tenant-management system: creating workspaces,
inviting members and assigning roles stay in your application (or in Better
Auth's `organization` plugin).

## Resolving the scope

The scope of every HTTP request is resolved **server-side**:

```ts
crm({
  // 1. Default: omit `scope` → single-scope mode, every record in "default".

  // 2. Better Auth organizations as the scope source (membership re-checked):
  scope: crmOrganizationScope(),

  // 3. Your own resolver, e.g. a workspace chosen by the client and verified:
  scope: {
    async resolve({ session, headers }) {
      const workspaceId = headers?.get("x-workspace-id");
      if (!workspaceId) return null;
      return (await isWorkspaceMember(session.user.id, workspaceId)) ? workspaceId : null;
    },
  },
});
```

The resolver receives `{ session, headers, getOrganizationMember }` — never
the request body or query. Returning `null`, `undefined` or `""` denies the
request with `403 SCOPE_NOT_RESOLVED` before any database read or policy call.

> ⚠️ If the client selects the scope (a header, a cookie, a subdomain), the
> resolver **must verify** that the caller may use it. The resolver is a
> trust boundary; the `authorize` policy additionally receives the resolved
> `scope` and can apply finer rules.

Trusted, server-only endpoints (deal writes today) have no session; trusted
code names the scope explicitly with `scopeId`. It is optional in
single-scope mode (and must then be `"default"`) and required when a
resolver is configured (`400 INVALID_SCOPE` otherwise).

## Isolation rules (apply to every endpoint)

1. **HTTP endpoints always authenticate** (`sessionMiddleware`), resolve the
   scope and authorize. With no `authorize` policy every action is denied:
   a session alone never grants access.
2. **Scope is structural.** Every lookup adds `scopeId = <resolved scope>` to
   its `where` (`core/access.ts`). A record in another scope is never loaded,
   so it is indistinguishable from a missing id (`404 <ENTITY>_NOT_FOUND`).
3. **Scope is immutable and never client input.** Services write `scopeId`
   from the resolved scope; no create or update schema contains it; unknown
   keys are stripped.
4. **Lists are scoped and authorized once.** `crmListWhere(crmScopeWhere(access), filters)`
   ANDs the scope with explicit equality filters, so filters can only narrow.
   Listing is its own action (`contact:list`); reading one record never
   implies listing.
5. **Relationships stay inside one scope.** `assertCrmReference` loads the
   referenced record in the same scope (`400 INVALID_REFERENCE` otherwise).
6. **Self-service is a policy decision.** "A user may read their own contact"
   is expressed with the contact's optional `linkedUserId`
   (`entity.linkedUserId === session.user.id`), not by making the user the
   tenant.

## Choosing a setup

| Application                                  | Setup                                                              |
| -------------------------------------------- | ------------------------------------------------------------------ |
| One CRM, operated by your staff              | No `scope` option; `authorize` restricts to staff.                 |
| SaaS where each organization has its own CRM | `scope: crmOrganizationScope()`; policy by member role.            |
| Agency / workspaces not modeled as orgs      | Custom resolver backed by your workspace membership table.         |
| Hybrid                                       | Custom resolver that maps your workspace ↔ organization as needed. |

## Limits (current implementation)

- One scope per request. Cross-scope reporting needs one request per scope
  (or trusted server code).
- No scope table, so the plugin cannot validate that a scope id "exists";
  that is the resolver's job.
- Uniqueness within a scope (tag slugs on Better Auth 1.6, one linked contact
  per user) is enforced by check-then-insert in the service.

## Tests

`tests/integration/access.test.ts` (resolver denial, client-selected scope
verification, organization scope, cross-scope isolation and relationships),
`tests/integration/contacts.test.ts` (scope isolation for every contact
endpoint) and `tests/unit/scope.test.ts`.
