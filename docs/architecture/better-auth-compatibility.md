# Better Auth compatibility

**Status as of 2026-11-27.** Every claim in the "Tested" column was produced by
running `scripts/compat.sh`. For each version, that script runs the full
`pnpm typecheck` and `pnpm test` (79 tests, including Better Auth migrations
on SQLite and real endpoint calls) in an isolated copy of the repository.

## Summary

The 0.1.3 release (webhooks, lifecycle hooks, webhook maintenance) was
verified with `scripts/compat.sh 1.6.0 1.6.35 1.7.0 1.7.29 1.8.0-beta.12`
(typecheck and the full suite on SQLite and the memory adapter, per version)
on the final code. Earlier rows of this table come from earlier releases.

| Series       | Status                            | Tested                               | Not tested (admitted by the peer range) |
| ------------ | --------------------------------- | ------------------------------------ | --------------------------------------- |
| 1.6.x        | ✅ Supported, with one limitation | **1.6.0**, **1.6.35**                | 1.6.1 – 1.6.34                          |
| 1.7.x        | ✅ Supported                      | **1.7.0**, **1.7.28**, **1.7.29**    | 1.7.1 – 1.7.27                          |
| 1.8.x beta   | 🧪 Beta-tested                    | **1.8.0-beta.11**, **1.8.0-beta.12** | later betas / RCs                       |
| 1.8.0 stable | ⛔ Not admitted                   | — (not released)                     | —                                       |
| < 1.6, ≥ 1.9 | ⛔ Not admitted                   | —                                    | —                                       |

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

| Check                                                                                               | Where                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin registration, `hasPlugin`, `$ERROR_CODES` merge, init-time dependency errors                 | `tests/integration/plugin.test.ts`                                                                                                                                                                              |
| Schema registration and migrations, adapter round-trips, uniqueness                                 | `tests/integration/schema.test.ts`                                                                                                                                                                              |
| Endpoint behavior through `auth.api` and `auth.handler` (contacts, companies, deals, relationships) | `tests/integration/*.test.ts`                                                                                                                                                                                   |
| Type inference against that version's `.d.ts` (server plugin, `auth.api`, `$Infer`, client plugin)  | `tests/type-tests/*.test-d.ts` + `tsc` over `src`, `tests`, `examples`                                                                                                                                          |
| Database adapters                                                                                   | SQLite in the matrix. The full suite also runs on PostgreSQL 16, MySQL 8.4 and MongoDB 7 in CI with the pinned Better Auth version ([testing.md](testing.md#postgresql), [MySQL](#mysql), [MongoDB](#mongodb)). |

## Transactions

CRM writes that touch several rows run in `adapter.transaction(cb)`: the
in-transaction reference and membership re-checks, a record plus its timeline
entries, and a delete plus its declared `onDelete` actions. Better Auth runs
`cb` in a database transaction only when the adapter has transactions enabled.
Otherwise it runs `cb` on the plain adapter, statement by statement.

| Adapter configuration                                               | Real transaction                                                                                            |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Kysely from a `pg` Pool, `mysql2` pool or `node:sqlite` / SQLite db | Better Auth ≥ 1.7: yes (enabled automatically). 1.6: **no**, pass `{ db: kysely, type, transaction: true }` |
| Kysely given as `{ db, type }`                                      | only with `transaction: true`                                                                               |
| `drizzleAdapter`, `prismaAdapter`                                   | only with `transaction: true` (default `false`)                                                             |
| `memoryAdapter`, Cloudflare D1                                      | no                                                                                                          |

Without a real transaction:

- the re-checks still run, immediately before the write, but nothing is rolled
  back if a later statement of the same request fails;
- a record and its timeline entries, or a delete and its `onDelete` actions,
  are written as separate statements, so a failure can leave part of them;
- compare-and-set updates (deal stages, lifecycle stages, task status) do not
  depend on transactions: each is one conditional `UPDATE`.

**Webhooks need real transactions.** With `webhooks` enabled in the default
`"transactional"` outbox mode, `crm()` probes the adapter at startup and
refuses to start if `transaction(cb)` does not run in a database transaction
(Better Auth then passes the adapter itself as `trx`). Set
`webhooks.outbox: "best-effort"` to accept adapters without transactions
([webhooks.md › Adapter guarantees](webhooks.md#adapter-guarantees)). The
memory adapter of Better Auth 1.7 runs real transactions; the webhook suite
also covers an adapter wrapped to run without them. On Better Auth 1.6,
Kysely runs without transactions unless given `{ db, type, transaction: true }`
(see the table above), so the default outbox mode needs that configuration;
the 1.6 compatibility runs exercise the webhook suite in `"best-effort"` mode.

The PostgreSQL CI job runs with transactions enabled
([testing.md](testing.md#postgresql)); the memory adapter suites cover the
path without them.

## Timestamp precision and lifecycle hooks

When an operation has a registered `before*` hook, its write is guarded by
the record's `updatedAt` ([hooks guide › 6](../guides/hooks.md#6-transactions-and-after-commit)).
The guard writes a new `updatedAt` and checks it, to the millisecond, in the
returned row (`src/core/compare-and-set.ts`). The adapter and its schema
must therefore store `updatedAt` with at least millisecond precision.

Every tested setup does: SQLite, PostgreSQL, MySQL (Better Auth creates
`timestamp(3)`), MongoDB and the memory adapter. A custom adapter or schema
that stores whole seconds (for example a MySQL `timestamp` or `datetime`
column without fractional seconds) makes every guarded write fail with
`409 RECORD_CONFLICT`. This is a requirement for adapters used with
lifecycle hooks, not for every CRM operation: without hooks, record writes do
not check `updatedAt`. Two webhook writes check stored dates the same way and
need the same precision: rotating a webhook secret
(`409 WEBHOOK_SECRET_CONFLICT`) and retrying a delivery
(`409 WEBHOOK_DELIVERY_PENDING`).

## Migrations on PostgreSQL and MySQL

The CRM declares its tables so that each one comes after the CRM tables it
references, so a first migration creates them in a valid order.

**Known limitation: enabling a module later.** Better Auth's migration adds
missing columns to existing tables before it creates new tables. When a
database already has CRM tables and a newly enabled module adds a table plus a
column on an existing table that references it (for example `companies: true`
after contacts: `crmContact.companyId` → `crmCompany`), PostgreSQL rejects the
`ALTER TABLE` with `relation "crmCompany" does not exist`, and re-running fails
the same way. SQLite does not check the target and is not affected. MySQL is
not affected either, because Better Auth creates no foreign keys there (see
[MySQL](#mysql)); verified with Better Auth 1.7.28 on MySQL 8.4.
Workaround: `npx @better-auth/cli generate` and run the `CREATE TABLE`
statements before the `ALTER TABLE … ADD COLUMN` statements. Verified on
PostgreSQL 16; a subsequent `migrate` then has nothing left to do.

## MySQL

Verified on **MySQL 8.4.13** with Better Auth 1.7.28 (the pinned
devDependency): the full suite passes, and CI runs it on every PR
([testing.md](testing.md#mysql)). MySQL behaves differently from SQLite and
PostgreSQL in these ways:

- **No foreign keys.** Better Auth's migration declares references inline
  (`col REFERENCES …`), which MySQL parses and ignores, so neither Better
  Auth's nor the CRM's tables get foreign keys. The CRM does not rely on them:
  references are checked in the write transaction and declared `onDelete`
  actions run in code, the path the memory-adapter suites also cover
  ([relationships.md](relationships.md)). Rows written outside the CRM are not
  checked by the database. The in-transaction check is not a lock, so a
  delete racing a write can still leave an orphaned reference on MySQL
  ([relationships.md › Concurrency and limits](relationships.md#concurrency-and-limits)).
- **Dates are `timestamp(3)`.** Milliseconds are kept, but only 1970 to
  2038-01-19 fits. The CRM rejects stored dates outside
  `1970-01-02T00:00:00.000Z … 2038-01-18T00:00:00.000Z` with `400` on every
  database; before, MySQL failed with a database error (500). `mysql2`
  converts dates in the Node process's local time zone by default; the range
  holds for any offset (tested with TZ from UTC−12 to UTC+14).
- **Time zone: set `timezone: "Z"` on the `mysql2` pool** (or run Node in
  UTC). With the default `"local"` and a Node time zone that observes
  daylight saving time, two instants in the hour the clocks fall back are sent
  as the same local time and read back as one of them: on MySQL 8.4 with
  `TZ=Europe/Berlin`, an `occurredAt` of `2026-10-25T01:30Z` came back as
  `00:30Z`. This affects every date column, Better Auth's own included, and the
  CRM cannot change the application's pool. With `timezone: "Z"` both values
  round-trip exactly (verified with the server's default UTC time zone). CI
  runs in UTC.
- **Collation.** The default `utf8mb4_0900_ai_ci` compares strings without
  case and accents (`é` = `e`, `ß` = `ss`). Contact emails are stored
  lowercase, so nothing changes there. Tag names that differ only in accents
  are the same tag on MySQL ([tags.md › Limits](tags.md#limits)). Keyset
  pagination stays consistent: the database both sorts and compares, and the
  only string sort key (tag `slug`) cannot hold two collation-equal values in
  one scope (unique index, or the service check on Better Auth 1.6).
- **Compare-and-set.** Better Auth 1.7.28's MySQL adapter returns `null` when a
  conditional `update` matched nothing. It reads the matched-row count, which
  depends on `mysql2`'s default `FOUND_ROWS` connection flag; do not remove
  that flag. The CRM's content check
  (`src/core/compare-and-set.ts`) is not needed there but stays for 1.6.
  The deterministic race tests (deal stages, lifecycles, task status) pass.

**Not verified:** Better Auth 1.6 on MySQL. Its test utilities share one
`better_auth` database between instances, so the suite cannot run there
isolated; a run of the compare-and-set suite alone on 1.6.35 timed out without
a determined cause. The 1.6-specific handling (an `update` that re-selects by
id) therefore remains untested, and so do the 1.6 + MySQL limits in
[deals.md](deals.md#api) and [activities.md](activities.md).

## MongoDB

Verified on **MongoDB 7.0** (single-node replica set) with Better Auth 1.7.28
(the pinned devDependency): the full suite passes, and CI runs it on every PR
([testing.md](testing.md#mongodb)). Configure the adapter with the client, so
the CRM's writes run in real transactions:

```ts
import { mongodbAdapter } from "better-auth/adapters/mongodb";

betterAuth({
  database: mongodbAdapter(db, { client }),
  plugins: [
    crm({
      /* … */
    }),
  ],
});
```

- **Transactions need a replica set.** With `client`, Better Auth's adapter
  runs `adapter.transaction()` as a MongoDB transaction, and a standalone
  `mongod` rejects those. Use a replica set (a single node is enough), or pass
  `transaction: false` and accept the [non-transactional
behavior](#transactions).
- **No migrations, indexes from the schema.** Collections are created on
  first write. Better Auth's adapter creates single-field indexes at startup
  and the schema's compound indexes (also unique ones) on first use of a
  model. On Better Auth ≥ 1.7 the CRM's compound unique indexes are therefore
  enforced on MongoDB too: tag slugs, tag assignments, deal ↔ contact links,
  attribute keys. Better Auth 1.6 creates no compound indexes.
- **Index setup on a fresh database (fixed by the CRM).** On 1.7, the
  adapter builds a model's compound indexes lazily and waits for them, and
  it builds them outside the transaction's session. Inside a CRM write
  transaction, that build needs a lock the open transaction holds. It waits
  until MongoDB aborts the transaction, about 60 s by default, so on a fresh
  database the first write to each CRM collection stalled for about a minute
  (reproduced on MongoDB 7). Since 0.1.2, `crm()` builds them once when Better
  Auth initializes: it runs one `updateMany` per CRM model that matches no
  document, outside any transaction (`src/core/mongodb.ts`). If the database
  user lacks `createIndex`, the CRM logs a warning and starts anyway. Create
  the indexes yourself in that case.
- **Record shape.** Fields a create leaves out are written as `null`, so CRM
  records read the same as on SQL databases (`jobTitle: null`, not a missing
  field). Before 0.1.2, MongoDB omitted them.
- **No foreign keys.** As on MySQL, references are checked in the write
  transaction and declared `onDelete` actions run in code
  ([relationships.md](relationships.md)).
- **Concurrency.** Two transactions that write the same document conflict:
  MongoDB fails the later one with a write conflict instead of making it wait
  as PostgreSQL and MySQL do. The CRM's compare-and-set updates decide
  correctly; the deterministic race tests (deal stages, lifecycles, task
  status, contact links) pass. A write conflict between truly simultaneous
  requests aborts the losing transaction, so nothing of it is written. It is
  not mapped to a CRM error code, and the race tests do not exercise it.
- **Ids** are `ObjectId`s, exposed as 24-character hex strings. Cursors and
  references treat them as opaque strings.

**Not verified:** Better Auth 1.6 on MongoDB, MongoDB versions other than 7,
sharded clusters, and the adapter without `client` (no transactions).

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
