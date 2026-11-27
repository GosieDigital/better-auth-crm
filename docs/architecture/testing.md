# Testing strategy

All tests run with **Vitest**. Type tests use Vitest's built-in
`expectTypeOf` typecheck mode.

| Layer                | Location                       | Scope                                                                                                           | Database                  |
| -------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Unit                 | `tests/unit/*.test.ts`         | Pure functions: option resolution, module selection, schema building, validation, authorization, events         | none                      |
| Plugin / integration | `tests/integration/*.test.ts`  | Real `betterAuth()` instances: registration, init checks, migrations, adapter round-trips, ⏳ endpoint behavior | memory, sqlite (+ matrix) |
| Type                 | `tests/type-tests/*.test-d.ts` | Inference, contract conformance, negative cases (`@ts-expect-error`)                                            | n/a                       |

## Coverage areas

| Area                  | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Status                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Schema compatibility  | `schema.test.ts` runs Better Auth's own migrations via `getTestInstance`, then round-trips rows, uniqueness and compound unique indexes through the adapter                                                                                                                                                                                                                                                                                                                   | ✅                                             |
| Plugin registration   | `plugin.test.ts`: `hasPlugin`, `$ERROR_CODES` merge, companies without the organization plugin, user deletion on an adapter without FKs                                                                                                                                                                                                                                                                                                                                       | ✅                                             |
| Configuration         | `options.test.ts`, `compose.test.ts`, `lifecycle.test.ts` (normalization, validation, transitions), `deal-validation.test.ts`                                                                                                                                                                                                                                                                                                                                                 | ✅                                             |
| Authorization         | `permissions.test.ts`: deny by default, explicit allow. `access.test.ts`: policy context, trusted vs. session callers, missing session                                                                                                                                                                                                                                                                                                                                        | ✅                                             |
| API foundation        | `listing.test.ts` (pagination schema, cursors, filters), `access.test.ts` through a test-only probe plugin (`tests/helpers/access-probe.ts`), `foundation.test-d.ts`                                                                                                                                                                                                                                                                                                          | ✅                                             |
| Contacts API          | `contacts.test.ts` (contacts without users, identity linking, ownership, CRUD, authorization, cross-scope isolation, concealment, filters, pagination, lifecycle transitions, events, activities, dependent deletion, user deletion, HTTP), `contact-validation.test.ts`, `contacts.test-d.ts`                                                                                                                                                                                | ✅                                             |
| Companies API         | `companies.test.ts` (CRUD, validation, roles, ownership assignment, scope isolation with app-defined tenancy and single-tenant mode, contacts ↔ companies, deletion integrity), `company-validation.test.ts`, `companies.test-d.ts`                                                                                                                                                                                                                                           | ✅                                             |
| Relationships         | `relationships.test.ts` (integrity checks generated from the declared references on SQLite and the memory adapter, user deletion, concurrent deletion), `unit/relationships.test.ts`                                                                                                                                                                                                                                                                                          | ✅                                             |
| Deals API             | `deals.test.ts` (CRUD over `auth.api` and `auth.handler`, validation, roles, owner assignment, scope isolation, concealment, lifecycle transitions, company association, contact links, duplicates, deletion integrity, user deletion, concurrent deletion of referenced records, filters, pagination), `deal-validation.test.ts`, `deals.test-d.ts`                                                                                                                          | ✅                                             |
| Activities API        | `activities.test.ts` on SQLite **and** the memory adapter (CRUD, task status and `completedAt`, validation, links and relinking, history kept when contacts/companies/deals/users are deleted, default-deny, roles, assignment, hidden records, cross-scope and IDOR probes, filters, sorting, pagination, deterministic interleavings for deleted references, cleared links, status conflicts and deleted activities), `activity-validation.test.ts`, `activities.test-d.ts` | ✅                                             |
| Scope isolation       | Operating models: `tenancy.test.ts` (single-tenant, custom multi-tenant without organizations, organization resolver). Foundation: `access.test.ts`, `scope.test.ts` (resolver denial, client-selected scope, organization scope, cross-scope lookups/lists/relations). Per endpoint: `contacts.test.ts`, `companies.test.ts`, `deals.test.ts`, `activities.test.ts`; required with each new endpoint ([multi-tenancy.md](multi-tenancy.md))                                  | ✅                                             |
| Adapter compatibility | `CRM_TEST_ADAPTERS` matrix                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ sqlite. Others are opt-in.                  |
| Type inference        | `plugin.test-d.ts`, `lifecycle.test-d.ts` (stage unions, config errors, transitions, events), `deals.test-d.ts` (`auth.api` and client inputs/results, no endpoint leakage)                                                                                                                                                                                                                                                                                                   | ✅                                             |
| Better Auth versions  | `scripts/compat.sh`                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅ 1.6.0, 1.6.35, 1.7.0, 1.7.28, 1.8.0-beta.11 |

## Better Auth version matrix

`scripts/compat.sh <versions…>` copies the repository (tracked and
untracked, non-ignored files) into a temporary directory, installs the
requested `better-auth` version, and runs `pnpm typecheck && pnpm test`.
`pnpm test:compat` runs `1.6.0 release-1.6 1.7.0 latest beta`. CI runs the
same matrix per PR and weekly. Results and the version-difference table are
in [better-auth-compatibility.md](better-auth-compatibility.md).

Tests that depend on a version difference branch on
`betterAuthCapabilities` (`tests/helpers/better-auth-version.ts`), never on
version strings. Example: the duplicate tag assignment test expects a
rejection only when `tableIndexes` is available.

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
