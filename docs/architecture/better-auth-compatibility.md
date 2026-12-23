# Better Auth compatibility

**Status: release 0.1.5 (in preparation).** "Tested" means that the full `pnpm typecheck` and
`pnpm test` passed on the 0.1.5 code with exactly that version, on SQLite and
the memory adapter, including Better Auth's migrations and real endpoint calls.
`scripts/compat.sh` runs both in an isolated copy of the repository.

## Summary

| Series       | Status                        | Tested                                 | Not tested (admitted by the peer range)    |
| ------------ | ----------------------------- | -------------------------------------- | ------------------------------------------ |
| < 1.7.16     | ⛔ Refused at startup (below) | —                                      | —                                          |
| ≥ 1.7.16     | ✅ Supported                  | **1.7.16**, **1.7.28**, **1.7.31**     | every other 1.7 version from 1.7.16        |
| 1.8.x beta   | 🧪 Experimental               | 1.8.0-beta.13 (SQLite and memory only) | all other betas and RCs from 1.8.0-beta.11 |
| 1.8.0 stable | ⛔ Not admitted               | — (not released)                       | —                                          |
| ≥ 1.9        | ⛔ Not admitted               | —                                      | —                                          |

- **1.7.28** is the development version. The full suite also passed with it on
  PostgreSQL, MySQL and MongoDB.
- **1.7.16**, the oldest supported version: the full suite also passed on
  PostgreSQL, MySQL and MongoDB.
- **1.7.31**: on PostgreSQL, MySQL and MongoDB, those same tests passed.
- **1.8 beta** is admitted for trying out, and only tested on SQLite and the
  memory adapter: on `1.8.0-beta.13` the typecheck and all tests passed.

The rows for older versions below (API differences, 1.6 limitations) are for
readers of databases those versions migrated; the plugin no longer runs on
them.

Intermediate patch versions are covered by testing both ends of each series.
That is a reasonable but unproven assumption, and the weekly CI run re-checks
the newest patch of each series.

## Peer dependency range

```json
"peerDependencies": { "better-auth": ">=1.7.16 <1.8.0 || >=1.8.0-beta.11 <1.8.0" }
```

The floor was raised from 1.6.0 to 1.7.16 in 0.1.5 (see [Minimum version
1.7.16](#minimum-version-1716)).

Verified with `semver.satisfies`:

| Version                   | `^1.7.16` | `>=1.7.16 <1.9.0` | **chosen**               |
| ------------------------- | --------- | ----------------- | ------------------------ |
| 1.6.x, 1.7.0 – 1.7.15     | ·         | ·                 | ·                        |
| 1.7.16, 1.7.28, 1.7.31    | ✓         | ✓                 | ✓                        |
| 1.8.0-beta.0              | ·         | ·                 | · (below the beta floor) |
| 1.8.0-beta.11, 1.8.0-rc.1 | ·         | ·                 | ✓                        |
| 1.8.0, 1.8.3              | ✓         | ✓                 | ·                        |
| 1.9.0                     | ✓         | ·                 | ·                        |

- **Prereleases need an explicit comparator.** Semver only matches a
  prerelease if a comparator has the same `major.minor.patch` tuple. `^1.7.16`
  therefore admits _no_ 1.8 beta, but does admit 1.9 and 2.0-style minors that
  were never tested.
- **The release floor is 1.7.16**: `crm()` also refuses older versions at
  startup (below).
- **The beta floor is the beta an earlier release was tested with.** Earlier
  betas are not admitted.
- **1.8.0 stable is excluded on purpose** until it is released and the matrix
  passes. That release then needs a one-line range change to
  `>=1.7.16 <1.9.0`, made together with a passing CI run.
- **Package managers treat a mismatch differently.** npm stops with `ERESOLVE` if you pinned an older Better Auth. If your `package.json` allows a newer one (`^1.6.35`), npm raises Better Auth to the newest 1.7.x without a message. Others may only warn. Update Better Auth first, as a step of its own.

## Minimum version 1.7.16

`crm()` refuses to start on Better Auth older than 1.7.16. Two reasons:

- **Security.** Better Auth published security advisories for versions before 1.7.16, some of them critical (below). 1.7.16 is the first 1.7 version to which none of them applies.
- **Indexes.** From 1.7 on, Better Auth creates indexes over several columns. Better Auth 1.6 does not, so there the database cannot reject two identical tags or assignments that arrive at the same moment.

The check runs first in the plugin's `init`. It reads `AuthContext.version`, which Better Auth sets from `@better-auth/core`'s version constant; `better-auth` does not export its `package.json`. A version below 1.7.16, a 1.7.16 prerelease, a missing or an unparseable version all fail with `CrmConfigurationError` and this fixed message:

```text
crm(): this version of the CRM requires Better Auth 1.7.16 or later; refusing to start. Upgrade better-auth (docs/architecture/better-auth-compatibility.md).
```

Tests: `tests/unit/better-auth-version-floor.test.ts` (refusal path through `init`, version comparison, and the installed version passing).

**Security advisories of Better Auth before 1.7.16** (as of 23 December 2026). None of them is in this plugin.

- **1.7.16** contains [Better Auth's security release of 3 November 2026](https://better-auth.com/blog/security-release-2026-11-03): twelve advisories, one of them critical.
- **1.7.7** fixed three more: [GHSA-965c-763c-88jm](https://github.com/advisories/GHSA-965c-763c-88jm) (critical: Magic Link together with a social or generic OAuth provider), [GHSA-r4xp-prcw-77qf](https://github.com/advisories/GHSA-r4xp-prcw-77qf) (high: the OAuth Proxy plugin) and [GHSA-44jh-23m7-hpcf](https://github.com/advisories/GHSA-44jh-23m7-hpcf) (low: the Drizzle adapter with rate limits stored in PostgreSQL).
- **1.6** has more. Look up your version in [Better Auth's advisories](https://github.com/better-auth/better-auth/security/advisories).

Do not rely on `npm audit` for this: npm's data had only one of the twelve advisories on that date.

Update every `@better-auth/*` package together with `better-auth`.

**For some of them, updating is not enough.** Read the advisory if your application used:

| Used with an older version       | After the update                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The Expo plugin                  | Rotate the application secret if the vulnerable endpoint was reachable, [GHSA-4wq4-2ppv-q3hg](https://github.com/better-auth/better-auth/security/advisories/GHSA-4wq4-2ppv-q3hg)                                                                                                                                                                                              |
| The Electron plugin              | Rotate the application secret and the client secrets of all social providers, [GHSA-9p5w-h4pr-fcrc](https://github.com/better-auth/better-auth/security/advisories/GHSA-9p5w-h4pr-fcrc)                                                                                                                                                                                        |
| The Phone Number plugin          | **Clear the unverified numbers that are already stored**, [GHSA-q747-mqgr-4gh7](https://github.com/advisories/GHSA-q747-mqgr-4gh7)                                                                                                                                                                                                                                             |
| The Organization plugin          | Check stored invitations and members for role names with extra spaces, and review owners whom those members invited. **Do not simply remove the spaces**: that can make someone an owner. This also matters for the CRM if your `authorize` policy uses these roles, [GHSA-c85h-5mrr-mgx4](https://github.com/better-auth/better-auth/security/advisories/GHSA-c85h-5mrr-mgx4) |
| MySQL or MariaDB with serial ids | A user could receive another user's session, and with it that user's access to the CRM. Update every `@better-auth/*` package as well, and consider ending all existing sessions, [GHSA-48c2-w96j-mv3m](https://github.com/better-auth/better-auth/security/advisories/GHSA-48c2-w96j-mv3m)                                                                                    |
| The Stripe plugin                | Check for Stripe customer ids stored with several users, [GHSA-x8j7-xh58-rv6x](https://github.com/better-auth/better-auth/security/advisories/GHSA-x8j7-xh58-rv6x)                                                                                                                                                                                                             |

This table is not complete. Some fixes also need a change to your configuration.

## Which 1.7 version to install

1.7.16 is the minimum, not the recommendation. **Install the newest 1.7.x.**

| Version | Why it matters                                                                                                                           |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1.7.16  | The oldest version `crm()` starts on.                                                                                                    |
| 1.7.21  | Recommended on MongoDB: from here on Better Auth creates indexes on a single field.                                                      |
| 1.7.23  | On PostgreSQL, needed while you still run CRM 0.1.4, for webhooks and `enum` attributes ([below](#lists-in-json-columns-on-postgresql)). |

**Databases created with Better Auth 1.7.0, 1.7.1 or 1.7.2.** These versions added a required `issuer` column to Better Auth's own `account` table. Later versions, 1.7.16 included, do not write it, and on such a database the first sign-up fails with `Database schema mismatch`. `migrate` does not help: it reports nothing to do. With your application stopped, before you start it on the new version, remove the index and then the requirement or the column, in this order, as [Better Auth's 1.7 upgrade guide](https://www.better-auth.com/docs/guides/1-7-upgrade-guide#account-identity-keeps-the-provider-key) describes for each database. Databases created with 1.6 or with 1.7.3 or later do not have the column. The CRM neither reads nor changes this table.

### Lists in JSON columns on PostgreSQL

Two CRM fields store a list as JSON: a webhook's `events` and an attribute's
`options`. Up to 1.7.22, Better Auth's Kysely adapter hands such a list to the
`pg` driver unchanged, and `pg` writes it as a PostgreSQL array. With CRM
0.1.4, creating a webhook or an `enum` attribute therefore failed on
PostgreSQL with `invalid input syntax for type json` on every version from
1.7.0 to 1.7.22 (0.1.4 was run with each of them). Since 0.1.5 the CRM wraps the list for the
write (`src/core/json-array.ts`), so it works on every supported version. The stored value
is the same JSON list that 0.1.4 stored, on every database and adapter named
below, and the fix changes no table.

Better Auth's `databaseHooks` do not run for CRM tables.

Tested with the fix: PostgreSQL (`pg`), MySQL, SQLite, MongoDB and the memory
adapter.

Tests: `tests/integration/json-array-fields.test.ts` (on PostgreSQL with
1.7.16 in CI) and `tests/unit/json-list-fields.test.ts` (every `json` field of
the schema is known, and each list has the wrapper).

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
   was checked in 1.6.0, 1.6.35, 1.7.0, 1.7.16, 1.7.28, 1.7.31 and
   1.8.0-beta.11.
4. **Tests branch on capabilities, never on version strings.** See
   `tests/helpers/better-auth-version.ts` → `betterAuthCapabilities`.

## Known API differences (verified)

| Area                                                                  | 1.6.0              | 1.6.35                             | 1.7.x                          | 1.8.0-beta.11 | Handling                                                                                                                                                                    |
| --------------------------------------------------------------------- | ------------------ | ---------------------------------- | ------------------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table-level `indexes` in `BetterAuthPluginDBSchema` (compound/unique) | ❌                 | ❌                                 | ✅                             | ✅            | Own structural type `CrmTableIndex` / `CrmSchema` in `compat.ts`. 1.6 ignores the key at runtime (verified: migrations succeed, duplicates are not rejected).               |
| `createAuthEndpoint.serverOnly`                                       | ❌                 | ✅                                 | ✅                             | ✅            | Path-less `createAuthEndpoint(options, handler)` + `SERVER_ONLY_METADATA`. This is exactly what `serverOnly` does internally in ≥ 1.6.35.                                   |
| Path-less `createAuthEndpoint(options, handler)`                      | ✅                 | ✅                                 | ✅                             | ✅            | Used.                                                                                                                                                                       |
| `BetterAuthClientPlugin.$InferServerPlugin` type                      | `BetterAuthPlugin` | structural `InferableServerPlugin` | same as 1.6.35                 | same          | `CrmPlugin` satisfies both.                                                                                                                                                 |
| `metadata.SERVER_ONLY`                                                | supported          | `@deprecated` in typings           | `@deprecated`                  | `@deprecated` | Still set by Better Auth's own `serverOnly`. It is used only for defense in depth.                                                                                          |
| `BetterAuthPlugin.onPasswordReset`                                    | ❌                 | ❌                                 | ❌                             | ✅            | Not used.                                                                                                                                                                   |
| Runtime schema checks (`db/schema-check`)                             | ❌                 | ❌                                 | ✅ (seen on 1.7.16 and 1.7.31) | ✅            | Transparent with migrated databases (tests pass). Not verified: whether a missing CRM table or column is reported at startup. Expect stricter feedback on stale migrations. |
| `DBAdapter.transaction`                                               | ✅                 | ✅                                 | ✅                             | ✅            | Used for every multi-step write. A real database transaction only when the adapter has transactions enabled; see [Transactions](#transactions).                             |
| `ctx.hasPlugin`                                                       | ✅                 | ✅                                 | ✅                             | ✅            | Used.                                                                                                                                                                       |
| `APIError.from`, `mergeSchema`, `createAccessControl`                 | ✅                 | ✅                                 | ✅                             | ✅            | Used.                                                                                                                                                                       |
| `getTestInstance` (`testWith`, `node:sqlite`)                         | ✅                 | ✅                                 | ✅                             | ✅            | Used. On 1.6 its inferred type references an internal module, so the helper return type is written out explicitly (TS2883).                                                 |
| Bundled `zod`                                                         | ^4.3.6             | ^4.3.6                             | ^4.3.6 / ^4.5.4                | ^4.5.4        | The plugin depends on `zod ^4.5.4`. Schemas cross the boundary as Standard Schema, so differing zod instances are fine.                                                     |
| `better-call`                                                         | 1.3.5              | 1.4.0                              | 1.4.x                          | 1.4.6         | No direct dependency. Only Better Auth re-exports are used.                                                                                                                 |

### 1.6 limitations

The plugin no longer runs on 1.6. This section is for databases that 1.6
migrated: they lack these indexes until Better Auth 1.7's migration has created
them.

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

## What each run verifies

| Check                                                                                               | Where                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin registration, `hasPlugin`, `$ERROR_CODES` merge, init-time dependency errors                 | `tests/integration/plugin.test.ts`                                                                                                                                                                                                                |
| Schema registration and migrations, adapter round-trips, uniqueness                                 | `tests/integration/schema.test.ts`                                                                                                                                                                                                                |
| Endpoint behavior through `auth.api` and `auth.handler` (contacts, companies, deals, relationships) | `tests/integration/*.test.ts`                                                                                                                                                                                                                     |
| Type inference against that version's `.d.ts` (server plugin, `auth.api`, `$Infer`, client plugin)  | `tests/type-tests/*.test-d.ts` + `tsc` over `src`, `tests`, `examples`                                                                                                                                                                            |
| Database adapters                                                                                   | SQLite in the matrix. The full suite also runs on PostgreSQL 16, MySQL 8.4 and MongoDB 7 in CI with the pinned Better Auth version, and on PostgreSQL 16 with 1.7.16 ([testing.md](testing.md#postgresql), [MySQL](#mysql), [MongoDB](#mongodb)). |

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

**Webhooks need real transactions.** With `webhooks` enabled in the default
`"transactional"` outbox mode, `crm()` probes the adapter at startup and
refuses to start if `transaction(cb)` does not run in a database transaction
(Better Auth then passes the adapter itself as `trx`). Set
`webhooks.outbox: "best-effort"` to accept adapters without transactions
([webhooks.md › Adapter guarantees](webhooks.md#adapter-guarantees)). The
memory adapter runs real transactions; the webhook suite also covers an adapter
wrapped to run without them.

The PostgreSQL CI job runs with transactions enabled
([testing.md](testing.md#postgresql)); the memory adapter suites cover the
path without them.

## Record versions and timestamp precision

Since 0.1.4, conditional writes compare an integer `version` column instead
of `updatedAt` ([ADR 0037](../adr/0037-record-version-counter.md)). Lifecycle
hook guards, webhook secret rotation and delivery retry no longer compare
stored dates, so they do not depend on the precision a database or a custom
schema keeps for timestamps. (Better Auth's own schemas store milliseconds on
every tested setup.)

The `version` column is nullable so that Better Auth 1.6, which adds new
columns without their default, can add it to existing tables. Rows created
before 0.1.4 hold `NULL` until their first write; Better Auth 1.7 fills them
with `0`. Both work.

## Database adapters: evidence

What each adapter is verified with, as of 0.1.5; the
Drizzle and Prisma probes were made with 0.1.4 and not repeated. "Suite" means the full test
suite (every integration test, including the concurrency, webhook, prune and
P-15 suites) through Better Auth's adapter for that database.

The CRM has no database adapter of its own. "Supported" means the full suite
passes; for everything else, Better Auth may support it, but we have not
verified it.

| Adapter                                    | Evidence                                                                                                              | Status                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Kysely + SQLite                            | Suite, every CI run and every compatibility run                                                                       | ✅ Supported                 |
| Kysely + PostgreSQL 16                     | Suite in CI, transactions on                                                                                          | ✅ Supported                 |
| Kysely + MySQL 8.4                         | Suite in CI, transactions on (0.1.4 also run locally on MySQL 8.0)                                                    | ✅ Supported                 |
| MongoDB 7 (replica set)                    | Suite in CI, transactions on                                                                                          | ✅ Supported                 |
| `memoryAdapter`                            | Suite (every run), except the two cross-transaction concurrency tests (see below)                                     | ✅ For tests and development |
| `drizzleAdapter` + PostgreSQL              | Manual probe only, 0.1.4: `drizzle-orm` 0.45, Better Auth 1.7.28, `transaction: true`. Not in CI                      | 🧪 Probed, not supported yet |
| `prismaAdapter` + PostgreSQL               | Manual probe only, 0.1.4: Prisma 7.10.1 with `@prisma/adapter-pg`, Better Auth 1.7.28, `transaction: true`. Not in CI | 🧪 Probed, not supported yet |
| Drizzle / Prisma on MySQL, SQLite, MongoDB | None                                                                                                                  | ❓ Untested                  |
| Cloudflare D1 (any adapter)                | None                                                                                                                  | ❓ Untested                  |

**The 0.1.4 probe** (Drizzle and Prisma on PostgreSQL) created the tables with
Better Auth's migrations, generated the ORM schema from them (Drizzle:
the adapter's schema generator with `camelCase: true`; Prisma: `prisma db
pull`), and checked through `auth.api`, with the `companies` module and
webhooks enabled:

1. a create sets `version` to 0;
2. a write that lands between a `beforeUpdate` hook and its write wins, and
   the hooked write fails with `409 RECORD_CONFLICT` and writes nothing;
3. five concurrent unhooked updates of one contact all succeed and leave
   `version` 5;
4. a contact created with `linkedUserId` has its held outbox events released
   after the post-commit check, so the next dispatcher run delivers
   `contact.created` and `contact.linked`;
5. `crmPruneWebhookEvents({ olderThanSeconds: 0 })` deletes the delivered
   rows and ends with `hasMore: false, cursor: null`.

All checks passed on both. That is evidence that the conditional `update`
semantics the CRM relies on hold there, not a substitute for the suite.

**What the code relies on** (read from the 1.7.28 adapter sources):

- Drizzle and Prisma run `adapter.transaction` in a database transaction only
  with `transaction: true` (default `false`). The default `"transactional"`
  outbox refuses to start without it.
- Drizzle's `update` uses `UPDATE … RETURNING` on PostgreSQL and SQLite, so
  a conditional update that matched nothing returns no row. On MySQL it
  re-selects the row with the written values substituted into the `where`.
  The CRM checks the row it gets back by its version and scalar values in
  every case, as for Kysely on MySQL, but Drizzle on MySQL is untested.
- Prisma's `update` with an `id` condition runs one `update` with the extra
  conditions and maps "not found" (`P2025`) to no row. Without an `id` it
  reads the first match and updates it by id, conditionally.

**Missing before Drizzle or Prisma can be listed as supported:** a CI job per
ORM and database that generates the ORM schema for the CRM tables and runs
the suite. The test helpers create every instance through Better Auth's
`getTestInstance` (Kysely or MongoDB), so this needs an instance factory per
ORM and schema generation as part of the job, plus `drizzle-orm` or
`prisma`/`@prisma/client` as dev dependencies.

**Cloudflare D1** has no interactive transactions, so it runs with
`webhooks.outbox: "best-effort"` and without the guarantees of
[Transactions](#transactions). Expected, but untested:

- A hooked write's version check is one conditional `UPDATE` and stays
  atomic.
- Unhooked concurrent writes to one record all succeed, last write wins,
  and each moves the version past what a guarded writer saw before it (see
  ADR 0037 › 3). This is tested on every adapter by running the writes on
  the adapter itself, as Better Auth does without transactions
  (`tests/integration/version-counter.test.ts`).
- The P-15 undo and the outbox events of a write are separate statements.

Testing D1 needs a Workers runtime (`wrangler` / Miniflare) in CI.

**Memory adapter concurrency.** Better Auth ≥ 1.7's memory adapter runs each
transaction on a snapshot and merges it back at commit, last writer wins. A
conditional write cannot see a concurrent transaction's uncommitted write,
so concurrent writes of one record in separate transactions can both pass
their version check. The two tests that need this to fail are skipped on
the memory adapter (`tests/integration/version-counter.test.ts`). It is not
a production adapter.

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
Workaround: `npx auth@<your better-auth version> generate` and run the `CREATE TABLE`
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
  one scope (unique index).
- **Compare-and-set.** Better Auth 1.7.28's MySQL adapter returns `null` when a
  conditional `update` matched nothing. It reads the matched-row count, which
  depends on `mysql2`'s default `FOUND_ROWS` connection flag; do not remove
  that flag. The CRM's content check
  (`src/core/compare-and-set.ts`) is not needed there.
  The deterministic race tests (deal stages, lifecycles, task status) pass.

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
  first write. Better Auth's adapter creates the schema's compound indexes (also
  unique ones) on first use of a model. From Better Auth 1.7.21 on it also
  creates single-field indexes at startup, among them the unique index on a
  webhook event's `eventId`; on 1.7.16 to 1.7.20 these are missing. Event ids are
  random, and the CRM does not rely on that index. On Better Auth ≥ 1.7 the CRM's compound unique indexes are therefore
  enforced on MongoDB too: tag slugs, tag assignments, deal ↔ contact links,
  attribute keys.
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

**Not verified:** MongoDB versions other than 7,
sharded clusters, and the adapter without `client` (no transactions).

## Running the matrix

```sh
pnpm test:compat                          # 1.7.16, latest, beta
scripts/compat.sh 1.7.20 1.8.0-beta.12    # any versions or dist-tags
```

CI (`.github/workflows/ci.yml`, job `better-auth-compat`) runs the same
matrix on every PR and weekly. The `beta` entry is `continue-on-error`. A
beta regression is reported, but it does not block merges. Fix it before the
next stable 1.8 release is admitted.

## Beta policy

1. The beta floor in the peer range is the oldest beta we admit. A newer beta
   that passes the matrix does not raise it; raise it only when an older one no
   longer works.
2. When a new beta breaks the suite, decide whether it is a regression in
   Better Auth (report it upstream) or an intentional change (adapt, keeping
   1.7 green).
3. When 1.8.0 is released: run the matrix and widen the range to `<1.9.0`.
