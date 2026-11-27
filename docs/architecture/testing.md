# Testing strategy

All tests run with **Vitest**. Type tests use Vitest's built-in
`expectTypeOf` typecheck mode.

| Layer                | Location                       | Scope                                                                                                           | Database                  |
| -------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Unit                 | `tests/unit/*.test.ts`         | Pure functions: option resolution, module selection, schema building, validation, authorization, events         | none                      |
| Plugin / integration | `tests/integration/*.test.ts`  | Real `betterAuth()` instances: registration, init checks, migrations, adapter round-trips, ⏳ endpoint behavior | memory, sqlite (+ matrix) |
| Type                 | `tests/type-tests/*.test-d.ts` | Inference, contract conformance, negative cases (`@ts-expect-error`)                                            | n/a                       |

## Coverage areas

| Area                   | How                                                                                                                                                         | Status                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Schema compatibility   | `schema.test.ts` runs Better Auth's own migrations via `getTestInstance`, then round-trips rows, uniqueness and compound unique indexes through the adapter | ✅                            |
| Plugin registration    | `plugin.test.ts`: `hasPlugin`, `$ERROR_CODES` merge, missing organization plugin                                                                            | ✅                            |
| Configuration          | `options.test.ts`, `compose.test.ts`                                                                                                                        | ✅                            |
| Authorization          | `permissions.test.ts`: deny by default, explicit allow                                                                                                      | ✅                            |
| API behavior           | Per-endpoint integration tests through `auth.api.*` **and** the HTTP client (`getTestInstance().client`)                                                    | ⏳ with endpoints             |
| Multi-tenant isolation | Cross-tenant tests per endpoint ([multi-tenancy.md](multi-tenancy.md))                                                                                      | ⏳ with endpoints             |
| Adapter compatibility  | `CRM_TEST_ADAPTERS` matrix                                                                                                                                  | ✅ sqlite. Others are opt-in. |
| Type inference         | `plugin.test-d.ts`                                                                                                                                          | ✅                            |

## Adapter matrix

`tests/helpers/test-instance.ts` wraps Better Auth's `getTestInstance`, which
supports `sqlite | postgres | mysql | mongodb`. Integration suites use
`describe.each(getTestAdapters())`, so **the same test code runs on every
adapter**. CRM code stays free of database assumptions, and the test code
does too.

```sh
pnpm test                                   # sqlite (default)
CRM_TEST_ADAPTERS=sqlite,postgres pnpm test # needs `pg` and a running Postgres
```

A CI job with service containers for Postgres, MySQL and MongoDB is planned
for when endpoints land ⏳. The connection settings follow Better Auth's test
utilities.

## Conventions

- One `describe` per behavior and one assertion focus per `it`.
- Integration tests create an isolated instance per test. Nothing is shared.
- Tests import from `src/` (not `dist/`). Packaging is verified separately by
  `check:package` (publint + are-the-types-wrong).
- No snapshot tests of whole schemas, because they break on every field
  addition. Assert the specific shape that matters.
- Every new public type gets a type test. Every new constraint gets a negative
  test.
