# Module conventions

Every CRM capability is a **module** under `src/modules/<name>/`. `contacts`
is the reference module. Copy its layout.

## Files

| File            | Purpose                                                                                                             | Required                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `index.ts`      | Exports the `CrmModuleDefinition` (via `defineCrmModule`) and public types. It is the module's only public surface. | yes                      |
| `types.ts`      | Entity types (`CrmContact`, …). Pure types, client-safe.                                                            | yes                      |
| `schema.ts`     | Better Auth schema contribution: a function of `ResolvedCrmOptions` that returns `BetterAuthPluginDBSchema`.        | if the module has tables |
| `validation.ts` | Zod input schemas for the module's endpoints.                                                                       | if the module has input  |
| `endpoints.ts`  | `createAuthEndpoint` definitions. They are thin: validate, build `CrmAccess`, call the service, return.             | when endpoints exist     |
| `service.ts`    | Business logic, taking a `CrmAccess` (or a `DBAdapter`) as an explicit parameter. No HTTP concepts.                 | when logic exists        |
| `README.md`     | Design notes for planned modules.                                                                                   | optional                 |

Do not create files a module does not need. `custom-attributes` and
`segments` currently have only `index.ts` and `types.ts`.

## Where things live

| Question                                  | Answer                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where is a data model defined?            | `modules/<m>/types.ts` (TypeScript) and `modules/<m>/schema.ts` (Better Auth schema). A type test keeps the two aligned.                                                                                                                                                                                        |
| Where is the Better Auth schema extended? | Only in `modules/<m>/schema.ts`. `core/compose.ts#buildCrmSchema` merges the modules and applies user overrides through `mergeSchema`.                                                                                                                                                                          |
| Where are endpoints registered?           | In `modules/<m>/endpoints.ts`, collected by `plugin.ts` into `plugin.endpoints` (with matching types in `CrmEndpoints`). Paths use `crmPath()`.                                                                                                                                                                 |
| Where is validation performed?            | Endpoint input goes through the Zod schemas in `modules/<m>/validation.ts`, passed to `createAuthEndpoint`'s `body`/`query`. Cross-field invariants (exactly one subject) are refined in Zod. Shared primitives are in `src/validation/`.                                                                       |
| Where is authorization performed?         | In the endpoint, after `sessionMiddleware`, through `core/access.ts` (`crmSessionAccess` resolves the session and CRM scope → `authorizeCrmAction` / `authorizeCrmList` / `findCrmRecord` / `findCrmScopedPage`); services receive that scoped `CrmAccess`. See [crm-api-foundation.md](crm-api-foundation.md). |
| Where does business logic live?           | `modules/<m>/service.ts`.                                                                                                                                                                                                                                                                                       |
| Where are types exported?                 | Module `index.ts` → `src/types/index.ts` → `src/index.ts`.                                                                                                                                                                                                                                                      |
| Where are tests written?                  | `tests/unit/<area>.test.ts`, `tests/integration/<area>.test.ts`, `tests/type-tests/<area>.test-d.ts`.                                                                                                                                                                                                           |
| Where are error codes added?              | `core/errors.ts`, in the same PR that first uses them.                                                                                                                                                                                                                                                          |
| Where are events added?                   | `core/events.ts#CrmEventMap`, in the same PR that first emits them.                                                                                                                                                                                                                                             |

## Adding a module

1. Add the id to `CRM_MODULE_IDS` (`core/module.ts`).
2. Add a boolean toggle to `CrmOptions` and its default to `resolveCrmOptions` (`core/options.ts`).
3. Create `modules/<m>/` with `types.ts` and `index.ts`, plus `schema.ts` / `validation.ts` as needed.
4. Register it in `CRM_MODULES` (`modules/index.ts`). The mapped type fails the build if you forget.
5. Declare `requiresAnyOf` / `requiresPlugins` instead of hand-written checks.
6. Use `CRM_MODELS` and `subjectReferenceFields()` for references, so that tables appear only when their counterparts exist. Every reference needs an explicit `onDelete` (`cascade` or `set null`); deletes apply it through `applyCrmDeleteActions`, and invalid declarations fail at `crm()` ([relationships.md](relationships.md)).
7. Add unit tests for the schema shape and an integration assertion in `tests/integration/schema.test.ts`.
8. Update the status table in `README.md` and `docs/architecture/data-model.md`.

## Lifecycle-enabled entities

An entity governed by a lifecycle model:

1. binds a model key in `core/lifecycle/configuration.ts` (`LifecycleEntity`),
2. adds its stage column through `lifecycleStageField()` (or its own
   `pipeline` + `stage` columns, like deals),
3. changes stages only through `checkTransition`, recording
   `crm.lifecycle.stage_changed` and emitting `lifecycle.stageChanged`.

## Rules

- Names: models are `crm<PascalCase>`, endpoint keys are `crm<Verb><Noun>`, paths are `/crm/<resource>/<action>`, error codes are `UPPER_SNAKE_CASE`.
- No module-level side effects. Module definitions are plain objects.
- Use only portable field types and adapter `where` operators ([integration doc](better-auth-integration.md)).
- Do not import another module's files. Shared relationships go through `core/schema.ts`.
