# Multi-tenancy strategy

## The tenancy model

`better-auth-crm` is an **operator CRM**. It describes the application's
customers (users and organizations) from the point of view of the team that
runs the application. There is one CRM per Better Auth instance.

| Concept                          | Mapping                                                    |
| -------------------------------- | ---------------------------------------------------------- |
| Your customer (person)           | Better Auth `user` → `crmContact`                          |
| Your customer (company / tenant) | Better Auth `organization` → `crmAccount`                  |
| Who may use the CRM              | Decided by the `authorize` policy (for example staff only) |

So in a multi-tenant SaaS, **tenants are subjects of the CRM, not owners of
separate CRMs.**

A **tenant-scoped CRM** is explicitly out of scope for the MVP. That would be
a product where each organization manages its own contacts, and it would need
an owning-organization column on every table plus scoped tags and segments
([ADR 0009](../adr/0009-mvp-scope.md)). The schema does not add speculative
scope columns.

## Isolation rules (apply to every endpoint)

1. **HTTP endpoints always authenticate** (`sessionMiddleware`) and always
   authorize. With no `authorize` policy, every action is denied.
2. **Self-service is subject-bound.** If the application lets users read or
   write their own CRM data, the policy must compare the subject against the
   session: `subject.userId === session.user.id`, or for an organization,
   membership checked via the organization plugin. These checks are done in
   the policy, not by trusting client-supplied ids.
3. **Lookups go through the Better Auth identity.** Inputs use `userId` or
   `organizationId`, and services resolve the CRM row
   (`findCrmSubjectRecord`). CRM-owned records addressed by id are loaded
   through `findCrmRecord`, which authorizes against the tenant **stored on
   the record**. Ids cannot be probed: missing and denied look the same.
4. **List endpoints are scoped and authorized once.** Listing is its own
   action (`contact:list`, `account:list`, `deal:list`). Allowing
   `contact:read` for a subject never implies listing contacts. A list is
   authorized for its scope (a subject, or operator-wide), and the query is
   constrained to that scope.
5. **Relationships check both sides.** Both records must be in the caller's
   permitted context (`assertCrmReference`).

The tenant of each record and the helpers are described in
[crm-api-foundation.md](crm-api-foundation.md#2-tenant-isolation).

## Tests

`tests/integration/access.test.ts` covers the foundation (cross-user and
cross-organization isolation, concealment, relation checks, scoped lists).
`tests/integration` will also include **cross-tenant tests** for every endpoint:
user A must not read or modify user B's or organization B's CRM data under a
self-service policy. These tests are required in the PR that adds the
endpoint.
