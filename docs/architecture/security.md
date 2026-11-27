# Security & authorization principles

1. **Deny by default.** `assertCrmAuthorized` throws `FORBIDDEN` unless the
   configured `authorize` returns exactly `true`. If no policy is configured,
   nothing is allowed over HTTP.
2. **Two surfaces with different trust:**
   - **HTTP endpoints** (`/crm/*`) are untrusted. They require a session and
     the policy.
   - **Server-only endpoints** (path-less, `SERVER_ONLY_METADATA`) are
     trusted. They are reachable only through `auth.api.*` in server code.
     Operations such as `track` from a backend job or bulk imports belong
     here. None exists today: every contact, company and deal operation is an
     HTTP endpoint ([ADR 0022](../adr/0022-deals-http-api.md)).
3. **Native vocabulary.** Actions are Better Auth access-control statements
   (`crmStatements`), so applications can reuse `createAccessControl` roles.
   A role-based policy can delegate to a Better Auth role (sketch):
   `authorize: ({ action }) => role.authorize(toRequest(action)).success`.
4. **Validate everything at the boundary.** All endpoint input goes through
   Zod schemas. Ids are opaque, bounded strings. JSON properties are bounded
   objects ❓ (a size limit is to be defined with `track`).
5. **CRM data is not authentication data.** Contacts hold their own CRM
   fields (name, email, phone) because most contacts never have a login; no
   field is copied from Better Auth's `user`, and the optional `linkedUserId`
   only references it. Deleting a Better Auth user never deletes CRM data:
   references are cleared (`set null` plus a `user.delete.after` hook).
   Deleting CRM PII is an explicit `crmDeleteContact`. Timeline entries
   record changed field **names**, never values. Activity records (calls,
   meetings, emails, tasks) are user-written content and are **kept** when a
   linked contact is deleted (only the link is cleared, ADR 0023): to erase a
   person's data, list their activities (`crmListActivities({ contactId })`)
   and delete or edit them **before** deleting the contact. Tags are shared
   by everyone in the scope with `tag:read`; their names are labels, not a
   place for personal data. Deleting a record removes its tag assignments.
6. **Rate limiting.** CRM endpoints will declare `rateLimit` rules through the
   plugin's `rateLimit` field ⏳.
7. **Error hygiene.** Errors use `APIError.from(status, CRM_ERROR_CODES.X)`
   and fixed messages without record data. Requests must not reveal whether
   a record exists: create and list actions are authorized before any read
   (`FORBIDDEN`), and an id-addressed record that is missing, in another
   scope or denied answers the same `<ENTITY>_NOT_FOUND`
   ([ADR 0018](../adr/0018-tenant-scoped-access-and-list-contract.md)).
8. **Events never leak across trust boundaries.** Event handlers are
   server-side configuration. Webhooks, when they exist, will be signed.

9. **Scope is server-side and structural.** The CRM scope is resolved from
   the session and headers by application code (never from body or query),
   added to every query, and never part of an input schema. A client-selected
   scope must be verified by the resolver. See [multi-tenancy.md](multi-tenancy.md)
   and [crm-api-foundation.md](crm-api-foundation.md).
10. **Identity linking is privileged.** `contact:link` is separate from
    `contact:update`, linking is not possible through update, and one user
    links to at most one contact per scope. Never grant `contact:link` on
    existing contacts to ordinary users ([contacts.md](contacts.md#authorization)).
11. **Ownership is assignment, separately authorized.** `ownerUserId` on
    contacts, companies and deals names a CRM operator, never an identity.
    Every change needs `contact:assign` / `company:assign` / `deal:assign`,
    and the policy sees the
    assignee as `targetUserId` (check that it belongs to the scope).
12. **Relationships stay inside one scope, and deletes never orphan them.** A
    contact's or deal's `companyId`, and a deal's linked contacts, must
    reference readable records of the same scope; deleting a company
    detaches its contacts and deals instead of deleting them
    ([companies.md](companies.md)). Every declared reference's `onDelete`
    action is applied explicitly on every adapter, and references to Better
    Auth users can only be `set null` ([relationships.md](relationships.md)).

Please report vulnerabilities as described in [SECURITY.md](../../SECURITY.md).
