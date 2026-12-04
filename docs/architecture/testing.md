# Testing strategy

All tests run with **Vitest**. Type tests use Vitest's built-in
`expectTypeOf` typecheck mode.

| Layer                | Location                       | Scope                                                                                                        | Database                  |
| -------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------- |
| Unit                 | `tests/unit/*.test.ts`         | Pure functions: option resolution, module selection, schema building, validation, authorization, events      | none                      |
| Plugin / integration | `tests/integration/*.test.ts`  | Real `betterAuth()` instances: registration, init checks, migrations, adapter round-trips, endpoint behavior | memory, sqlite (+ matrix) |
| Type                 | `tests/type-tests/*.test-d.ts` | Inference, contract conformance, negative cases (`@ts-expect-error`)                                         | n/a                       |

## Coverage areas

| Area                  | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Schema compatibility  | `schema.test.ts` runs Better Auth's own migrations via `getTestInstance`, then round-trips rows, uniqueness and compound unique indexes through the adapter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅                                                        |
| Plugin registration   | `plugin.test.ts`: `hasPlugin`, `$ERROR_CODES` merge, companies without the organization plugin, user deletion on an adapter without FKs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅                                                        |
| Configuration         | `options.test.ts`, `compose.test.ts`, `lifecycle.test.ts` (normalization, validation, transitions), `deal-validation.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅                                                        |
| Authorization         | `permissions.test.ts`: deny by default, explicit allow. `access.test.ts`: policy context, trusted vs. session callers, missing session                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅                                                        |
| API foundation        | `listing.test.ts` (schema, keyset cursors, filters, ties returned in random order), `pagination.test.ts` (every list endpoint paged over tied sort values on each database and the memory adapter: each record once, filters, list constraints, rows created between pages), `access.test.ts` through a test-only probe plugin (`tests/helpers/access-probe.ts`), `foundation.test-d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅                                                        |
| Contacts API          | `contacts.test.ts` (contacts without users, identity linking, ownership, CRUD, authorization, cross-scope isolation, concealment, filters, pagination, lifecycle transitions, events, activities, dependent deletion, user deletion, HTTP), `contact-validation.test.ts`, `contacts.test-d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅                                                        |
| Companies API         | `companies.test.ts` (CRUD, validation, roles, ownership assignment, scope isolation with app-defined tenancy and single-tenant mode, contacts ↔ companies, deletion integrity), `company-validation.test.ts`, `companies.test-d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅                                                        |
| Relationships         | `relationships.test.ts` (integrity checks generated from the declared references on SQLite and the memory adapter, user deletion, concurrent deletion), `unit/relationships.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅                                                        |
| Deals API             | `deals.test.ts` (CRUD over `auth.api` and `auth.handler`, validation, roles, owner assignment, scope isolation, concealment, lifecycle transitions, company association, contact links, duplicates, deletion integrity, user deletion, concurrent deletion of referenced records, filters, pagination), `deal-validation.test.ts`, `deals.test-d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅                                                        |
| Activities API        | `activities.test.ts` on SQLite **and** the memory adapter (CRUD, task status and `completedAt`, validation, links and relinking, history kept when contacts/companies/deals/users are deleted, default-deny, roles, assignment, hidden records, cross-scope and IDOR probes, filters, sorting, pagination, deterministic interleavings for deleted references, cleared links, status conflicts and deleted activities), `activity-validation.test.ts`, `activities.test-d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅                                                        |
| Tags API              | `tags.test.ts` on SQLite **and** the memory adapter (CRUD, name normalization and case-insensitive uniqueness, validation, HTTP, assignments on all four record types, idempotency, both list directions, deletion of tags and records, missing/other-scope/unauthorized references, default-deny, roles, protected tags, scope isolation, deterministic interleavings for deleted tags and records, duplicate assignments and duplicate names), `unit/tags.test.ts` (slugs, schemas, unique-index violations resolved through a stub adapter), `tags.test-d.ts`, generic integrity checks in `relationships.test.ts`                                                                                                                                                                                                                                                                               | ✅                                                        |
| Events & webhooks     | `webhooks.test.ts` on every configured database and the memory adapter (CRUD, secret never returned, encryption at rest, URL/event validation, limits, rotation with dual signatures, test requests, default-deny, concealment, scope isolation, outbox written only for subscribed scopes, atomic rollback, verbatim payloads, signed envelope and headers, fan-out, backoff and dead letter, Retry-After, redirects, transport errors, disable/delete, concurrent dispatchers, lease expiry, delivery log paging, non-transactional adapters); `webhook-network.test.ts` (IP classification, URL rules, guarded DNS lookup), `webhook-signing.test.ts` (HMAC vectors against `node:crypto`, verification, encryption, retry delay, serialization, options), `webhook-transport.test.ts` (Node and fetch transports against a local server, DNS rebinding), `events.test.ts`, `webhooks.test-d.ts` | ✅                                                        |
| Scope isolation       | Operating models: `tenancy.test.ts` (single-tenant, custom multi-tenant without organizations, organization resolver). Foundation: `access.test.ts`, `scope.test.ts` (resolver denial, client-selected scope, organization scope, cross-scope lookups/lists/relations). Per endpoint: `contacts.test.ts`, `companies.test.ts`, `deals.test.ts`, `activities.test.ts`, `tags.test.ts`; required with each new endpoint ([multi-tenancy.md](multi-tenancy.md))                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅                                                        |
| Scope membership      | User references (owners, linked users) must belong to the scope: `scope-membership.test.ts` on SQLite and memory — every write path with the real organization plugin, custom scopes with/without `isUserInScope`, write-boundary re-check, identical errors, cleanup, attribution, single-tenant compatibility; `unit/scope-membership.test.ts`; `foundation.test-d.ts` ([ADR 0026](../adr/0026-scope-membership-of-user-references.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅                                                        |
| Adapter compatibility | `CRM_TEST_ADAPTERS` matrix; full suite on PostgreSQL 16, MySQL 8.4 and MongoDB 7 in CI; `database-portability.test.ts` (stored date range, collation-dependent tag identity, tag paging) on every database and the memory adapter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅ SQLite; PostgreSQL 16, MySQL 8.4 in CI; MongoDB opt-in |
| Type inference        | `plugin.test-d.ts`, `lifecycle.test-d.ts` (stage unions, config errors, transitions, events), `deals.test-d.ts` (`auth.api` and client inputs/results, no endpoint leakage)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅                                                        |
| Better Auth versions  | `scripts/compat.sh`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅ 1.6.0, 1.6.35, 1.7.0, 1.7.28, 1.8.0-beta.11            |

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
supports `sqlite | postgres | mysql | mongodb`. `CRM_TEST_ADAPTERS` (default
`sqlite`) selects the database adapters, so **the same test code runs on every
adapter**. CRM code stays free of database assumptions, and the test code
does too:

- `describe.each(getTestAdapters())` for suites that run on databases only;
- `describe.each(getTestKinds())` for suites that also run on the in-process
  memory adapter (no foreign keys, no transactions): the configured adapters
  plus `memory`;
- `getDefaultTestAdapter()` (the first configured adapter) for tests that need
  one database.

`tests/helpers/world.ts` builds the instance for such a kind:
`createCrmWorld(kind, plugin)` returns `auth`, `db`, `signUp(email)` and
`deleteUser(id)` on a database or on the memory adapter alike, and
`rejection(promise)` reduces an expected failure to `{ status, code }`.

No suite names a database directly, so `CRM_TEST_ADAPTERS=postgres` moves every
database-backed test to PostgreSQL. `tests/unit/adapter-selection.test.ts`
fails if an integration suite pins one (a literal adapter in
`createCrmTestInstance`, `describe.each` or `testWith`). Without the variable, runs are unchanged:
SQLite plus the memory adapter.

```sh
pnpm test                                    # sqlite + memory (default)
CRM_TEST_ADAPTERS=postgres pnpm test         # every database-backed suite on PostgreSQL
CRM_TEST_ADAPTERS=sqlite,postgres pnpm test  # both
```

### PostgreSQL

CI runs the full suite on **PostgreSQL 16** in a separate job, `PostgreSQL 16
(full test suite)` (`.github/workflows/ci.yml`). It uses the official
`postgres:16` image with `max_connections=300`, waits for a TCP health check,
and fails unless the database committed transactions during the run, so a
missing `CRM_TEST_ADAPTERS` cannot pass silently. The other CI jobs do not set
`CRM_TEST_ADAPTERS` and are unaffected.

To run it locally (the `pg` driver is a devDependency):

```sh
docker run --rm -d --name crm-postgres -p 5432:5432 \
  -e POSTGRES_USER=user -e POSTGRES_PASSWORD=password -e POSTGRES_DB=better_auth \
  postgres:16 -c max_connections=300
CRM_TEST_ADAPTERS=postgres pnpm test
```

- **Connection settings** are fixed by Better Auth's test utilities:
  `postgres://user:password@localhost:5432/better_auth`. These are test-only
  credentials, not secrets.
- **Isolation:** each test instance gets its own schema (`ba_test_<uuid>`),
  dropped when its file finishes. Better Auth 1.6.0's test utilities share the
  `public` schema instead, so the PostgreSQL job uses the pinned Better Auth
  devDependency, not the compatibility matrix.
- **Transactions:** `createCrmTestInstance` enables Better Auth's
  `transaction` option for Postgres and MySQL. Better Auth's test utilities
  pass a Kysely instance, and without the option its adapter runs
  `adapter.transaction()` without a database transaction. Applications that
  pass a `pg` Pool get real transactions, so the tests do too.
- **`max_connections`:** every instance opens its own connection pool, released
  when its file finishes. Parallel test files peak near PostgreSQL's default of
  100 connections, so the limit is raised.

### MySQL

CI runs the full suite on **MySQL 8.4** (LTS, official `mysql:8.4` image) in
the job `MySQL 8.4 (full test suite)`, mirroring the PostgreSQL job: pinned
Better Auth devDependency, `max_connections=300`, a TCP health check, the
server's default `utf8mb4_0900_ai_ci` collation and REPEATABLE READ
isolation. It fails unless the run created more than 100 databases and
committed more than 1000 transactions.

```sh
docker run --rm -d --name crm-mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=root_password mysql:8.4 --max-connections=300
CRM_TEST_ADAPTERS=mysql pnpm test
```

- **Driver:** `mysql2` is a devDependency, like `pg`.
- **Connection settings** are fixed by Better Auth's test utilities:
  `mysql://root:root_password@127.0.0.1:3306`. Test-only credentials.
- **Isolation:** each test instance creates its own database
  (`ba_test_<uuid>`), dropped when its file finishes. Better Auth 1.6's test
  utilities share one `better_auth` database (user `user`/`password`) and
  cannot isolate parallel files, so 1.6 + MySQL is not run (see
  [better-auth-compatibility.md](better-auth-compatibility.md#mysql)).
- **Transactions:** enabled as for PostgreSQL (`createCrmTestInstance`).
- **Runtime:** about 2.5 minutes locally, in a job that runs in parallel with
  the others.

What the MySQL run found, and the MySQL behavior the CRM depends on, is in
[better-auth-compatibility.md › MySQL](better-auth-compatibility.md#mysql).

### MongoDB

CI runs the full suite on **MongoDB 7** (official `mongo:7` image) in the job
`MongoDB 7 (full test suite)`, as a single-node replica set: the CRM's writes
use transactions, which a standalone `mongod` rejects. It fails unless the
run inserted more than 5,000 documents and committed more than 1,000
transactions (a full run: about 9,000 and 3,200).

```sh
docker run --rm -d --name crm-mongo -p 27017:27017 mongo:7 --replSet rs0 --bind_ip_all \
  --wiredTigerEngineConfigString "file_manager=(close_idle_time=15,close_scan_interval=5,close_handle_minimum=250)"
docker exec crm-mongo mongosh --quiet --eval \
  'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] })'
CRM_TEST_ADAPTERS=mongodb pnpm test
```

- **Driver:** `mongodb` is a devDependency, like `pg` and `mysql2`.
- **Own test instance** (`tests/helpers/mongodb-instance.ts`), not Better
  Auth's test utilities. Those share one database between the instances of a
  test file, so the second instance's seeded user already exists. They also
  pass no `client` to `mongodbAdapter`, so transactions would silently not
  run. Here every instance gets its own database, dropped when its test
  finishes, and the adapter gets the client.
- **Connection:** `CRM_TEST_MONGODB_URL`, default
  `mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true`.
- **File handles:** every test instance creates and drops a database. The
  WiredTiger setting closes the handles of dropped collections quickly.
  Without it, a server with a low open-files limit can abort ("Too many open
  files"); this was reproduced with a limit of 20,000.
- **Runtime:** about 2 minutes locally.

What the MongoDB run found, and how the CRM behaves on MongoDB, is in
[better-auth-compatibility.md › MongoDB](better-auth-compatibility.md#mongodb).

## Conventions

- One `describe` per behavior and one assertion focus per `it`.
- Integration tests create an isolated instance per test. Nothing is shared.
- Tests import from `src/` (not `dist/`). Packaging is verified separately by
  `check:package` (publint + are-the-types-wrong).
- No snapshot tests of whole schemas, because they break on every field
  addition. Assert the specific shape that matters.
- Every new public type gets a type test. Every new constraint gets a negative
  test.
