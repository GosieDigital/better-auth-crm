# Better Auth integration & database strategy

Verified against the published packages of **1.6.0, 1.6.35, 1.7.0, 1.7.28
and 1.8.0-beta.11**. That means their type declarations, first-party plugin
sources, and a full test run per version. Version differences and the peer
range are documented in [better-auth-compatibility.md](better-auth-compatibility.md).

## APIs used (verified)

| Need                    | Better Auth API                                                                                                                                                                                                                                         | Import                       | Status                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------------------- |
| Plugin contract         | `BetterAuthPlugin` (`id`, `version`, `init` (returns `databaseHooks` for user deletion), `schema`, `endpoints`, `$ERROR_CODES`, `$Infer`, `options`). Not declared: `hooks`, `rateLimit` (see [security.md › Rate limiting](security.md#rate-limiting)) | `better-auth`                | ✅ used                           |
| Plugin schema           | `BetterAuthPluginDBSchema`, `DBFieldAttribute`, table-level `indexes` (incl. compound unique)                                                                                                                                                           | `better-auth/db`             | ✅ used                           |
| Schema overrides        | `mergeSchema(schema, options.schema)` (same convention as first-party plugins)                                                                                                                                                                          | `better-auth/db`             | ✅ used                           |
| Plugin dependency check | `ctx.hasPlugin(id)` in `init`                                                                                                                                                                                                                           | (AuthContext)                | ✅ used                           |
| Error codes             | `$ERROR_CODES: Record<string, { code, message }>` merged into `auth.$ERROR_CODES`                                                                                                                                                                       | n/a                          | ✅ used (local helper, see below) |
| Access control          | `createAccessControl(statements)`                                                                                                                                                                                                                       | `better-auth/plugins/access` | ✅ used                           |
| Session types           | `User`, `Session`                                                                                                                                                                                                                                       | `better-auth/types`          | ✅ used                           |
| Errors                  | `APIError.from(status, { code, message })`                                                                                                                                                                                                              | `better-auth/api`            | ✅ used                           |
| HTTP endpoints          | `createAuthEndpoint(path, options, handler)`                                                                                                                                                                                                            | `better-auth/api`            | ✅ used (every HTTP endpoint)     |
| Server-only endpoints   | path-less `createAuthEndpoint(options, handler)` + `SERVER_ONLY_METADATA` (what `createAuthEndpoint.serverOnly` does; `serverOnly` itself is missing in 1.6.0)                                                                                          | `better-auth/api`            | ✅ used (`crmTrackActivity`)      |
| Session guard           | `sessionMiddleware`                                                                                                                                                                                                                                     | `better-auth/api`            | ✅ used (every HTTP endpoint)     |
| DB access in handlers   | `ctx.context.adapter` (`create`, `findOne`, `update`, `transaction`, …)                                                                                                                                                                                 | (endpoint context)           | ✅ used (all CRM services)        |
| Client plugin           | `BetterAuthClientPlugin` with `$InferServerPlugin`                                                                                                                                                                                                      | `better-auth/client`         | ✅ used                           |
| Test harness            | `getTestInstance(options, { testWith })`                                                                                                                                                                                                                | `better-auth/test`           | ✅ used in tests                  |

### Deliberately avoided

| API                                             | Why                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata.isAction`, `metadata.scope: "server"` | `isAction` is deprecated. `scope: "server"` still registers the endpoint on the HTTP router, so it is not "server-only". `SERVER_ONLY` is deprecated in typings, but `serverOnly` itself sets it. It is used only through `SERVER_ONLY_METADATA`, on path-less endpoints, as defense in depth.  |
| `@better-auth/core` imports                     | Not a declared dependency of this package. With strict package managers (pnpm) it may not resolve for consumers. Everything needed is re-exported from `better-auth/*`, except `defineErrorCodes`. We replicate that one helper locally (`defineCrmErrorCodes`) with an identical output shape. |
| `BetterAuthPluginRegistry` module augmentation  | It types `ctx.getPlugin("crm")`, but it requires `declare module "@better-auth/core"`. If consumers cannot resolve `@better-auth/core`, that declaration becomes an ambient module and shadows the real types. Revisit once the pattern is documented for third-party plugins. ❓               |
| Raw SQL / Kysely                                | It would break database agnosticism.                                                                                                                                                                                                                                                            |

## Database abstraction strategy

1. **Declare, don't migrate.** The plugin declares tables in `schema`. Better
   Auth's CLI (`generate` / `migrate`) and the adapters turn that into SQL,
   Prisma models, Drizzle tables or MongoDB collections. The plugin ships no
   migration files.
2. **Access only through `DBAdapter`.** Every read and write will go through
   `ctx.context.adapter`. The adapter's `where` operators (`eq`, `ne`, `lt`,
   `lte`, `gt`, `gte`, `in`, `not_in`, `contains`, `starts_with`, `ends_with`)
   are the query vocabulary. A feature that needs more than that (for example
   JSON-path filtering) is a design problem to solve in the schema, not by
   adding raw queries.
3. **Portable field types only.** `string`, `number`, `boolean`, `date`, `json`.
   No database-specific column types.
4. **Integrity through references.** Foreign keys use `references`, with
   explicit `onDelete` behavior. Invariants that need CHECK constraints
   ("exactly one of contactId/companyId") are enforced in the validation layer.
5. **No independent ORM.** None is needed. Adding one would duplicate Better
   Auth's adapter layer and fork the user's database configuration.

## Lifecycle of the plugin

| Phase               | What happens                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crm(options)` call | `resolveCrmOptions` applies defaults and validates lifecycle settings. `assertValidModuleSelection` rejects planned modules and unmet module dependencies. The schema is built. Errors are thrown synchronously as `CrmConfigurationError`. |
| `betterAuth()` init | `init(ctx)` checks Better Auth plugin dependencies (for example `organization` for `crmOrganizationScope()`) and registers a `user.delete.after` database hook that clears every CRM reference to the deleted user.                         |
| Migrations          | The Better Auth CLI or `getMigrations` reads `plugin.schema`.                                                                                                                                                                               |
| Requests            | HTTP endpoints: session, scope resolution, `authorize`, then the module service ([crm-api-foundation.md](crm-api-foundation.md)). Server-only endpoints skip the session and the policy.                                                    |

## Known risks

| Risk                                                                                                                                                                                       | Mitigation                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `references.model` uses logical names (`"user"`, `"organization"`, `"crmContact"`). It is not yet verified that renamed models (`modelName` overrides) resolve correctly in every adapter. | Unit-tested (`tests/unit/compose.test.ts`); an integration suite with renamed models is planned after 0.1.0.                                    |
| Schema changes after 0.1.0 mean migrations for adopters.                                                                                                                                   | Every schema change is called out in the changelog with migration steps ([ADR 0031](../adr/0031-0-1-0-release-baseline.md)).                    |
| `getTestInstance` lives in `better-auth/test`. It is public, but it is a test utility and may change between minors.                                                                       | CI compatibility job tests the lowest and latest Better Auth versions.                                                                          |
| The endpoint return types of conditionally enabled modules may not narrow on `auth.api`.                                                                                                   | Resolved: endpoints follow the module toggles in `auth.api`'s type ([ADR 0017](../adr/0017-type-inference-strategy.md)), covered by type tests. |
