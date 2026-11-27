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
   `organizationId`, and services resolve the CRM row. A caller can never
   reach a contact row by guessing its id without the subject check.
4. **List endpoints must be policy-filtered.** A policy that allows
   `contact:read` for a subject must not imply listing all contacts. Listing
   is its own action ❓, to be decided with the first list endpoint.

## Tests

`tests/integration` will include **cross-tenant tests** for every endpoint:
user A must not read or modify user B's or organization B's CRM data under a
self-service policy. These tests are required in the PR that adds the
endpoint.
