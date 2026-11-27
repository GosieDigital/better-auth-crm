# Better Auth integration & database strategy

Verified against **better-auth 1.7.28** (latest stable on 2026-11-27) by
reading the published type declarations and the first-party plugin sources in
`node_modules/better-auth/dist/plugins/*`. The full test suite also passes
against **1.7.0**, the lowest version in the peer range.

## APIs used (verified)

| Need                    | Better Auth API                                                                                                                | Import                       | Status                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- | --------------------------------- |
| Plugin contract         | `BetterAuthPlugin` (`id`, `version`, `init`, `schema`, `endpoints`, `hooks`, `$ERROR_CODES`, `$Infer`, `options`, `rateLimit`) | `better-auth`                | ✅ used                           |
| Plugin schema           | `BetterAuthPluginDBSchema`, `DBFieldAttribute`, table-level `indexes` (incl. compound unique)                                  | `better-auth/db`             | ✅ used                           |
| Schema overrides        | `mergeSchema(schema, options.schema)` (same convention as first-party plugins)                                                 | `better-auth/db`             | ✅ used                           |
| Plugin dependency check | `ctx.hasPlugin(id)` in `init`                                                                                                  | (AuthContext)                | ✅ used                           |
| Error codes             | `$ERROR_CODES: Record<string, { code, message }>` merged into `auth.$ERROR_CODES`                                              | n/a                          | ✅ used (local helper, see below) |
| Access control          | `createAccessControl(statements)`                                                                                              | `better-auth/plugins/access` | ✅ used                           |
| Session types           | `User`, `Session`                                                                                                              | `better-auth/types`          | ✅ used                           |
| Errors                  | `APIError.from(status, { code, message })`                                                                                     | `better-auth/api`            | ✅ used                           |
| HTTP endpoints          | `createAuthEndpoint(path, options, handler)`                                                                                   | `better-auth/api`            | ⏳ next step                      |
| Server-only endpoints   | `createAuthEndpoint.serverOnly(options, handler)` (path-less)                                                                  | `better-auth/api`            | ⏳ verified to exist at runtime   |
| Session guard           | `sessionMiddleware`                                                                                                            | `better-auth/api`            | ⏳                                |
| DB access in handlers   | `ctx.context.adapter` (`create`, `findOne`, `findMany`, `update`, `delete`, `count`)                                           | (endpoint context)           | ⏳                                |
| Client plugin           | `BetterAuthClientPlugin` with `$InferServerPlugin`                                                                             | `better-auth/client`         | ✅ used                           |
| Test harness            | `getTestInstance(options, { testWith })`                                                                                       | `better-auth/test`           | ✅ used in tests                  |

### Deliberately avoided

| API                                            | Why                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata.SERVER_ONLY`, `metadata.isAction`    | Marked `@deprecated` in better-call 1.4. Use `createAuthEndpoint.serverOnly` or `metadata.scope`.                                                                                                                                                                                               |
| `@better-auth/core` imports                    | Not a declared dependency of this package. With strict package managers (pnpm) it may not resolve for consumers. Everything needed is re-exported from `better-auth/*`, except `defineErrorCodes`. We replicate that one helper locally (`defineCrmErrorCodes`) with an identical output shape. |
| `BetterAuthPluginRegistry` module augmentation | It types `ctx.getPlugin("crm")`, but it requires `declare module "@better-auth/core"`. If consumers cannot resolve `@better-auth/core`, that declaration becomes an ambient module and shadows the real types. Revisit once the pattern is documented for third-party plugins. ❓               |
| Raw SQL / Kysely                               | It would break database agnosticism.                                                                                                                                                                                                                                                            |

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
   ("exactly one of contactId/accountId") are enforced in the validation layer.
5. **No independent ORM.** None is needed. Adding one would duplicate Better
   Auth's adapter layer and fork the user's database configuration.

## Lifecycle of the plugin

| Phase               | What happens                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crm(options)` call | `resolveCrmOptions` applies defaults and validates lifecycle settings. `assertValidModuleSelection` rejects planned modules and unmet module dependencies. The schema is built. Errors are thrown synchronously as `CrmConfigurationError`. |
| `betterAuth()` init | `init(ctx)` checks the Better Auth plugin dependencies (`organization` for accounts).                                                                                                                                                       |
| Migrations          | The Better Auth CLI or `getMigrations` reads `plugin.schema`.                                                                                                                                                                               |
| Requests            | ⏳ Endpoints, once implemented.                                                                                                                                                                                                             |

## Known risks

| Risk                                                                                                                                                                                       | Mitigation                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `references.model` uses logical names (`"user"`, `"organization"`, `"crmContact"`). It is not yet verified that renamed models (`modelName` overrides) resolve correctly in every adapter. | Add integration tests with renamed models before 0.1. ❓               |
| Draft schema changes before 0.1 would mean migrations for early adopters.                                                                                                                  | Package is `0.0.0`, and the README marks the schema as a draft.        |
| `getTestInstance` lives in `better-auth/test`. It is public, but it is a test utility and may change between minors.                                                                       | CI compatibility job tests the lowest and latest Better Auth versions. |
| The endpoint return types of conditionally enabled modules may not narrow on `auth.api`.                                                                                                   | Open question in [api-design.md](../api/api-design.md).                |
