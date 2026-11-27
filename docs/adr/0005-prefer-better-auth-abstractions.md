# 0005. Prefer Better Auth's own abstractions

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The plugin needs schema declaration, migrations, endpoints, validation, error
codes, authorization primitives, a client and test utilities. Better Auth
provides each of these.

## Decision

Use Better Auth's mechanisms wherever they exist:

| Concern                  | Mechanism                                               |
| ------------------------ | ------------------------------------------------------- |
| Schema and migrations    | `plugin.schema` + `mergeSchema`                         |
| Endpoints                | `createAuthEndpoint` / `createAuthEndpoint.serverOnly`  |
| Validation               | Zod (what Better Auth uses; Standard Schema compatible) |
| Errors                   | `$ERROR_CODES` + `APIError.from`                        |
| Authorization vocabulary | `createAccessControl` statements                        |
| Client                   | `BetterAuthClientPlugin` with `$InferServerPlugin`      |
| Tests                    | `getTestInstance` from `better-auth/test`               |

Import only from public `better-auth/*` entry points. Avoid deprecated APIs
(`SERVER_ONLY`, `isAction`). Where a needed helper is only available in
`@better-auth/core` (`defineErrorCodes`), replicate it locally with an
identical output shape instead of depending on an undeclared package.

No independent ORM or database layer is introduced.

## Consequences

- The plugin behaves like a first-party plugin, for example with schema
  overrides and error-code merging.
- The plugin is coupled to Better Auth's plugin API. The peer range is
  `^1.7.0`, and a CI job tests the lowest and the latest version.
- Better Auth breaking changes in a major version will require a major
  version here.
