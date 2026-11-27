# Security & authorization principles

1. **Deny by default.** `assertCrmAuthorized` throws `FORBIDDEN` unless the
   configured `authorize` returns exactly `true`. If no policy is configured,
   nothing is allowed over HTTP.
2. **Two surfaces with different trust:**
   - **HTTP endpoints** (`/crm/*`) are untrusted. They require a session and
     the policy.
   - **Server-only endpoints** (`createAuthEndpoint.serverOnly`) are trusted.
     They are reachable only through `auth.api.*` in server code. Operations
     such as `track` from a backend job or bulk imports belong here.
3. **Native vocabulary.** Actions are Better Auth access-control statements
   (`crmStatements`), so applications can reuse `createAccessControl` roles.
   A role-based policy can delegate to a Better Auth role (sketch):
   `authorize: ({ action }) => role.authorize(toRequest(action)).success`.
4. **Validate everything at the boundary.** All endpoint input goes through
   Zod schemas. Ids are opaque, bounded strings. JSON properties are bounded
   objects ❓ (a size limit is to be defined with `track`).
5. **No identity duplication.** The CRM never stores email, name or other
   identity PII copies. It references Better Auth's `user` instead. Deleting
   a user cascades to their contact, activities and notes.
6. **Rate limiting.** CRM endpoints will declare `rateLimit` rules through the
   plugin's `rateLimit` field ⏳.
7. **Error hygiene.** Errors use `APIError.from(status, CRM_ERROR_CODES.X)`
   and fixed messages without record data. Requests must not reveal whether
   a record exists: subject-addressed input is authorized before any read
   (`FORBIDDEN`), and an id-addressed record that is missing or denied
   answers the same `<ENTITY>_NOT_FOUND`
   ([ADR 0018](../adr/0018-tenant-scoped-access-and-list-contract.md)).
8. **Events never leak across trust boundaries.** Event handlers are
   server-side configuration. Webhooks, when they exist, will be signed.

9. **Tenant derived from storage.** Policies see the tenant of a record as
   stored (`core/access.ts`), never as claimed by the client. See
   [crm-api-foundation.md](crm-api-foundation.md).

Please report vulnerabilities as described in [SECURITY.md](../../SECURITY.md).
