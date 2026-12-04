# Architecture overview

## Purpose

`better-auth-crm` is a **Better Auth plugin**. It does not own a server, a
database connection, a UI, or a framework integration. Better Auth already
provides all of those. The plugin contributes four things to a Better Auth
instance:

1. **Schema**: CRM tables, created by Better Auth's migration tooling.
2. **Endpoints**: HTTP endpoints and server-only endpoints, exposed on `auth.api.*` and `auth.handler`. ✅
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
├── index.ts               Public server entry (crm, lifecycle helpers, constants, errors, types)
├── plugin.ts              crm() overloads (literal module toggles) + structural CrmPlugin type
├── client/index.ts        crmClient(): imports the server plugin type-only
├── core/                  Cross-module concerns. No entity persistence here.
│   ├── lifecycle/         Pure lifecycle engine (no database access)
│   │   ├── types.ts         Config types + inference helpers (StageOf, PipelineStagePair, …)
│   │   ├── configuration.ts Normalization + validation → ResolvedLifecycleModel
│   │   ├── transitions.ts   checkTransition / getAllowedTransitions (single decision point)
│   │   └── validation.ts    Zod stage schemas
│   ├── compat.ts          The entire Better Auth multi-version layer (2 exports)
│   ├── activity-log.ts    Built-in activity types, type registry, recordActivity()
│   ├── options.ts         CrmOptions<M>, resolveCrmOptions()
│   ├── module.ts          CrmModuleDefinition contract + module ids
│   ├── compose.ts         Enabled modules, dependency rules, schema building
│   ├── schema.ts          Model names, shared fields (scopeId, timestamps, subject FKs, lifecycleStage)
│   ├── scope.ts           CRM scope resolution (single-scope default, crmOrganizationScope)
│   ├── endpoints.ts       Endpoint path conventions (crmPath)
│   ├── errors.ts          CRM_ERROR_CODES, CrmConfigurationError (client-safe)
│   └── events.ts          CrmEventMap<M>, emitCrmEvent()
├── modules/               One folder per capability
│   ├── index.ts           Static module registry (CRM_MODULES)
│   ├── contacts/          Reference module: types, schema, validation, service, endpoints
│   ├── companies/
│   ├── deals/             types, schema, validation, service, HTTP endpoints
│   ├── activities/        timeline (crmActivity) + activity records API (crmActivityRecord)
│   ├── notes/
│   ├── tags/              tags (crmTag) + assignments to contacts, companies, deals, activities
│   ├── custom-attributes/ Custom attribute definitions and values (ADR 0033)
│   └── segments/          Saved query-model filters (ADR 0033)
├── permissions/           Access-control statements and authorize policy
├── validation/            Shared Zod primitives (ids, pagination)
├── types/index.ts         Public type barrel
└── utils/                 Small pure helpers (slug)
scripts/compat.sh          Full suite against chosen Better Auth versions
```

### Dependency direction

```
plugin.ts ──▶ core/compose ──▶ modules/* ──▶ core/{schema,lifecycle,activity-log,compat,errors,events}
                                   │                     ▲
                                   └──▶ validation/, permissions/, utils/
core/lifecycle ──▶ core/errors only (pure; never imports modules or the adapter)
```

The lifecycle core separates **definitions** (configuration), **rules**
(transitions) and **validation** (Zod) from **persistence**. Persistence
lives in each module's `service.ts`, which calls `checkTransition` and
`recordActivity`.

### Changes from the initially proposed layout

| Proposed                                                         | Chosen                                                                                                     | Reason                                                                                                                  |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Top-level `src/schema/`                                          | Schema lives in each module, composed by `core/compose.ts`                                                 | A module owns its tables. A global schema folder would couple every module to one file.                                 |
| Top-level `src/endpoints/`                                       | Endpoints live in each module (`modules/deals/endpoints.ts`). Path conventions are in `core/endpoints.ts`. | Same reason. Endpoints change together with their module's schema and validation.                                       |
| `scripts/`                                                       | Only `compat.sh`                                                                                           | The Better Auth version matrix needs an isolated-copy runner.                                                           |
| Monorepo                                                         | Single package                                                                                             | See [ADR 0006](../adr/0006-standalone-package.md).                                                                      |
| `core/lifecycle/{configuration,types,validation,transitions}.ts` | Adopted, plus `index.ts`                                                                                   | Pure engine, separated from persistence and endpoints ([ADR 0014](../adr/0014-configurable-lifecycle-architecture.md)). |

## Module boundaries

- A module may import from `core/`, `validation/`, `permissions/`, `utils/` and **its own folder**.
- A module must not import another module's internals. Cross-module relations are expressed through `core/schema.ts`, which holds the model names and the `subjectReferenceFields` helper, and through `ResolvedCrmOptions.modules`.
- `core/` must not contain domain logic. It composes modules. The exception is `core/compose.ts`, which imports the module registry; that is the single place the dependency points from core to modules.
- `core/errors.ts` and `core/constants.ts` must stay client-safe: no Zod, no `better-auth/*` runtime imports.

## Request flow (HTTP endpoints)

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

Server-only endpoints (path-less `createAuthEndpoint` + `SERVER_ONLY_METADATA`,
see `core/compat.ts`) skip the session and `authorize` steps. They can only be invoked from trusted server code through
`auth.api.*`. `crmTrackActivity` is the first
([ADR 0028](../adr/0028-server-only-activity-tracking.md)); imports are planned.

## Related documents

- [Better Auth integration](better-auth-integration.md)
- [Data model](data-model.md)
- [Module conventions](module-conventions.md)
