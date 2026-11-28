# Better Auth compatibility

**Status as of 2026-11-27.** Every claim in the "Tested" column was produced by
running `scripts/compat.sh`. For each version, that script runs the full
`pnpm typecheck` and `pnpm test` (79 tests, including Better Auth migrations
on SQLite and real endpoint calls) in an isolated copy of the repository.

## Summary

| Series       | Status                            | Tested                | Not tested (admitted by the peer range) |
| ------------ | --------------------------------- | --------------------- | --------------------------------------- |
| 1.6.x        | ✅ Supported, with one limitation | **1.6.0**, **1.6.35** | 1.6.1 – 1.6.34                          |
| 1.7.x        | ✅ Supported                      | **1.7.0**, **1.7.28** | 1.7.1 – 1.7.27                          |
| 1.8.x beta   | 🧪 Beta-tested                    | **1.8.0-beta.11**     | later betas / RCs                       |
| 1.8.0 stable | ⛔ Not admitted                   | — (not released)      | —                                       |
| < 1.6, ≥ 1.9 | ⛔ Not admitted                   | —                     | —                                       |

Intermediate patch versions are covered by testing both ends of each series.
That is a reasonable but unproven assumption, and the weekly CI run re-checks
the newest patch of each series.

## Peer dependency range

```json
"peerDependencies": { "better-auth": ">=1.6.0 <1.8.0 || >=1.8.0-beta.11 <1.8.0" }
```

Verified with `semver.satisfies`:

| Version                      | `^1.6.0` | `>=1.6.0 <1.9.0` | **chosen**                |
| ---------------------------- | -------- | ---------------- | ------------------------- |
| 1.6.0, 1.6.35, 1.7.0, 1.7.28 | ✓        | ✓                | ✓                         |
| 1.8.0-beta.0                 | ·        | ·                | · (below the tested beta) |
| 1.8.0-beta.11, 1.8.0-rc.1    | ·        | ·                | ✓                         |
| 1.8.0, 1.8.3                 | ✓        | ✓                | ·                         |
| 1.9.0                        | ✓        | ·                | ·                         |

- **Prereleases need an explicit comparator.** Semver only matches a
  prerelease if a comparator has the same `major.minor.patch` tuple. `^1.6.0`
  therefore admits _no_ 1.8 beta, but does admit 1.9 and 2.0-style minors that
  were never tested.
- **The beta floor is the tested beta.** Earlier betas are not claimed.
- **1.8.0 stable is excluded on purpose** until it is released and the matrix
  passes. That release then needs a one-line range change to
  `>=1.6.0 <1.9.0`, made together with a passing CI run.
- Package managers warn, rather than fail, on peer mismatches (unless strict
  peers are enabled). Users on an unlisted version get a warning, not a
  broken install.

## Strategy

**One implementation, one build, one type entry point.** There are no
version-specific builds or compatibility packages. The full compatibility
layer is [`src/core/compat.ts`](../../src/core/compat.ts) (two exports), plus
one test helper. It was kept this small by these rules:

1. **Feature-detect by type shape, not version.** Write code against the
   structural intersection of the supported versions' types.
2. **Prefer the API that exists everywhere.** For example, use path-less
   `createAuthEndpoint` instead of `createAuthEndpoint.serverOnly`.
3. **Import only from `better-auth/*` public entry points that exist in every
   version.** Every subpath used (`/api`, `/db`, `/types`, `/client`,
   `/plugins/access`, `/plugins/organization`, `/adapters/memory`, `/test`)
   was checked in 1.6.0, 1.6.35, 1.7.0, 1.7.28 and 1.8.0-beta.11.
4. **Tests branch on capabilities, never on version strings.** See
   `tests/helpers/better-auth-version.ts` → `betterAuthCapabilities`.

## Known API differences (verified)

| Area                                                                  | 1.6.0              | 1.6.35                             | 1.7.x           | 1.8.0-beta.11 | Handling                                                                                                                                                                    |
| --------------------------------------------------------------------- | ------------------ | ---------------------------------- | --------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table-level `indexes` in `BetterAuthPluginDBSchema` (compound/unique) | ❌                 | ❌                                 | ✅              | ✅            | Own structural type `CrmTableIndex` / `CrmSchema` in `compat.ts`. 1.6 ignores the key at runtime (verified: migrations succeed, duplicates are not rejected).               |
| `createAuthEndpoint.serverOnly`                                       | ❌                 | ✅                                 | ✅              | ✅            | Path-less `createAuthEndpoint(options, handler)` + `SERVER_ONLY_METADATA`. This is exactly what `serverOnly` does internally in ≥ 1.6.35.                                   |
| Path-less `createAuthEndpoint(options, handler)`                      | ✅                 | ✅                                 | ✅              | ✅            | Used.                                                                                                                                                                       |
| `BetterAuthClientPlugin.$InferServerPlugin` type                      | `BetterAuthPlugin` | structural `InferableServerPlugin` | same as 1.6.35  | same          | `CrmPlugin` satisfies both.                                                                                                                                                 |
| `metadata.SERVER_ONLY`                                                | supported          | `@deprecated` in typings           | `@deprecated`   | `@deprecated` | Still set by Better Auth's own `serverOnly`. It is used only for defense in depth.                                                                                          |
| `BetterAuthPlugin.onPasswordReset`                                    | ❌                 | ❌                                 | ❌              | ✅            | Not used.                                                                                                                                                                   |
| Runtime schema checks (`db/schema-check`)                             | ❌                 | ❌                                 | ❌              | ✅            | Transparent with migrated databases (tests pass). Not verified: whether a missing CRM table or column is reported at startup. Expect stricter feedback on stale migrations. |
| `DBAdapter.transaction`                                               | ✅                 | ✅                                 | ✅              | ✅            | Used for every multi-step write. A real database transaction only when the adapter has transactions enabled; see [Transactions](#transactions).                             |
| `ctx.hasPlugin`                                                       | ✅                 | ✅                                 | ✅              | ✅            | Used.                                                                                                                                                                       |
| `APIError.from`, `mergeSchema`, `createAccessControl`                 | ✅                 | ✅                                 | ✅              | ✅            | Used.                                                                                                                                                                       |
| `getTestInstance` (`testWith`, `node:sqlite`)                         | ✅                 | ✅                                 | ✅              | ✅            | Used. On 1.6 its inferred type references an internal module, so the helper return type is written out explicitly (TS2883).                                                 |
| Bundled `zod`                                                         | ^4.3.6             | ^4.3.6                             | ^4.3.6 / ^4.5.4 | ^4.5.4        | The plugin depends on `zod ^4.5.4`. Schemas cross the boundary as Standard Schema, so differing zod instances are fine.                                                     |
| `better-call`                                                         | 1.3.5              | 1.4.0                              | 1.4.x           | 1.4.6         | No direct dependency. Only Better Auth re-exports are used.                                                                                                                 |

### 1.6 limitations

On Better Auth 1.6 the database does **not** enforce these compound unique
indexes:

- `crmContactTag (contactId, tagId)`
- `crmCompanyTag (companyId, tagId)`
- `crmDealTag (dealId, tagId)`
- `crmActivityRecordTag (activityId, tagId)`
- `crmTag (scopeId, slug)`
- `crmDealContact (dealId, contactId)`

Also, `crmActivity` timeline indexes and `crmDeal (pipeline, stage)` are not
created, so those queries are slower on large tables. Single-column `unique`
and `index` flags work on 1.6.

**Mitigation:** the assignment services (to be implemented) must check for an
existing row before inserting. That check is not race-free, so duplicates are
possible on 1.6 under concurrent writes. Users can add the indexes manually,
or upgrade to 1.7.

## What each run verifies

| Check                                                                                               | Where                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin registration, `hasPlugin`, `$ERROR_CODES` merge, init-time dependency errors                 | `tests/integration/plugin.test.ts`                                                                                                                                                                                     |
| Schema registration and migrations, adapter round-trips, uniqueness                                 | `tests/integration/schema.test.ts`                                                                                                                                                                                     |
| Endpoint behavior through `auth.api` and `auth.handler` (contacts, companies, deals, relationships) | `tests/integration/*.test.ts`                                                                                                                                                                                          |
| Type inference against that version's `.d.ts` (server plugin, `auth.api`, `$Infer`, client plugin)  | `tests/type-tests/*.test-d.ts` + `tsc` over `src`, `tests`, `examples`                                                                                                                                                 |
| Database adapters                                                                                   | SQLite in the matrix. The full suite also runs on PostgreSQL 16 in CI with the pinned Better Auth version ([testing.md](testing.md#postgresql)). MySQL/MongoDB are opt-in (`CRM_TEST_ADAPTERS`) and are not run in CI. |

## Transactions

CRM writes that touch several rows run in `adapter.transaction(cb)`: the
in-transaction reference and membership re-checks, a record plus its timeline
entries, and a delete plus its declared `onDelete` actions. Better Auth runs
`cb` in a database transaction only when the adapter has transactions enabled.
Otherwise it runs `cb` on the plain adapter, statement by statement.

| Adapter configuration                                               | Real transaction                                |
| ------------------------------------------------------------------- | ----------------------------------------------- |
| Kysely from a `pg` Pool, `mysql2` pool or `node:sqlite` / SQLite db | yes (enabled automatically)                     |
| Kysely given as `{ db, type }`                                      | only with `transaction: true`                   |
| `drizzleAdapter`, `prismaAdapter`                                   | only with `transaction: true` (default `false`) |
| `memoryAdapter`, Cloudflare D1                                      | no                                              |

Without a real transaction:

- the re-checks still run, immediately before the write, but nothing is rolled
  back if a later statement of the same request fails;
- a record and its timeline entries, or a delete and its `onDelete` actions,
  are written as separate statements, so a failure can leave part of them;
- compare-and-set updates (deal stages, lifecycle stages, task status) do not
  depend on transactions: each is one conditional `UPDATE`.

The PostgreSQL CI job runs with transactions enabled
([testing.md](testing.md#postgresql)); the memory adapter suites cover the
path without them.

## Migrations on PostgreSQL and MySQL

The CRM declares its tables so that each one comes after the CRM tables it
references, so a first migration creates them in a valid order.

**Known limitation: enabling a module later.** Better Auth's migration adds
missing columns to existing tables before it creates new tables. When a
database already has CRM tables and a newly enabled module adds a table plus a
column on an existing table that references it (for example `companies: true`
after contacts: `crmContact.companyId` → `crmCompany`), PostgreSQL rejects the
`ALTER TABLE` with `relation "crmCompany" does not exist`, and re-running fails
the same way. SQLite does not check the target and is not affected.
Workaround: `npx @better-auth/cli generate` and run the `CREATE TABLE`
statements before the `ALTER TABLE … ADD COLUMN` statements. Verified on
PostgreSQL 16; a subsequent `migrate` then has nothing left to do.

## Running the matrix

```sh
pnpm test:compat                          # 1.6.0, release-1.6, 1.7.0, latest, beta
scripts/compat.sh 1.6.12 1.8.0-beta.12    # any versions or dist-tags
```

CI (`.github/workflows/ci.yml`, job `better-auth-compat`) runs the same
matrix on every PR and weekly. The `beta` entry is `continue-on-error`. A
beta regression is reported, but it does not block merges. Fix it before the
next beta-floor bump.

## Beta policy

1. The beta floor in the peer range is the newest beta that passed the matrix.
2. When a new beta breaks the suite, decide whether it is a regression in
   Better Auth (report it upstream) or an intentional change (adapt, keeping
   1.6/1.7 green).
3. When 1.8.0 is released: run the matrix and widen the range to `<1.9.0`.
   Then decide whether to keep 1.6 support (ADR 0013).
