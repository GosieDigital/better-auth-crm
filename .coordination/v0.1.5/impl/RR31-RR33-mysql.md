# RR-31 and RR-33 / BL-16: MySQL upgrade path and scope ids (analysis)

Mission 002 closure, Workstreams C and D. Author: DX. **Analysis only**: no
change to `src/`, `tests/`, the migrations or the shipped config. The probes
were temporary test files copied into throw-away source trees and removed
after each run; none is committed. The evidence below is their output
(`rr31-rr33/`). Every SQL statement in this file was run as written, unless
it is marked as a proposal.

Each section separates **verified** facts (a command that was run, or a
file:line reference) from **assessment** (inference, not run).

## 0. Setup (verified)

| Item              | Value                                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MySQL             | 8.4.13 (`crm-mysql` container). Server defaults: `utf8mb4_0900_ai_ci`; `sql_mode` = `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION`                     |
| PostgreSQL        | 16 (local cluster)                                                                                                                                                                                                              |
| SQLite            | `node:sqlite`                                                                                                                                                                                                                   |
| CRM trees         | `git archive v0.1.4` (2533f41) and `git archive 5411da6` (current v0.1.5 head). Both `package.json` files still say `0.1.4`, so the logs label runs by tree (`v014-…` / `v015-…`).                                              |
| Better Auth       | 1.6.0, 1.6.35, 1.7.0, 1.7.30. Each tree has `better-auth` and `@better-auth/*` pinned to one version (`pnpm install`). The version is read from the installed `package.json` and printed in every log header.                   |
| Migration call    | `getMigrations({ database, plugins: [crm(all modules + webhooks)] })`, then `compileMigrations()` (plan) and `runMigrations()` (run). The CLI's `migrate` / `generate` use the same function (assessment: the CLI was not run). |
| Database per path | A new database per path (MySQL / PostgreSQL) or a new file (SQLite). The steps of a path run in order on the same database.                                                                                                     |
| Reading the logs  | `plan: 1 statements` followed by a lone `;` is an **empty** plan (the probe splits the compiled SQL on `;`).                                                                                                                    |

---

## Part C: RR-31, MySQL databases first migrated with Better Auth 1.6

### C1. Reproduction (verified)

**Main path** (`rr31-rr33/migrate-mysql-m-main.txt`):

| Step | Tree / Better Auth                  | Result                                                                                                                                                                                                                                                                                                                |
| ---- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | v0.1.4 + 1.6.0 on an empty database | plan 79 statements, run ok                                                                                                                                                                                                                                                                                            |
| 2    | v0.1.5 + 1.6.0                      | plan empty, run ok. 0.1.5 adds nothing on 1.6: table-level indexes are ignored there                                                                                                                                                                                                                                  |
| 3    | v0.1.5 + 1.7.0                      | **error while planning**: `Cannot create database index "account_issuer_accountId_uidx" on existing table "account" because its columns can exceed MySQL's 3072-byte index-key limit. …`                                                                                                                              |
| 4    | v0.1.5 + 1.7.30                     | **error while planning**: `Cannot create database index "crmOutbox_status_availableAt_idx" on existing table "crmOutbox" because its columns can exceed MySQL's 3072-byte index-key limit. Bound the indexed string columns to the generated schema lengths, resolve oversized values, then run the migration again.` |

Both errors are thrown by `compileMigrations()` before any statement runs.
The DDL after steps 3 and 4 is identical to the DDL after step 2
(`cmp` of the DDL dumps), so **a failing step changes nothing**.

**Variants:**

| Path                                                                                  | Result                                                                                                              | Evidence                                                       |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Start at 1.6.35 instead of 1.6.0 (v0.1.4 + 1.6.35 → v0.1.5 + 1.6.35 → 1.7.0 → 1.7.30) | same as the main path: 1.7.0 stops at `account_issuer_accountId_uidx`, 1.7.30 at `crmOutbox_status_availableAt_idx` | `migrate-mysql-m-start1635.txt`                                |
| v0.1.4 + 1.6.0 → **v0.1.4** + 1.7.0 → **v0.1.4** + 1.7.30 (no 0.1.5 at all)           | the same two errors                                                                                                 | `migrate-mysql-m-v014-to-17.txt`                               |
| Better Auth only, no CRM plugin (1.6.0 → 1.7.0 → 1.7.30)                              | 1.7.0 stops at `account_issuer_accountId_uidx`. **1.7.30 runs** (no `account` index any more)                       | `migrate-mysql-m-baonly.txt`                                   |
| Fresh database, v0.1.5 + 1.7.0, and v0.1.5 + 1.7.30                                   | run ok (110 / 109 statements)                                                                                       | `migrate-mysql-m-fresh170.txt`, `migrate-mysql-m-fresh17.txt`  |
| PostgreSQL 16: the main path, and 1.6.0 → 1.7.30 directly                             | every step runs. The final plan is empty                                                                            | `migrate-postgres-p-main.txt`, `migrate-postgres-p-direct.txt` |
| SQLite: the main path, and 1.6.0 → 1.7.30 directly                                    | every step runs. The final plan is empty                                                                            | `migrate-sqlite-s-main.txt`, `migrate-sqlite-s-direct.txt`     |

### C2. Cause, affected versions, and v0.1.4 vs v0.1.5 (verified)

- Better Auth 1.6.x creates every string field that has no column-level
  index, unique or reference as `text` on MySQL. It ignores table-level
  `indexes` entirely, so it never creates the compound indexes.
- Better Auth 1.7.x creates the indexes it is missing on an existing table.
  Before doing so it reads the byte bound of each indexed column from the
  live schema. A `text` column has no bound, so the check fails.
  `better-auth/dist/db/get-migration.mjs:295-299` (1.7.30) holds the check.
  The column lengths 1.7 would generate are in
  `@better-auth/core/src/db/database-index.ts:202-241` (1.7.30):
  - byte budget 3072, 4 bytes per character;
  - **191 characters by default** for any string column in a table-level
    index on MySQL;
  - no per-field override.
- The CRM's blocking columns are **exactly three**: `crmOutbox.status`,
  `crmWebhookDelivery.status` and `crmWebhookDelivery.eventId`, all `text`
  on a 1.6 database. Bisection: after the `ALTER`s in C4, step by step
  (`migrate-mysql-w1.txt`), the errors named
  `crmOutbox_status_availableAt_idx`, then
  `crmWebhookDelivery_status_nextAttemptAt_idx`, then
  `crmWebhookDelivery_webhookId_eventId_uidx`, then nothing (plan of 30
  statements).
- The 15 other indexed CRM string columns are `varchar(255)` on a 1.6
  database (1.7.30 would create `varchar(191)`). The check accepts them, so
  they do not block.
- **Not a 0.1.5 regression.** `[status, availableAt]` and
  `[status, updatedAt]` are declared on `crmOutbox` since v0.1.4
  (`src/modules/webhooks/schema.ts:60` at tag v0.1.4). 0.1.5 adds only
  `[scopeId, createdAt]`, whose columns are both bounded on a 1.6
  database.
- **Better Auth 1.7.0 additionally** stops on its own `account` table
  (`accountId` is `text` on 1.6), whether or not the CRM is installed.
  1.7.30 no longer plans that index. Which 1.7.x release dropped it was not
  bisected.

**Affected:**

- MySQL databases whose CRM tables were created by any Better Auth 1.6.x
  migration (1.6.0 and 1.6.35 tested), with webhooks enabled.
- Upgrading to any Better Auth 1.7.x (1.7.0 and 1.7.30 tested), with CRM
  v0.1.4 or v0.1.5.
- Without webhooks, the three columns do not exist. Assessment: the
  migration then passes for the CRM on 1.7.30. Not run without webhooks.

**Not affected:** PostgreSQL and SQLite (verified); fresh MySQL databases
created by 1.7 (verified).

**MongoDB is not relevant.** It has no SQL migration and no column types.
The CRM lets the adapter create indexes at start-up
(`docs/guides/upgrading.md` § "Better Auth 1.7 on MongoDB"), and MongoDB
has no index-key byte limit of this kind (its 1024-byte key limit was
removed in 4.2). Assessment: not run for this workstream.

### C3. How an operator notices (verified / assessment)

- **Verified:** `migrate` or `generate` fails at once with the error above,
  and nothing is applied.
- **Assessment:** the application itself keeps running on 1.7, because no
  start-up check fails. What is missing:
  - the compound indexes that 1.6 never created. On busy tables, dispatch,
    pruning, erasure and export are slower;
  - the database-level unique indexes. The CRM enforces those rules in
    code too.
- **Assessment:** a deployment that runs `migrate` in CI or before start
  stops there. One that runs migrations by hand may not notice.

### C4. Verified workaround (MySQL, BA 1.6 → 1.7)

Run on a copy of the database after step 2 of the main path, then on a
database with seeded rows (`migrate-mysql-m-wa.txt`). Use your own table and
column names if you renamed them through Better Auth's schema options.

**Step 1: pre-checks.** Every row returned is a problem to resolve before
continuing.

```sql
-- Values that would not fit varchar(191) (each count must be 0).
SELECT 'crmOutbox.status' AS col, COUNT(*) AS over_191 FROM crmOutbox WHERE CHAR_LENGTH(status) > 191
UNION ALL SELECT 'crmWebhookDelivery.status', COUNT(*) FROM crmWebhookDelivery WHERE CHAR_LENGTH(status) > 191
UNION ALL SELECT 'crmWebhookDelivery.eventId', COUNT(*) FROM crmWebhookDelivery WHERE CHAR_LENGTH(eventId) > 191;
-- Duplicates that the unique indexes Better Auth 1.7 adds would reject (must return no rows).
SELECT 'crmTag(scopeId,slug)' AS idx, scopeId AS k1, slug AS k2, COUNT(*) n FROM crmTag GROUP BY scopeId, slug HAVING n > 1
UNION ALL SELECT 'crmDealContact(dealId,contactId)', dealId, contactId, COUNT(*) n FROM crmDealContact GROUP BY dealId, contactId HAVING n > 1
UNION ALL SELECT 'crmContactTag(contactId,tagId)', contactId, tagId, COUNT(*) n FROM crmContactTag GROUP BY contactId, tagId HAVING n > 1
UNION ALL SELECT 'crmCompanyTag(companyId,tagId)', companyId, tagId, COUNT(*) n FROM crmCompanyTag GROUP BY companyId, tagId HAVING n > 1
UNION ALL SELECT 'crmDealTag(dealId,tagId)', dealId, tagId, COUNT(*) n FROM crmDealTag GROUP BY dealId, tagId HAVING n > 1
UNION ALL SELECT 'crmActivityRecordTag(activityId,tagId)', activityId, tagId, COUNT(*) n FROM crmActivityRecordTag GROUP BY activityId, tagId HAVING n > 1
UNION ALL SELECT 'crmAttributeDefinition(scopeId,entityType,key)', scopeId, CONCAT(entityType,'/',`key`), COUNT(*) n FROM crmAttributeDefinition GROUP BY scopeId, entityType, `key` HAVING n > 1
UNION ALL SELECT 'crmWebhookDelivery(webhookId,eventId)', webhookId, eventId, COUNT(*) n FROM crmWebhookDelivery GROUP BY webhookId, eventId HAVING n > 1;
```

The second query covers only the tables that exist when every module is
enabled. Drop the lines for disabled modules.

**Step 2: bound the three columns.**

```sql
ALTER TABLE `crmOutbox` MODIFY `status` varchar(191) NOT NULL;
ALTER TABLE `crmWebhookDelivery` MODIFY `status` varchar(191) NOT NULL, MODIFY `eventId` varchar(191) NOT NULL;
```

**Step 3: `npx @better-auth/cli migrate`** (or `generate`, then apply the
SQL). On the seeded database it planned 30 statements and ran. A second
plan was empty.

What was verified (transcript of a full run on seeded rows:
`rr31-rr33/workaround-mysql-console.txt`):

| Check                                                                                                        | Result                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pre-checks on seeded problem rows (one 200-character `status`, one duplicate tag)                            | both are reported (`over_191` = 1; `crmTag(scopeId,slug) s1 vip 2`). After they were removed: 0 / 0 / 0, no duplicates                                                                                                                                   |
| Row content of `crmOutbox` and `crmWebhookDelivery` (`md5` of `id\|status\|eventId`)                         | identical before and after the `ALTER`s                                                                                                                                                                                                                  |
| Row counts after the 1.7.30 migration                                                                        | unchanged                                                                                                                                                                                                                                                |
| Better Auth 1.7.30 after the workaround                                                                      | plan of 30 statements, run ok; the next plan is empty                                                                                                                                                                                                    |
| Better Auth 1.7.0 after the workaround **plus** `ALTER TABLE account MODIFY accountId varchar(191) NOT NULL` | run ok (32 statements, including `alter table account add column issuer varchar(191) not null` and its unique index). Then 1.7.30 plans nothing more (`migrate-mysql-w3.txt`)                                                                            |
| **Rollback to Better Auth 1.6** after the `ALTER`s, and after the 1.7 migration                              | 1.6 plans nothing in either state. Better Auth 1.6 accepts `varchar(191)` and the new indexes                                                                                                                                                            |
| Oversized value, strict mode (the 8.4 default)                                                               | the `ALTER` fails with `ERROR 1406 (22001): Data too long for column 'status'`. The column stays `text` and the value is intact                                                                                                                          |
| Oversized value, `sql_mode=''`                                                                               | the `ALTER` **truncates** the value to 191 characters (warning 1265; `workaround-mysql-nonstrict.txt`). That is data loss, which is why the pre-check is required                                                                                        |
| Duplicate `(scopeId, slug)` in `crmTag`                                                                      | the migration fails at `crmTag_scopeId_slug_uidx` **after** 14 earlier statements were applied. MySQL commits each DDL statement on its own                                                                                                              |
| Re-run after removing the duplicate                                                                          | plans only the 16 remaining statements, runs, and the next plan is empty. The migration resumes                                                                                                                                                          |
| The same duplicate on **PostgreSQL** with 1.7.30                                                             | also fails part-way (`could not create unique index "crmTag_scopeId_slug_uidx"`), with 14 indexes already created. Better Auth does not wrap `runMigrations` in a transaction. **The duplicate pre-check applies to every SQL database**, not only MySQL |

**Limitations** (assessment unless noted):

- Library-written values are short by construction:
  - `eventId` is `evt_` plus 32 hex characters, 36 in all
    (`src/core/events.ts:281`).
  - `status` holds short enum values (`src/modules/webhooks/dispatcher.ts`).

  The pre-check exists for hand-written rows.
- The `ALTER`s rewrite both tables, with a table copy for a type change.
  They take a metadata lock for their duration. On a large outbox, run them
  in a maintenance window, or after pruning
  (`crmPruneWebhookEvents`). Duration was not measured.
- The 15 `varchar(255)` columns stay at 255 on an upgraded database, while
  a fresh 1.7 database has 191 (table in D2). This is harmless for the
  migration (verified: it plans nothing for them), but scope id lengths then
  behave differently on fresh and upgraded databases (Part D).
- The runtime behaviour after the `ALTER` (CRM writes and reads on
  `varchar(191)` instead of `text`) was not exercised against the upgraded
  database. Assessment: it is the same column type the fresh-1.7 CI suite
  runs on.

### C5. `docs/guides/upgrading.md` § "MySQL databases first migrated with Better Auth 1.6": assessment

Accurate today:

- the error text;
- "already happens with 0.1.4";
- "the migration then applies nothing";
- the hand-created 0.1.5 index fits (`scopeId` is `varchar(255)`).

Gaps:

1. The section does not say **which** columns to bound. "No workaround
   for the older indexes has been tested" is now outdated: one is verified
   (C4).
2. It does not mention the duplicate pre-check. Without it a migration can
   stop part-way, on PostgreSQL and SQLite too, because 1.6 never created
   the unique indexes (C4). This belongs in the general 1.7 section.
3. "Better Auth 1.6 creates some string columns of the outbox as `text`
   (for example `status`)" understates it. The blocking columns are in
   `crmOutbox` **and** `crmWebhookDelivery`.
4. It does not say that **Better Auth 1.7.0 itself** stops first on
   `account`, independent of the CRM.

**Proposed replacement** (not applied: docs are frozen for this task):

> ### MySQL databases first migrated with Better Auth 1.6
>
> Better Auth 1.6 creates three indexed outbox columns as `text`:
> `crmOutbox.status`, `crmWebhookDelivery.status` and
> `crmWebhookDelivery.eventId`. It never creates the compound indexes of the
> CRM schema. Better Auth 1.7 creates the missing indexes, and refuses to
> index a `text` column. On such a database, `migrate` (or `generate`) fails
> while it plans, and applies nothing:
>
> ```
> Cannot create database index "crmOutbox_status_availableAt_idx" on existing table "crmOutbox" because its columns can exceed MySQL's 3072-byte index-key limit. Bound the indexed string columns to the generated schema lengths, resolve oversized values, then run the migration again.
> ```
>
> This happens with 0.1.4 as well. It is not caused by 0.1.5 and only
> affects databases with webhooks enabled. Better Auth 1.7.0 stops even
> earlier, on its own `account` table (`account_issuer_accountId_uidx`);
> later 1.7 releases do not (1.7.30 verified). Upgrade to the latest 1.7
> release rather than 1.7.0.
>
> To upgrade:
>
> 1. Back up the database.
> 2. Check that no value is longer than 191 characters (each count must be
>    0):
>
>    ```sql
>    SELECT COUNT(*) FROM crmOutbox WHERE CHAR_LENGTH(status) > 191;
>    SELECT COUNT(*) FROM crmWebhookDelivery WHERE CHAR_LENGTH(status) > 191 OR CHAR_LENGTH(eventId) > 191;
>    ```
>
>    Values written by the CRM are far shorter. With MySQL's strict mode
>    (the default) the next step refuses an oversized value. Without strict
>    mode it would cut the value off silently.
> 3. Bound the three columns:
>
>    ```sql
>    ALTER TABLE `crmOutbox` MODIFY `status` varchar(191) NOT NULL;
>    ALTER TABLE `crmWebhookDelivery` MODIFY `status` varchar(191) NOT NULL, MODIFY `eventId` varchar(191) NOT NULL;
>    ```
>
>    Both statements rewrite their table. On a large outbox, prune first
>    ([webhooks guide](webhooks.md)) or run them in a maintenance window.
> 4. Check for duplicates (next section), then run the migration. It
>    creates every index 1.6 never created, the new 0.1.5 index included.
>    A second run plans nothing.
>
> Verified on MySQL 8.4 from Better Auth 1.6.0 and 1.6.35 to 1.7.30, with
> 0.1.4 and 0.1.5. Better Auth 1.6 still runs on the altered columns:
> rolling back to 1.6 needs no undo, and its migration plans nothing.

**Proposed addition** to § "Better Auth 1.7 on PostgreSQL, MySQL and SQLite"
(not applied):

> **Database first migrated with Better Auth 1.6.** Better Auth 1.6 never
> created the CRM's unique indexes, so the uniqueness rules were enforced
> only by the CRM. Before migrating to 1.7, check that no duplicates exist
> (the query must return no rows; drop the lines of modules you have not
> enabled): _(the duplicate query from RR31-RR33-mysql.md §C4)_.
> If a unique index fails, the migration stops part-way and keeps what it
> has already created (PostgreSQL and MySQL verified). Remove the
> duplicates and run it again: it continues with the remaining statements.

### C6. Risk to existing installs, and a recommendation

- **Who is affected (verified scope):** MySQL, CRM tables first created
  under Better Auth 1.6, webhooks enabled, upgrading to Better Auth 1.7.
  The CRM peer range `>=1.6.0 <1.8.0` allows exactly this upgrade.
- **Severity (assessment):** low for data, medium for operations:
  - the failure is atomic and loud;
  - the workaround is three `ALTER`s that lose no data under strict mode;
  - the real data-loss risk is in non-strict mode (truncation) and in
    duplicate rows that stop the migration part-way. Both are covered by
    the pre-checks.
- **Docs are enough for v0.1.5.** The behaviour is unchanged since 0.1.4,
  0.1.5 does not make it worse, and a code change cannot alter what Better
  Auth's migration planner does with existing columns.
- **Optional v0.1.6 item:** add a `docs/` SQL snippet file with the
  pre-check and `ALTER`s, plus a CI job that runs the C1 path (1.6.0 → 1.7
  latest on MySQL with the workaround) so that the documented steps stay
  verified. Do **not** add start-up DDL to the library: altering columns
  belongs to the operator.

---

## Part D: RR-33 / BL-16, scope id length and comparison on MySQL

### D1. Validation limits per entry path (verified)

| Entry path                                                                | Check                                                                                                                                                                            | Result when invalid      |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Session endpoints: `scope.resolve(...)`                                   | `isValidScopeId`: `src/core/access.ts:131`                                                                                                                                       | `403 SCOPE_NOT_RESOLVED` |
| Trusted (server-only) endpoints: explicit `scopeId` input                 | `isValidScopeId`: `src/core/access.ts:157-161`                                                                                                                                   | `400 INVALID_SCOPE`      |
| Request bodies with `scopeId` (contacts erase / export, activities track) | `idSchema` = `z.string().min(1).max(255)`: `src/validation/primitives.ts:12`, used at `src/modules/contacts/validation.ts:93,105` and `src/modules/activities/validation.ts:201` | `400` validation error   |
| Webhook maintenance inputs (`scopeId`)                                    | `src/modules/webhooks/validation.ts:97,115,122`                                                                                                                                  | `400` validation error   |
| `crmOrganizationScope`                                                    | Better Auth organization id → `isValidScopeId`                                                                                                                                   | as for the resolver      |

`isValidScopeId` (`src/core/scope.ts:149-154`) means a string with
`1 ≤ .length ≤ 255`. `.length` counts UTF-16 units, so the limit in code
points is at most 255. **There is no restriction on the character set**:
case, accents, spaces and any Unicode are accepted.

### D2. Column definitions of `scopeId` (verified from the migrate DDL)

MySQL (`rr31-rr33/mysql-scopeId-ddl-matrix.txt`):

| Table                                                                                               | 1.6 fresh (0.1.4 / 0.1.5) | 1.7.30 fresh, 0.1.4 | 1.7.30 fresh, 0.1.5 (1.7.0 identical) | 1.6 → 1.7.30 upgraded |
| --------------------------------------------------------------------------------------------------- | ------------------------- | ------------------- | ------------------------------------- | --------------------- |
| crmContact, crmCompany, crmTag, crmSegment, crmAttributeDefinition                                  | varchar(255)              | **varchar(191)**    | **varchar(191)**                      | varchar(255)          |
| crmOutbox                                                                                           | varchar(255)              | varchar(255)        | **varchar(191)**                      | varchar(255)          |
| crmActivity, crmActivityRecord, crmAttributeValue, crmDeal, crmNote, crmWebhook, crmWebhookDelivery | varchar(255)              | varchar(255)        | varchar(255)                          | varchar(255)          |

- Every `scopeId` column uses the table's collation, which is the database
  default (`utf8mb4_0900_ai_ci` on a default MySQL 8.x server).
- PostgreSQL 16 and SQLite: `text` in all 13 tables.
- MongoDB: no column type, so no length limit.
- Where 191 comes from: `getDatabaseIndexStringLength`
  (`@better-auth/core/src/db/database-index.ts:224-226`, 1.7.30) gives
  every string column of a table-level index 191 characters on MySQL. The
  CRM cannot choose the length: Better Auth has no field attribute for it.

### D3. Reproduction through the public API (verified)

The probe resolves the scope from a test-controlled value, through
`scope.resolve` and `crmCreateContact`, `crmListContacts`, `crmGetContact`,
`crmUpdateContact` and `crmCreateTag`. Fresh databases come from Better
Auth's test helper with 1.7.30 and v0.1.5.

**(a) Length, MySQL strict mode** (`api-mysql-0900_ai_ci-strict.txt`):

- 191 characters: ok.
- 192 and 255 characters: `Data too long for column 'scopeId' at row 1`
  on `crmContact` create.
- Two 200-character ids sharing a 191-character prefix: both creates fail.
  Lists in both scopes and in the prefix scope return 0 items.
- **No truncation, no mix-up.** Assessment: the failure surfaces as a 500
  with the MySQL message, not as a 4xx. The HTTP body was not checked.

**(b) Length, MySQL with `sql_mode=''`** (`api-mysql-0900_ai_ci-nonstrict.txt`):

- 192 and 255 characters: create **succeeds**. The stored `scopeId` is cut
  to 191 characters.
- Scope A (200 characters) creates a contact, then lists: **0 items**. The
  creating tenant cannot see its own data.
- Scope B (a different 200 characters, same 191-character prefix): the
  same.
- The scope whose id **is** the 191-character prefix lists **both** A's and
  B's contacts, and reads A's by id. **This is a cross-scope disclosure.**
- Tag "Shared" in A, then in B: B fails with
  `Duplicate entry 'ppp…' for key 'crmTag.crmTag_scopeId_slug_uidx'`. That
  is cross-scope interference, and the MySQL error text contains the scope
  id prefix.
- Precondition: the server or session runs without `STRICT_TRANS_TABLES`
  or `STRICT_ALL_TABLES`, **and** a scope id is longer than the column.

**(c) Collation, MySQL default `utf8mb4_0900_ai_ci`, strict**
(`api-mysql-0900_ai_ci-strict.txt`). This is independent of length:

| Action                                                                       | Result                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| contact created in `"Acme"`; `crmListContacts` in `"acme"`                   | **throws** `findCrmScopedPage: adapter returned a row outside the scope` (`src/core/access.ts:369`). The database returned Acme's row; the CRM's guard refused it. No data returned, but the request fails |
| `crmGetContact` / `crmUpdateContact` of Acme's contact in `"acme"`, `"CAFE"` | `404 CONTACT_NOT_FOUND`. The guard holds                                                                                                                                                                   |
| `"café"` vs `"cafe"`                                                         | same as case: accent-insensitive                                                                                                                                                                           |
| `"pad"` vs `"pad "`                                                          | distinct (`NO PAD` collation)                                                                                                                                                                              |
| tag "VIP" in `"Acme"`, then in `"acme"`                                      | **`409 DUPLICATE_TAG`**. One tenant's tags block another's, and the 409 tells it the name exists there                                                                                                     |

**(d) The scope purge guide on MySQL**
(`purge-guide-mysql.txt`). This is
`tests/integration/scope-purge-guide.test.ts`, unchanged except for:

- the second tenant is `"TENANT-A"` instead of `"tenant-b"`;
- the tag and attribute names are suffixed so that the two tenants can be
  populated.

The guide code of `docs/guides/scope-purge.md` is run as written.

- `purgeScope("tenant-a")` deleted **every row of `"TENANT-A"` in all 13
  scoped models**: the counts went from 2 / 34 / 33 / … to 0. The guide
  selects and deletes with `where scopeId = X` (guide lines 97, 116, 162),
  and nothing checks the returned rows.
- `scopeRows("tenant-a")`, the read "for returning them", also returned
  TENANT-A's contact.
- PostgreSQL 16 and SQLite: both tests pass (`purge-guide-postgres.txt`,
  `purge-guide-sqlite.txt`).

**(e) Mitigations tested:**

| Mitigation                                                                                                                                                      | Result                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database created with `utf8mb4_0900_bin` (server default switched for the run, then restored)                                                                   | purge guide: 4 / 4 pass. API: `"acme"` sees 0 of Acme's rows, tags no longer collide (`api-mysql-0900_bin-strict.txt`, `purge-guide-mysql-bin.txt`) |
| Existing upgraded database: each `scopeId` column altered to `utf8mb4_0900_bin`, keeping type and NULL-ness (13 statements generated from `information_schema`) | `WHERE scopeId='acme'` no longer matches `'Acme'` (1 → 0); Better Auth 1.7.30 and 1.6.0 plan nothing afterwards (`migrate-mysql-m-wa.txt`)          |

The statement generator that was run:

```sql
SELECT CONCAT('ALTER TABLE `', table_name, '` MODIFY `', column_name, '` ', column_type,
              ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin', IF(is_nullable = 'NO', ' NOT NULL', ' NULL'), ';')
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name LIKE 'crm%' AND column_name = 'scopeId'
ORDER BY table_name;
```

Making equality stricter cannot create duplicates, so these `ALTER`s cannot
fail on existing data. Their duration on large tables was not measured.

### D4. Who is exposed (assessment)

- **Collation, (c) and (d):** needs two scopes whose ids are equal under
  `utf8mb4_0900_ai_ci` (case, accents, and equivalences such as `ß` = `ss`).
  - Better Auth's default 32-character random ids, UUIDs, and
    `crmOrganizationScope` (organization ids) make an accidental collision
    negligible.
  - The real exposure is an application resolver that returns
    **human-chosen keys** (tenant slugs, domains, names).
  - The query behaviour exists since the CRM supports MySQL (0.1.0). What
    is new in 0.1.5 is the purge recipe, which turns a lookup that
    over-matches into **deleting another tenant's data**.
  - The library code paths that filter by `scopeId` without a row check are
    counts, `deleteMany` and `updateMany` (inventory below). The list paths
    are guarded.
- **Length, (a) and (b):** needs ids of 192–255 characters, which are rare
  for the same reason. Strict mode, the MySQL 8 default, turns it into
  failed writes. Only non-strict servers mix scopes. Fresh 1.7 databases
  (191 in 6 tables) and upgraded ones (255 everywhere) behave differently.

Library calls that filter by `scopeId` in the database **without** a JS
check of the rows. Their results on a case- or accent-insensitive collation
(assessment from the code; only tags and purge were run):

| Location                                                                       | Effect when two scopes are collation-equal                |
| ------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `src/modules/segments/service.ts:103` (`count`)                                | the per-scope segment limit counts both tenants           |
| `src/modules/webhooks/service.ts:158` (`count`)                                | the per-scope webhook limit counts both tenants           |
| `src/modules/custom-attributes/service.ts:136` (`count`)                       | as above, for attribute definitions                       |
| `src/modules/webhooks/maintenance.ts:252` (prune, `deleteMany` with `scopeId`) | pruning one scope also prunes the other's finished events |
| `src/modules/webhooks/maintenance.ts:401` (stats `count`)                      | the stats of one scope include the other's                |
| tag uniqueness (`src/modules/tags/service.ts:40,113,125,159,223`)              | `DUPLICATE_TAG` across tenants (verified)                 |

### D5. Options for the length limit

|                          | (i) Lower validation to 191                                                                                                                                                                                                                      | (ii) Widen the columns to 255                                                                                                                                                                                                                 | (iii) Hash or normalise the stored id                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Effect on MySQL          | consistent on fresh and upgraded databases. Over-long ids are refused up front with a 4xx, before any write                                                                                                                                      | consistent, if every database has 255                                                                                                                                                                                                         | fixed length (e.g. 64 hex characters of SHA-256). Also removes the case and accent problem                                      |
| Backward compatibility   | **breaks** ids of 192–255 characters that work today on PostgreSQL, SQLite, MongoDB and upgraded MySQL: their data becomes unreachable (403 / 400). Option (i-b): limit only on MySQL, which still breaks upgraded MySQL databases with such ids | no API change                                                                                                                                                                                                                                 | **breaking**: `scopeId` in API responses, events, webhook payloads and guides changes meaning. Every row needs a data migration |
| Existing data            | unchanged (but possibly unreachable, see above)                                                                                                                                                                                                  | fresh 1.7 databases need `ALTER … varchar(255)` on 6 columns. Better Auth does not alter column types, so this is manual (operator SQL)                                                                                                       | full rewrite of `scopeId` in 13 tables, plus every stored event payload                                                         |
| Migrations / Better Auth | none                                                                                                                                                                                                                                             | **not expressible in the schema**: 1.7 fixes 191 for indexed strings on MySQL (D2). Only manual DDL. Better Auth 1.7 accepts a 255-character column when it plans (verified: the upgraded database plans nothing). 1.6 is unaffected          | own migration tooling, outside Better Auth                                                                                      |
| Index size (utf8mb4)     | 191 × 4 = 764 bytes per column                                                                                                                                                                                                                   | 255 × 4 = 1020 bytes. The largest compound, `(scopeId, entityType, key)`, would be 1020 + 764 + 764 = 2548 < 3072 (DYNAMIC / COMPRESSED row format). **It exceeds 767 bytes on COMPACT / REDUNDANT tables**, so legacy row formats would fail | 64 × 4 = 256 bytes                                                                                                              |
| Fits                     | v0.1.6 (behaviour change, changelog)                                                                                                                                                                                                             | docs-only (operator `ALTER`) at any time                                                                                                                                                                                                      | not v0.1.x                                                                                                                      |

### D6. Recommendation

**For v0.1.5 (release-relevant; docs and guide code only, no `src/` change):**

1. **Make the scope purge guide collation-safe.** In `scopeIds` and
   `scopeRows`, keep only the rows whose `scopeId === scopeId` in
   JavaScript. Delete scoped models by `id` (`in` the filtered ids) instead
   of `deleteMany where scopeId = X`.
   - Negative test: the existing guide test with a second tenant that
     differs only in case. It fails on MySQL today (verified, D3(d)) and
     must pass after the change on every adapter.
   - Without this, the 0.1.5 guide can delete another tenant on a default
     MySQL server. I consider that **release-blocking for the guide**,
     because it is new in 0.1.5 and destructive. The decision is the
     Orchestrator's and Legal's.
2. **Document the MySQL prerequisites** (upgrading.md § MySQL,
   compatibility doc § MySQL, scope-purge guide):
   - scope ids that may differ only by case or accents need a binary
     collation on the `scopeId` columns: the generator from D3(e), or
     create the database with `utf8mb4_0900_bin`;
   - run with strict SQL mode;
   - keep scope ids to 191 characters or fewer on MySQL. That section
     already says so; add the reason (non-strict truncation mixes scopes).

**For v0.1.6 (code):**

3. **Collation-safe bulk operations in the library.** For
   `count` / `deleteMany` / `updateMany` filtered by `scopeId` (D4 table),
   select the ids, check `row.scopeId === access.scopeId`, then act by id.
   Or, for the counts, accept over-counting as limit-only behaviour and
   document it.
   - Tests: MySQL case-variant tenants for segment, webhook and attribute
     limits; prune; stats; tag uniqueness.
4. **Length:** option **(i-b)**. On MySQL adapters only, refuse scope ids
   longer than 191 characters in `isValidScopeId` (or at resolve time),
   with the existing 403 / 400 codes, and a changelog entry.
   - Rationale: on MySQL these ids never worked consistently (fresh
     databases fail, non-strict servers mix scopes); elsewhere they work
     and must not break.
   - Tests: 191 accepted / 192 refused on MySQL; 255 accepted on
     PostgreSQL, SQLite and MongoDB; no row written on refusal.
   - Option (ii) can be offered to operators as documented SQL.
   - Option (iii) is not recommended for 0.1.x.
5. **Optional start-up diagnostic** (v0.1.6): on MySQL, read the
   `scopeId` columns' collation and `@@sql_mode` once, and log a warning
   (no personal data) if the collation is not binary or strict mode is off.

No implementation was made in this analysis. All of the above are proposals.

**Status update (after D-158):** item 1 and the guide part of item 2 are
implemented by IMP-21 (docs and tests only, no `src/` change); see
`.coordination/v0.1.5/impl/IMP-21.md`. Items 3 to 5 remain proposals for
v0.1.6.

### D7. Inventory: where the plugin queries by `scopeId`, and whether JS re-checks it

Source: `grep -n scopeId src/` on the feature tip (96 hits), each classified by
reading the call site. "Re-checked" means the code compares
`row.scopeId === access.scopeId` (or an equivalent exact comparison) in
JavaScript before it returns, changes or acts on a row.

**Re-checked in JS (a case- or accent-variant row is dropped or refused):**

| Site                                     | Operation                   | Behaviour on a foreign row             |
| ---------------------------------------- | --------------------------- | -------------------------------------- |
| `access.ts:369` `findCrmScopedPage`      | all scoped list endpoints   | fails closed (error, nothing returned) |
| `access.ts:515` `loadAuthorized`         | get / update / delete by id | not found                              |
| `access.ts:596` `assertCrmRecordInScope` | linked-record checks        | refused                                |
| `access.ts:425` `loadTargets`            | bulk targets                | dropped                                |
| attribute definitions and values         | read, write                 | dropped / refused                      |
| export                                   | per-row                     | dropped                                |
| erasure scan                             | per-row                     | dropped                                |
| dispatcher `:201`, `:327`                | delivery load               | dropped                                |
| outbox `outbox.ts:101`                   | queue decision              | not queued                             |

Id-keyed writes (`update`, `delete` by `id`) always follow one of these loads,
so they act only on a row that passed the exact check.

**Not re-checked in JS (the database's collation decides):**

| Site                                                            | Operation                       | Effect with a case-/accent-variant scope on default MySQL                                                                       |
| --------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `tags/service.ts:122,154`                                       | slug uniqueness lookup          | 409 `CRM_TAG_SLUG_EXISTS` for a tag that exists only in the other scope (D3(b)); plus the unique index (D2)                     |
| `custom-attributes:126`                                         | duplicate-key lookup            | 409 for a key that exists only in the other scope; plus the unique index                                                        |
| `contacts/service.ts:176,202`                                   | linked-user uniqueness          | refusal when the user is linked in the other scope                                                                              |
| `segments:103`, `webhooks/service:158`, `custom-attributes:136` | `count` for limits              | over-counts; a limit may be reached early. Nothing is returned or changed                                                       |
| maintenance prune `:252`                                        | `deleteMany` by `scopeId` + age | can delete age-eligible rows of the variant scope (from reading the code; not reproduced)                                       |
| stats `:401`                                                    | `count`                         | over-counts; numbers only                                                                                                       |
| dispatcher dispatch `:168,467`                                  | query with `input.scopeId`      | each row is processed with its own stored `scopeId`, so no cross-scope delivery; may pick up the other scope's due rows earlier |
| relationships cascade `:146`                                    | id-keyed                        | not affected (ids, not scope ids)                                                                                               |

None of the not-re-checked sites returns another scope's row to a caller. The
consequences are: false 409s and refusals (availability, and a one-bit signal
that the slug, key or user exists in a variant scope), early limits, wrong
statistics, and the prune deleting age-eligible rows of the variant scope.

### D8. The tag 409 across case-variant scopes (Auditor D25)

- Reproduced in D3(b): tag "VIP" in scope `Acme`, then "VIP" in scope `acme` →
  `409 CRM_TAG_SLUG_EXISTS` on default MySQL; succeeds on PostgreSQL, SQLite,
  MongoDB and memory.
- Two layers cause it: the service lookup (`tags/service.ts:122`) and the
  unique index `crmTag_scopeId_slug_uidx` under `utf8mb4_0900_ai_ci`. A JS
  re-check in the service alone would not fix it: the insert then fails on the
  index (a 500 instead of a 409). Only a binary collation on `crmTag.scopeId`
  (or both columns) fixes both layers. The same holds for
  `crmAttributeDefinition_scopeId_entityType_key_uidx`.
- Auditor probes in `tests/audit/rr33-*.test.ts` pin this. The D25 purge pin
  on MySQL inverts after IMP-21 (reported in IMP-21.md for the Auditor).
- D26 (strict / non-strict length behaviour) is covered in C2/C4 and now in
  upgrading.md and the changeset (IMP-21).

### D9. Options and their migration needs

| Option                                                            | What it fixes                                               | Migration need                                                                                                                                                                                                               | Risk                                                                                                                                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| (a) Validate scope ids (e.g. `^[a-z0-9_-]{1,191}$`)               | new variant ids can no longer be created                    | none for new data; **existing** mixed-case or accented ids would start failing → breaking for deployers; needs a changelog entry and an opt-out                                                                              | high for 0.1.x; rejects ids that work today on PG/SQLite/Mongo                                                                                         |
| (b) Normalise scope ids (lower-case, NFC/NFKD) before use         | variants map to one scope                                   | **data migration** of every `scopeId` column; merges scopes that were distinct on PG/SQLite/Mongo → would itself mix tenants                                                                                                 | not acceptable: it creates the cross-scope access it tries to prevent                                                                                  |
| (c) Binary collation on `scopeId` columns (MySQL only)            | all layers: lookups, unique indexes, counts, prune, recipes | operator `ALTER ... MODIFY` per table (generator in the guide § 6); cannot fail on duplicates (binary is stricter than `ai_ci`); rebuilds the two unique indexes (verified, R45 below); BA 1.6 / 1.7 plan nothing afterwards | lock time on large tables; must be repeated for `scopeId` columns added by later versions (not verified whether a later migration keeps the collation) |
| (d) Strict filtering in recipes (JS `===` re-check, delete by id) | the recipes only (scope purge guide)                        | none                                                                                                                                                                                                                         | does not fix the library paths in D7                                                                                                                   |
| (e) Library-side re-check for counts / prune / uniqueness lookups | D7 "not re-checked" rows, except the unique index           | none                                                                                                                                                                                                                         | v0.1.6 code change; the index part still needs (c)                                                                                                     |

Recommendation (unchanged in substance): (d) now (done as IMP-21), (c)
documented now for MySQL deployers (done in the guide and upgrading.md),
(e) in v0.1.6, (a) only as an opt-in, (b) not at all.

### D10. Auditor R45: existing mixed data and the `ALTER`

1. **Before the `ALTER`:** run the check from the guide § 6 with an explicit
   `COLLATE utf8mb4_0900_ai_ci`, grouping `scopeId` values that compare equal
   but differ in bytes. Any group with more than one distinct value means
   variant scopes exist; each may already have been affected by the paths in
   D7 (prune, false 409s). The `ALTER` does not merge or split rows: every row
   keeps its stored `scopeId` byte for byte.
2. **The `ALTER` with case-variant data:** verified on a fresh BA 1.7.30
   database, MySQL 8.4.13, with `Tenant-A` and `tenant-á` rows, tags and
   attribute keys (`imp21/collation-alter-case-variant-data.txt`): all 13
   statements exit 0. The only unique indexes containing `scopeId` are
   `crmTag_scopeId_slug_uidx` and
   `crmAttributeDefinition_scopeId_entityType_key_uidx`; both rebuild. A binary
   collation is strictly finer than `ai_ci`, so data that satisfied the old
   unique index always satisfies the new one.
3. **After the `ALTER`:** the lookup for `tenant-a` drops from 3 rows to 1;
   slugs and keys refused before are accepted; BA 1.7.30 and 1.6.0 migration
   plans are empty (no change to type, NULL-ness or indexes is planned back).
4. **Statements:** one per table, keeping the column's current type and
   NULL-ness, generated from `information_schema.COLUMNS` (guide § 6; the
   generator prints `MODIFY scopeId <COLUMN_TYPE> CHARACTER SET utf8mb4 COLLATE
   utf8mb4_0900_bin <NULL | NOT NULL>`). Run it on a copy first.

---

## Evidence index (`.coordination/v0.1.5/impl/rr31-rr33/`)

| File                                                                                                       | Content                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate-mysql-m-main.txt`                                                                                 | C1 main path: plans and errors per step                                                                                                                                 |
| `migrate-mysql-m-start1635.txt`, `-m-v014-to-17.txt`, `-m-baonly.txt`, `-m-fresh17.txt`, `-m-fresh170.txt` | C1 variants                                                                                                                                                             |
| `migrate-mysql-w1.txt`                                                                                     | C2 bisection of the blocking columns, plan after the workaround                                                                                                         |
| `migrate-mysql-w2.txt`                                                                                     | C4 duplicate: part-way failure, then the resumed run                                                                                                                    |
| `migrate-mysql-w3.txt`                                                                                     | C4 Better Auth 1.7.0 workaround (`account.accountId`)                                                                                                                   |
| `workaround-mysql-console.txt`                                                                             | C4 full workaround on seeded rows: pre-checks catching both problems, the strict `ALTER` refusal, row hashes before and after, migrate, rollback plans with 1.6, counts |
| `workaround-mysql-nonstrict.txt`                                                                           | C4 truncation under `sql_mode=''`                                                                                                                                       |
| `migrate-mysql-m-wa.txt`                                                                                   | the first C4 run on seeded rows, and the D3(e) collation `ALTER` re-plan                                                                                                |
| `migrate-postgres-*.txt`, `migrate-sqlite-*.txt`                                                           | C1 on PostgreSQL / SQLite, C4 PostgreSQL duplicate (`p-dup`)                                                                                                            |
| `mysql-scopeId-ddl-matrix.txt`                                                                             | D2                                                                                                                                                                      |
| `api-*.txt`                                                                                                | D3 (a)–(c), (e) per adapter and mode                                                                                                                                    |
| `purge-guide-*.txt`                                                                                        | D3 (d), (e)                                                                                                                                                             |

The logs hold only synthetic data (`example.com` / `example.invalid`
addresses, test names). They contain no personal data.
