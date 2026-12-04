# Operating models: single-tenant and multi-tenant CRMs

> Decision record: [ADR 0019](../adr/0019-independent-crm-domain-and-scope.md).

The CRM runs in one of three operating models, chosen with the `scope`
option. **None of them requires Better Auth's `organization` plugin** except
the one that explicitly integrates it.

| `scope` option           | Operating model                            | Organization plugin | Isolation between customers of your app |
| ------------------------ | ------------------------------------------ | ------------------- | --------------------------------------- |
| _omitted_                | **Single-tenant CRM**: one shared CRM      | not used            | none — one data context                 |
| `{ resolve }`            | **Multi-tenant CRM**, your own tenancy     | not used            | per scope, resolved server-side         |
| `crmOrganizationScope()` | Multi-tenant via Better Auth organizations | **required**        | per active organization                 |

In every model: HTTP endpoints require a session, the `authorize` policy
decides every action (deny by default), and every CRM record carries a
`scopeId` that every query is confined to.

## Four separate concepts

| Concept               | What it answers                       | Where it lives                                        |
| --------------------- | ------------------------------------- | ----------------------------------------------------- |
| **CRM identity**      | Who is this contact / company?        | The CRM record's own fields (`firstName`, `name`, …)  |
| **Authentication**    | Who is calling, and can they log in?  | Better Auth `user` / `session`                        |
| **Ownership**         | Which operator is responsible?        | `ownerUserId` (a Better Auth user acting as operator) |
| **Scope (isolation)** | Which CRM does this record belong to? | `scopeId` on every CRM-owned record                   |

None of them is derived from another. A contact is not a user, a scope is
not a user, and a scope is not necessarily an organization. The plugin owns
no workspace/tenant table and no membership model.

## 1. Single-tenant CRM

**A shared CRM data context for an application, without Better Auth
organizations or a tenant-management system.** Example: a company's internal
CRM; employees sign in with Better Auth and all authorized employees work in
the same CRM.

```ts
import { betterAuth } from "better-auth";
import { crm } from "@gosiedigital/better-auth-crm";

const EMPLOYEE_DOMAIN = "@corp.example";

export const auth = betterAuth({
  database,
  emailAndPassword: { enabled: true },
  plugins: [
    crm({
      // No `scope`: single-tenant. No organization plugin needed.
      authorize: ({ action, session, entity }) => {
        if (!session.user.email.endsWith(EMPLOYEE_DOMAIN)) return false; // employees only
        if (isManager(session.user)) return true;
        // Reps: create and list; read/update the contacts assigned to them.
        if (action === "contact:create" || action === "contact:list") return true;
        if (action === "contact:read" || action === "contact:update") {
          return entity?.ownerUserId === session.user.id;
        }
        return false;
      },
    }),
  ],
});
```

How it behaves:

- Every record is stored with `scopeId: "default"` (`CRM_DEFAULT_SCOPE_ID`).
  Every authenticated request resolves to that scope.
- **The default scope is not an isolation mechanism.** It does not separate
  users, teams or customers from each other. Who sees what is decided only by
  the `authorize` policy (for example with `entity.ownerUserId`).
- It is still safe by default: without `authorize`, every HTTP action is
  denied; without a session, every request is `401`. Signing up does not
  grant CRM access — the policy must allow it (e.g. "employees only").
- Clients cannot leave the default scope: `scopeId` in a body or query is
  stripped, headers are not read, and trusted server calls may only pass
  `scopeId: "default"` (or omit it). Rows of any other scope are invisible.

> ⚠️ Do **not** use the single-tenant model for an application where several
> customers (tenants) each manage their own CRM data. Omitting `scope` would
> put all of them in one CRM, separated only by your policy. Use a resolver.

## 2. Multi-tenant CRM (application-defined)

**An application-defined scope resolver that securely resolves the tenant
context on each request.** Use your own tenant, workspace and membership
model; Better Auth organizations are not involved.

```ts
crm({
  scope: {
    // Trusted server-side context: the tenant the authenticated user belongs to.
    async resolve({ session }) {
      const membership = await db.tenantMember.findFirst({
        where: { userId: session.user.id },
      });
      return membership?.tenantId ?? null; // null → 403 SCOPE_NOT_RESOLVED
    },
    // Who may be an owner or linked user in a tenant: the same membership data.
    // Without it, only the caller can be assigned or linked (fail closed).
    async isUserInScope({ userId, scopeId }) {
      return (await db.tenantMember.count({ where: { userId, tenantId: scopeId } })) > 0;
    },
  },
  authorize: async ({ action, session, scope }) => {
    const role = await getTenantRole(session.user.id, scope); // your access control
    if (!role) return false;
    return role === "admin" || !action.endsWith(":delete");
  },
});
```

When users belong to several tenants, the client may **select** one — but
the resolver must verify it:

```ts
scope: {
  async resolve({ session, headers }) {
    const requested = headers?.get("x-tenant-id");
    if (!requested) return defaultTenantOf(session.user.id); // or null
    return (await isTenantMember(session.user.id, requested)) ? requested : null;
  },
},
```

Rules for resolvers:

- Use **trusted server-side context**: the session's user, your membership
  data, a verified token or gateway header from your own infrastructure.
- If records are assigned or linked to users other than the caller, also
  implement `isUserInScope` with the same membership data
  ([below](#user-references-must-belong-to-the-scope)); without it such
  writes fail with `400 INVALID_REFERENCE`.
- **Never return a client-supplied tenant id without verifying it.** The
  resolver receives `{ session, headers, getOrganizationMember }` — never the
  request body or query — but headers are client-controlled.
- The resolver runs on **every** request, so revoking a membership takes
  effect immediately.
- Return `null` (or `undefined` / `""`) to deny: `403 SCOPE_NOT_RESOLVED`,
  before any database read or policy call. A thrown error fails the request.
- The returned id is opaque (≤ 255 chars) and becomes `scopeId` on created
  records. It is not a foreign key; the plugin cannot check that a tenant
  "exists" — that is your resolver's job.

The policy receives the resolved `scope`, so it can apply per-tenant roles.
Owners and linked users are kept inside the tenant by `isUserInScope`, not by
the policy (see [below](#user-references-must-belong-to-the-scope)).

## 3. Better Auth organizations (optional integration)

**An optional integration that uses the Better Auth organization context as
one possible scope source.**

```ts
import { organization } from "better-auth/plugins";
import { crm, crmOrganizationScope } from "@gosiedigital/better-auth-crm";

betterAuth({
  plugins: [
    organization(),
    crm({
      scope: crmOrganizationScope(),
      authorize: async ({ scope, getOrganizationMember }) =>
        (await getOrganizationMember(scope)) !== null, // or role-based rules
    }),
  ],
});
```

- The scope is the session's `activeOrganizationId` (set server-side by the
  organization plugin), and only while the caller is still a `member` of it —
  membership is re-read on every request. No active organization → `403`.
- `crm()` fails at initialization with `CrmConfigurationError` if the
  organization plugin is not installed (instead of denying every request).
- The CRM schema is identical with or without it: organization ids are stored
  only as opaque `scopeId` values; no CRM table references `organization`.
- Owners and linked users must be **members** of the active organization:
  `isUserInScope` reads the target user's own `member` row for that
  organization. Users of other organizations and unknown users get the same
  `400 INVALID_REFERENCE`.
- It is one resolver among others. A custom `{ resolve }` can use
  organizations differently (or not at all) even when the plugin is installed.
  To link customers who are not members, wrap it:
  `{ ...crmOrganizationScope(), isUserInScope: (ctx) => ctx.reference === "linkedUser" ? isCustomer(ctx) : crmOrganizationScope().isUserInScope!(ctx) }`.

## User references must belong to the scope

> Decision record: [ADR 0026](../adr/0026-scope-membership-of-user-references.md).

A CRM write that **stores a Better Auth user** as an owner or a linked user
checks that the user exists **and belongs to the request's scope**:

| Reference                                 | Field                                                                             | Checked                                       |
| ----------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------- |
| Assignment (`reference: "owner"`)         | `ownerUserId` of contacts, companies, deals and activity records (create, update) | yes                                           |
| Identity link (`reference: "linkedUser"`) | contact `linkedUserId` (create, `crmLinkContactUser`)                             | yes                                           |
| Attribution                               | timeline `actorUserId` (the caller), note `authorUserId`                          | no: written by the plugin, kept after leaving |
| Clearing                                  | `ownerUserId: null`, `crmUnlinkContactUser`, user deletion cleanup                | no: always allowed                            |

Who is "in the scope":

| Scope configuration                   | In the scope                                                         |
| ------------------------------------- | -------------------------------------------------------------------- |
| no `scope` (single-tenant)            | every existing user (one shared CRM)                                 |
| `scope.isUserInScope` provided        | users for which it returns exactly `true`                            |
| `{ resolve }` without `isUserInScope` | **only the caller** (fail closed): assigning anyone else is rejected |
| `crmOrganizationScope()`              | members of the active organization                                   |

Implementing `isUserInScope` for a custom scope:

```ts
scope: {
  resolve: ({ session }) => tenantOf(session.user.id),
  async isUserInScope({ userId, scopeId, reference, adapter }) {
    // reference: "owner" | "linkedUser" — admit customers as linked users only.
    if (reference === "linkedUser" && (await isCustomerOf(userId, scopeId))) return true;
    return isTenantStaff(userId, scopeId);
  },
},
```

- Use the same trusted membership data as `resolve`. Never read request
  input. The function is never called with client-controlled values other
  than the target user id.
- Return exactly `true` to admit. Anything else rejects. A thrown error fails
  the request (`500`).
- `adapter` is the write's adapter, or its transaction when the check is
  repeated inside the write. Read Better Auth models (`member`, …) through it
  so the re-check sees membership removals that committed before it runs.
- It is called only for users that exist, once before the write and once
  inside its transaction.

Public behavior:

1. The policy is asked first (`<entity>:assign` / `contact:link` with
   `targetUserId`). A denied caller gets `403 FORBIDDEN`, whatever the target.
2. An unknown user and a user outside the scope get the same
   `400 INVALID_REFERENCE` (same code and message), so responses do not
   reveal whether a user exists in another scope.
3. Nothing is written, recorded or emitted for a rejected write.
4. Stored references are not re-validated on reads, lists or unrelated
   updates. A user who leaves the scope stays owner until reassigned or
   unassigned, which is always allowed.

**Upgrading:** owner and linked-user references written before this check
existed are not re-validated on upgrade. Installations with organization or
custom scopes should audit existing assignments against their membership
rules. The plugin performs no automatic migration or cleanup.

## Enforcement (all models)

1. **Authentication:** HTTP endpoints use `sessionMiddleware`;
   `crmSessionAccess` refuses a missing session again (`401`).
2. **Scope resolution:** `crmSessionAccess` calls the resolver and rejects
   anything but a non-empty string (`403 SCOPE_NOT_RESOLVED`).
3. **Structural scoping** (`core/access.ts`): every lookup adds
   `scopeId = <scope>` to its `where` and re-checks the loaded row; every list
   goes through `findCrmScopedPage`, which prepends the scope, ANDs filters
   after it and refuses rows of another scope; scoped writes repeat the
   scope in their `where`.
4. **Immutability:** `scopeId` is written only from the resolved scope, is in
   no input schema, and unknown keys are stripped.
5. **Concealment:** missing, other-scope and denied records all return the
   same `404 <ENTITY>_NOT_FOUND`.
6. **Relationships:** `assertCrmReference` requires the other record in the
   same scope (`400 INVALID_REFERENCE`).
7. **Trusted server calls** (deal writes) name the scope explicitly: optional
   and only `"default"` in single-tenant mode, required otherwise
   (`400 INVALID_SCOPE`).

## Limits (current implementation)

- One scope per request. Cross-scope reporting needs one request per scope or
  trusted server code.
- Tag-slug uniqueness within a scope is check-then-insert on Better Auth 1.6
  (a compound unique index enforces it on ≥ 1.7). One linked contact per user
  per scope is also verified after commit, and the losing write is undone
  ([contacts.md](contacts.md#link--unlink-a-better-auth-user)).
- Scope membership of owners and linked users is checked at write time only.
  The in-transaction re-check catches membership removals that committed
  before it runs. It does not serialize removal with the CRM write on
  adapters other than SQLite with transactions enabled (one writer at a
  time; see [Transactions](better-auth-compatibility.md#transactions)). On PostgreSQL (default
  READ COMMITTED), MySQL (non-locking REPEATABLE READ reads), MongoDB and the
  memory adapter, a removal that commits after the re-check but before the
  CRM write commits leaves the reference in place. No foreign key protects
  Better Auth's `member` row. The result equals a removal immediately after
  the write, an accepted stale-reference condition (ADR 0026).
- Moving data between scopes is not supported by the API.
- Webhooks are configured per scope. An event is recorded with the scope of
  the change and is delivered only to that scope's webhooks. This is checked
  when the event is recorded, at fan-out and on every delivery. A dispatcher
  run covers all scopes unless it is given `scopeId`
  ([webhooks.md](webhooks.md#authorization-and-scope-isolation)).

## Tests

Companies follow the same rules (`tests/integration/companies.test.ts` runs
them with an application-defined tenancy and in single-tenant mode).

`tests/integration/tenancy.test.ts` covers the three models end to end
(single-tenant without the organization plugin; a custom multi-tenant
resolver without the organization plugin, including client-claimed tenants,
cross-tenant get/update/link/unlink/delete/list/filters, scope changes,
assignment/linking policy, relationships, trusted calls and revocation; the
organization integration including the missing-plugin check and membership
revocation). Also `access.test.ts`, `contacts.test.ts` and
`tests/unit/scope.test.ts`.

`tests/integration/scope-membership.test.ts` covers user-reference membership
on SQLite and the memory adapter: every write path with the real organization
plugin (members, other organizations, unknown users, removed members,
cleanup, actor attribution), custom scopes with and without `isUserInScope`,
the write-boundary re-check, and single-tenant compatibility. Unit and type
tests: `tests/unit/scope-membership.test.ts`, `tests/type-tests/foundation.test-d.ts`.
