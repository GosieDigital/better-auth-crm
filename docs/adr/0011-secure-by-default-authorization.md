# 0011. Secure-by-default authorization and two API surfaces

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

CRM data about customers is sensitive. A Better Auth endpoint is reachable over
HTTP by any signed-in user unless it checks permissions. Backend code, such as
event tracking, also needs an unauthenticated, trusted path.

## Decision

- Every HTTP CRM endpoint requires a session (`sessionMiddleware`) and calls
  `assertCrmAuthorized(options.authorize, …)`. **Without a configured policy,
  every action is denied.**
- Actions are expressed as Better Auth access-control statements
  (`crmStatements`), giving `"resource:action"` strings.
- Trusted operations are exposed as server-only endpoints
  (`createAuthEndpoint.serverOnly`). Those are callable through `auth.api`,
  but have no HTTP route.

## Alternatives considered

- **Allow the session's own subject by default.** Convenient, but an implicit
  policy is easy to misunderstand.
- **Require the admin plugin's `role === "admin"`.** It couples the CRM to
  another plugin and to role naming.

## Consequences

- Users must write a one-line policy before HTTP endpoints do anything. The
  docs show examples.
- Cross-tenant isolation tests are mandatory for every endpoint.
