# Architecture overview

## Purpose

`better-auth-crm` is a **Better Auth plugin**. It does not own a server, a
database connection, a UI, or a framework integration. Better Auth already
provides all of those. The plugin contributes four things to a Better Auth
instance:

1. **Schema**: CRM tables, created by Better Auth's migration tooling.
2. **Endpoints**: HTTP endpoints and server-only endpoints, exposed on `auth.api.*` and `auth.handler`. ⏳
3. **Lifecycle integration**: `init`, and later hooks and database hooks.
4. **Types and client plugin**: inferred types, `$ERROR_CODES` and `crmClient()`.

```
┌──────────────────────────── Application (any framework) ─────────────────────────────┐
│   auth.handler (HTTP)                auth.api.* (server)           authClient.* (client) │
└───────────────┬──────────────────────────────┬───────────────────────────────┬─────────┘
                │                              │                               │ types only
┌───────────────▼──────────────────────────────▼───────────────┐   ┌───────────▼─────────┐
│                         Better Auth                          │   │ crmClient()         │
│  router · sessions · organizations · access control · hooks  │   │ src/client          │
│                   ┌──────────────────────────┐               │   └─────────────────────┘
│                   │ crm() plugin (src/)      │               │
│                   │  core/      composition  │               │
│                   │  modules/*  capabilities │               │
│                   │  permissions/ validation/│               │
│                   └────────────┬─────────────┘               │
│                 Better Auth database adapter (DBAdapter)     │
└──────────────────────────────┬───────────────────────────────┘
                     Kysely · Drizzle · Prisma · MongoDB · Memory · …
```

## Source layout

```
src/
├── index.ts               Public server entry (crm, constants, errors, types)
├── plugin.ts              crm() factory: composes modules into a BetterAuthPlugin
├── client/index.ts        crmClient(): imports the server plugin type-only
├── core/                  Cross-module composition. No CRM domain logic here.
│   ├── constants.ts       Plugin id, base path, version
│   ├── options.ts         CrmOptions, defaults, resolveCrmOptions()
│   ├── module.ts          CrmModuleDefinition contract + module ids
│   ├── compose.ts         Enabled modules, dependency rules, schema building
│   ├── schema.ts          Model names and shared field builders (timestamps, subject FKs)
│   ├── endpoints.ts       Endpoint path conventions (crmPath)
│   ├── errors.ts          CRM_ERROR_CODES, CrmConfigurationError (client-safe)
│   └── events.ts          Typed CrmEventMap and emitCrmEvent()
├── modules/               One folder per capability
│   ├── index.ts           Static module registry (CRM_MODULES)
│   ├── contacts/          Reference module: types, schema, validation
│   ├── accounts/
│   ├── activities/
│   ├── notes/
│   ├── tags/
│   ├── custom-attributes/ Planned: draft types only
│   └── segments/          Planned: draft types only
├── permissions/           Access-control statements and authorize policy
├── validation/            Shared Zod primitives (ids, subjects, pagination)
├── types/index.ts         Public type barrel
└── utils/                 Small pure helpers (slug)
```

### Changes from the initially proposed layout

| Proposed                   | Chosen                                                                           | Reason                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Top-level `src/schema/`    | Schema lives in each module, composed by `core/compose.ts`                       | A module owns its tables. A global schema folder would couple every module to one file. |
| Top-level `src/endpoints/` | Endpoints will live in each module. Path conventions are in `core/endpoints.ts`. | Same reason. Endpoints change together with their module's schema and validation.       |
| `scripts/`                 | Not created                                                                      | No scripts are needed yet. Tooling is driven by `package.json` scripts.                 |
| Monorepo                   | Single package                                                                   | See [ADR 0006](../adr/0006-standalone-package.md).                                      |

## Module boundaries

- A module may import from `core/`, `validation/`, `permissions/`, `utils/` and **its own folder**.
- A module must not import another module's internals. Cross-module relations are expressed through `core/schema.ts`, which holds the model names and the `subjectReferenceFields` helper, and through `ResolvedCrmOptions.modules`.
- `core/` must not contain domain logic. It composes modules. The exception is `core/compose.ts`, which imports the module registry; that is the single place the dependency points from core to modules.
- `core/errors.ts` and `core/constants.ts` must stay client-safe: no Zod, no `better-auth/*` runtime imports.

## Request flow (planned for HTTP endpoints)

```
HTTP request
  → Better Auth router (path /crm/...)
  → sessionMiddleware              (Better Auth: rejects anonymous requests)
  → input validation               (Zod schema in modules/<m>/validation.ts)
  → assertCrmAuthorized()          (permissions/authorize.ts, deny by default)
  → module service function        (modules/<m>/service.ts, uses ctx.context.adapter)
  → emitCrmEvent()                 (core/events.ts, after the write)
  → JSON response
```

Server-only endpoints (`createAuthEndpoint.serverOnly`) skip the session and
`authorize` steps. They can only be invoked from trusted server code through
`auth.api.*`.

## Related documents

- [Better Auth integration](better-auth-integration.md)
- [Data model](data-model.md)
- [Module conventions](module-conventions.md)
