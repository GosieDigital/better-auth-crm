# 0026. Scope membership of user references

- **Status:** Accepted
- **Date:** 2026-11-28
- **Refines:** [0019](0019-independent-crm-domain-and-scope.md) (decisions 2–4),
  [0021](0021-relationship-architecture.md) (user references)

## Context

CRM records reference Better Auth users in two ways that clients can write:
operator **assignment** (`ownerUserId` on contacts, companies, deals and
activity records) and a contact's **identity link** (`linkedUserId`). Before
this decision every such write went through `assertBetterAuthUser`, which only
checked that the user **exists**. The scope was not consulted.

Audit finding F4: under a multi-tenant scope (for example
`crmOrganizationScope()`), a member allowed to assign records could make a
user of **another** organization (or tenant) the owner of a record, or link
them to a contact. The resulting cross-scope reference had these effects:

- it leaked users across scopes (policies keyed on `entity.ownerUserId` or
  `entity.linkedUserId` would treat a foreign user as the record's owner);
- existence oracle: a foreign user id was accepted, an unknown id was
  rejected, so a caller could test whether a user id exists anywhere in the
  application;
- every policy had to remember to check `targetUserId` itself. The docs
  recommended it, but nothing enforced it.

Inventory of user references (verified against the code at `24ce4bf`):

| Field                         | Kind        | Written by (public API)                                                     | Scope check needed          |
| ----------------------------- | ----------- | --------------------------------------------------------------------------- | --------------------------- |
| contact `ownerUserId`         | assignment  | `crmCreateContact`, `crmUpdateContact`                                      | yes                         |
| contact `linkedUserId`        | identity    | `crmCreateContact`, `crmLinkContactUser`; cleared by `crmUnlinkContactUser` | yes                         |
| company `ownerUserId`         | assignment  | `crmCreateCompany`, `crmUpdateCompany`                                      | yes                         |
| deal `ownerUserId`            | assignment  | `crmCreateDeal`, `crmUpdateDeal`                                            | yes                         |
| activity record `ownerUserId` | assignment  | `crmCreateActivity`, `crmUpdateActivity`                                    | yes                         |
| timeline entry `actorUserId`  | attribution | written by the plugin: the session's user (or `null` for trusted calls)     | no: never client-controlled |
| note `authorUserId`           | attribution | no public write API (schema only)                                           | no                          |
| all of the above              | cleanup     | `user.delete.after` hook (`set null`), `ownerUserId: null`, unlink          | no: clearing never checks   |

No bulk or relationship operation assigns users (deal ↔ contact links, tags
and company detachment reference CRM records only).

## Decision

1. **Every assignment or identity reference must belong to the write's scope.**
   `assertCrmScopeUser(access, { userId, reference }, adapter?)` replaces
   `assertBetterAuthUser`. It checks that the user exists and then that the
   user is in the scope:

   | Scope configuration                    | A user is in the scope when…                                      |
   | -------------------------------------- | ----------------------------------------------------------------- |
   | single-scope (no `scope` option)       | it exists (one shared CRM; unchanged behavior)                    |
   | `scope.isUserInScope` provided         | it returns exactly `true`                                         |
   | resolved scope without `isUserInScope` | it is the **calling** session user (fail closed); otherwise never |
   | `crmOrganizationScope()`               | it has a `member` row for the scope's organization                |

2. **The capability is part of the scope contract.** `CrmScopeOptions` gains
   an optional `isUserInScope({ userId, scopeId, reference, adapter })`:
   - `reference` is `"owner"` or `"linkedUser"`, so a scope can admit, for
     example, customers as linked users but only staff as owners;
   - `adapter` is the adapter of the write, or its **transaction** when the
     check is repeated there, so the answer is read in the same transaction as
     the write;
   - only `true` admits. A thrown error fails the request (`500`), as it does
     for `resolve`;
   - it runs only server-side, after the scope was resolved. Clients never
     supply or override it.
     The calling user is admitted without it because `resolve` already placed
     them in the scope. Any other user needs positive evidence. Silently treating
     every Better Auth user as a member of a custom scope would reopen F4.

3. **Organization membership comes from the target's own `member` row.**
   `crmOrganizationScope().isUserInScope` reads `member` by
   `(userId = target, organizationId = scopeId)` through the adapter, which is
   the same lookup Better Auth's organization plugin uses. The caller's
   membership is never taken as evidence for the target.

4. **Order and errors.**
   - The policy (`<entity>:assign` / `contact:link` with `targetUserId`) is
     still checked first and still decides permission. A denied caller gets
     `403 FORBIDDEN` whether the target exists or not.
   - An unknown user and an out-of-scope user both get
     `400 INVALID_REFERENCE`, the same status, code and message. The resolver
     is not called for unknown users.
   - The check runs before the write and again inside the write's
     transaction, as for referenced CRM records (ADR 0021). The re-check
     catches membership removals that committed before it runs; it does
     not serialize removal with the write (see Consequences).

5. **Out of scope of the check.**
   - Clearing a reference (`ownerUserId: null`, unlink, user deletion
     cleanup) is never checked.
   - Attribution (`actorUserId`, `authorUserId`) is never checked. It records
     who acted and stays after that user leaves the scope.
   - Reads, lists and unrelated updates of records whose stored reference is
     no longer in scope are not checked. Nothing runs per row, so there are no
     N+1 membership lookups.
   - The plugin adds no membership, tenant, workspace or organization table.

## Alternatives considered

| Option                                                         | Verdict                                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Leave it to the `authorize` policy (`targetUserId`)            | Rejected: the policy can forget it. That is the audit finding.                                                           |
| Infer membership from the caller (same scope as caller)        | Rejected: the caller's membership says nothing about the target.                                                         |
| Every existing user is in a custom scope unless told otherwise | Rejected: insecure default. Custom scopes are exactly the multi-tenant case.                                             |
| Require `isUserInScope` whenever `scope.resolve` is set        | Rejected: breaks custom scopes that only ever assign the caller, and forces an implementation on apps that never assign. |
| Plugin-owned membership table                                  | Rejected: ADR 0019 (the plugin owns no tenancy).                                                                         |
| Exempt `linkedUserId` (customers are not members)              | Rejected as default: an unscoped link still leaks users and existence. Scopes that link customers use `reference`.       |

## Consequences

- Cross-scope assignment and linking are impossible under
  `crmOrganizationScope()`, and under custom scopes unless their
  `isUserInScope` allows them.
- **Behavior change (pre-1.0):** a custom `scope.resolve` without
  `isUserInScope` can no longer assign or link users other than the caller
  (`400 INVALID_REFERENCE`). Fix: implement `isUserInScope` with the same
  membership data `resolve` uses. Under `crmOrganizationScope()`, owners and
  linked users must be organization members. Single-scope mode is unchanged.
- Each write that sets a user reference performs one extra membership lookup,
  twice (before the write and inside its transaction). Reads are unaffected.
- **Race with membership removal.** The in-transaction re-check catches
  membership removals that committed before it runs. It does not guarantee
  that membership is still valid when the CRM write commits:
  - only SQLite with transactions enabled, which allows one writer at a
    time, effectively serializes the re-check and the write with a
    concurrent removal;
  - on PostgreSQL (default READ COMMITTED), MySQL (non-locking REPEATABLE
    READ reads), MongoDB and the memory adapter, the re-check is a plain
    read, so a removal that commits after the re-check but before the CRM
    write commits leaves the reference in place;
  - no foreign key protects Better Auth's `member` row, so no adapter
    closes this race. Transactions alone do not.

  Without a real database transaction (see
  [Transactions](../architecture/better-auth-compatibility.md#transactions)),
  the re-check still runs, immediately before the write, on every adapter.

  The result equals a membership removal immediately after the CRM write.
  That is already an accepted stale-reference condition, because stored
  references are not re-validated. The race needs the target to be a member
  when the check runs, so it cannot admit a user who never was one.
- Revoking a member does not reassign or clear their records.
- **Existing data.** References written before this change are not
  re-validated on upgrade. Installations with organization or custom scopes
  should audit existing owner and linked-user assignments against their
  membership rules. The plugin performs no automatic migration or cleanup.
- Unknown and foreign users differ in the number of queries (the resolver is
  not called for unknown users), which may be measurable as timing. User ids
  are opaque, and the public response is identical.
