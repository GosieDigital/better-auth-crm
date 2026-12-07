# Upgrading

This guide lists what an upgrade needs beyond installing the new version.
The changelog lists every change.

## 0.1.4 → 0.1.5: one new outbox index

0.1.5 adds one index. It adds no table and no other index, and it alters no
existing column. On a **fresh** MySQL database, one column is created
shorter than with 0.1.4: see
[MySQL: `crmOutbox.scopeId` on fresh databases](#mysql-crmoutboxscopeid-on-fresh-databases).
The index exists only where webhooks are enabled, because only then does
the `crmOutbox` table exist.

| Index name                        | Table       | Columns                |
| --------------------------------- | ----------- | ---------------------- |
| `crmOutbox_scopeId_createdAt_idx` | `crmOutbox` | `scopeId`, `createdAt` |

The single-column index on `crmOutbox.scopeId` stays. On MySQL (InnoDB) a
secondary index also carries the primary key, so there the index holds
`scopeId`, `createdAt` and `id`. PostgreSQL, SQLite and MongoDB store only
the two declared columns.

**What it is for.** An erasure (`crmDeleteContact`, `crmEraseContact`) and
a data export (`crmExportContactData`) read the stored webhook events of the
contact's scope page by page, in `createdAt` order
([erasure guide §9](erasure.md#9-cost-and-scale)). Without the index the
database finds the scope's rows through the `scopeId` index and sorts them
again for every page. With it, each page is read in index order. The scan
still reads every stored event of the scope; the index does not change what
is read, only how each page is found.

An erasure also looks once for an earlier `contact.deleted` event of the
contact. That lookup filters on the event name, which neither index holds,
so it reads the scope's events once either way. MySQL, SQLite and MongoDB
answered it through the new index; PostgreSQL's planner chose the
single-column `scopeId` index and sorted the few matching rows, at the same
cost (1.6–2.1 ms for 10,000 events).

**Before the index exists**, erasure and export work and return the same
results, but they are not faster. Nothing else depends on the index.

How the index is created depends on your Better Auth version.

### Better Auth 1.7 on PostgreSQL, MySQL and SQLite

Run Better Auth's migration as usual:

```sh
npx @better-auth/cli migrate     # or: generate, then apply the SQL yourself
```

On a database that 0.1.4 created with Better Auth 1.7, it plans exactly one
statement (PostgreSQL and SQLite shown; MySQL quotes with backticks):

```sql
create index "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");
```

Verified with Better Auth 1.7.0 and 1.7.28 on databases filled by 0.1.4.
If your database was first migrated with Better Auth 1.6, the migration also
plans the indexes that 1.6 never created; see the
[MySQL note](#mysql-databases-first-migrated-with-better-auth-16) below.

Building the index reads the whole `crmOutbox` table. On PostgreSQL a plain
`CREATE INDEX` blocks writes to that table while it runs, which blocks
every CRM write that records a webhook event. On a large outbox you can create the
index yourself first, with the same name, and then run the migration, which
then plans nothing for it:

```sql
create index concurrently "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");
```

### Better Auth 1.7 on MongoDB

The index is created when the application starts: the CRM lets Better
Auth's adapter create the model indexes, this one included
([MongoDB](../architecture/better-auth-compatibility.md#mongodb)). If the
database user may not create indexes, the CRM logs a warning and starts
anyway; then create the index yourself, as in the
[1.6 section](#better-auth-16-create-the-index-by-hand).

### Better Auth 1.6: create the index by hand

Better Auth 1.6 ignores table-level indexes: neither its migration nor its
MongoDB adapter creates this index. **Installing 0.1.5 on Better Auth 1.6
does not create it.** On MongoDB this holds too: with Better Auth 1.6, the
Auditor's run found no index on `crmOutbox` other than `_id` after the
application started, and the `mongosh` statement below then created it.
Until you have run the statement below, erasure and export are not faster
than in 0.1.4.

Use exactly this name, so that a later migration with Better Auth 1.7
recognizes the index and does not plan it again.

PostgreSQL and SQLite:

```sql
CREATE INDEX "crmOutbox_scopeId_createdAt_idx" ON "crmOutbox" ("scopeId", "createdAt");
```

MySQL:

```sql
CREATE INDEX `crmOutbox_scopeId_createdAt_idx` ON `crmOutbox` (`scopeId`, `createdAt`);
```

MongoDB (`mongosh`):

```js
db.crmOutbox.createIndex({ scopeId: 1, createdAt: 1 }, { name: "crmOutbox_scopeId_createdAt_idx" });
```

If you renamed the table or its fields through Better Auth's schema
options, use your names.

### MySQL databases first migrated with Better Auth 1.6

Better Auth 1.6 creates some string columns of the outbox as `text` (for
example `status`); 1.7 creates them as `varchar(191)` and indexes them. On such a database, Better Auth 1.7.28's migration (`migrate`
or `generate`) also wants the compound indexes that 1.6 never created, and
fails while it plans them, with this error (reproduced with 0.1.4: Better
Auth 1.6.0's migration, then Better Auth 1.7.28's):

```
Cannot create database index "crmOutbox_status_availableAt_idx" on existing table "crmOutbox" because its columns can exceed MySQL's 3072-byte index-key limit. Bound the indexed string columns to the generated schema lengths, resolve oversized values, then run the migration again.
```

This failure already happens with 0.1.4 and is not caused by 0.1.5 or its
new index. 0.1.5 does not fix it.

The migration then applies nothing, so it **does not create the new index
either**. Create the new index by hand with the MySQL statement in the
[1.6 section](#better-auth-16-create-the-index-by-hand). It fits the key
limit (`scopeId` is `varchar(255)` there), and it succeeded on such a
database (tested manual step); later Better Auth 1.7 migrations still
stop at the older index. The steps below are the alternative: they let
Better Auth 1.7's migration run, and it then creates the new index too.

**Moving such a database to Better Auth 1.7.** We tested the steps below on
MySQL 8.4: a database that Better Auth 1.6.0 had migrated, holding rows of
two scopes whose ids differ only in case (`tenant-a` and `Tenant-A`, each
with a tag `vip`) and two tags of one scope whose slugs differ only in an
accent (`cafe` and `café`), with and without the new index created by
hand beforehand, then Better Auth 1.7.28's migration. Take a backup, and
run the steps on a copy of the database first.

1. **Make the `scopeId` columns compare exactly.** Run the check query and
   the generated statements from the
   [scope purge guide](scope-purge.md#6-rows-of-another-scope), § 6. Do this
   first: under MySQL's default collation, scopes whose ids differ only in
   case or accents look like one, and the check in step 2 would report
   their rows as duplicates. Those rows belong to different customers. Do
   not delete them to pass the check: after this step they no longer
   collide.
2. **Check for rows that the new unique indexes would reject.** Run this
   after step 1, with a client connected as `utf8mb4` (for the `mysql`
   client: `--default-character-set=utf8mb4`). The query must return no
   rows. Drop the lines of modules you have not enabled.

   ```sql
   SELECT 'crmTag(scopeId,slug)' AS idx, GROUP_CONCAT(DISTINCT scopeId COLLATE utf8mb4_0900_bin) AS scope_ids, GROUP_CONCAT(DISTINCT slug COLLATE utf8mb4_0900_bin) AS spellings, COUNT(*) AS n FROM crmTag GROUP BY scopeId, slug HAVING n > 1
   UNION ALL SELECT 'crmAttributeDefinition(scopeId,entityType,key)', GROUP_CONCAT(DISTINCT scopeId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT CONCAT(entityType, '/', `key`) COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmAttributeDefinition GROUP BY scopeId, entityType, `key` HAVING n > 1
   UNION ALL SELECT 'crmContactTag(contactId,tagId)', GROUP_CONCAT(DISTINCT contactId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT tagId COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmContactTag GROUP BY contactId, tagId HAVING n > 1
   UNION ALL SELECT 'crmCompanyTag(companyId,tagId)', GROUP_CONCAT(DISTINCT companyId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT tagId COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmCompanyTag GROUP BY companyId, tagId HAVING n > 1
   UNION ALL SELECT 'crmDealTag(dealId,tagId)', GROUP_CONCAT(DISTINCT dealId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT tagId COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmDealTag GROUP BY dealId, tagId HAVING n > 1
   UNION ALL SELECT 'crmActivityRecordTag(activityId,tagId)', GROUP_CONCAT(DISTINCT activityId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT tagId COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmActivityRecordTag GROUP BY activityId, tagId HAVING n > 1
   UNION ALL SELECT 'crmDealContact(dealId,contactId)', GROUP_CONCAT(DISTINCT dealId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT contactId COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmDealContact GROUP BY dealId, contactId HAVING n > 1
   UNION ALL SELECT 'crmWebhookDelivery(webhookId,eventId)', GROUP_CONCAT(DISTINCT webhookId COLLATE utf8mb4_0900_bin), GROUP_CONCAT(DISTINCT eventId COLLATE utf8mb4_0900_bin), COUNT(*) AS n FROM crmWebhookDelivery GROUP BY webhookId, eventId HAVING n > 1;
   ```

   Each line groups by the index's own columns, with their own collations,
   as the unique index will compare them; `scope_ids` and `spellings` list
   every exact spelling in the group.
   - More than one scope id: step 1 has not been run on that table. Do not
     touch these rows; run step 1.
   - One scope id and more than one spelling, such as `cafe,café`: two tags
     of that scope whose slugs differ only in accents or case. MySQL's
     default collation treats them as equal, so the unique index rejects
     them. Resolve them within that scope only: rename one of the two tags
     in the CRM (a rename computes a new slug), or merge them (move the
     second tag's assignments to the first, then delete the second). If
     you run the CRM for that customer as its processor, agree the change
     with the customer first. Attribute keys allow only lowercase letters, digits and `_`, so the
     CRM does not create such pairs of keys.
   - One scope id and one spelling: the same value stored twice in that
     scope (or a link stored twice). Resolve it within that scope.

   Before you change or remove a row, select it by its id and its exact
   scope id, for example
   `WHERE id = '…' AND scopeId COLLATE utf8mb4_0900_bin = '…'`: a plain `=`
   on a column that step 1 has not changed also matches the other
   spellings. Never change or remove another scope's rows to clear a line.
   Run the query again until it returns no rows.
3. **Check that no value is longer than 191 characters.** Step 4 narrows
   `crmOutbox.status`, `crmWebhookDelivery.status` and
   `crmWebhookDelivery.eventId` (not `scopeId`, which stays as it is). Each
   count must be 0:

   ```sql
   SELECT COUNT(*) FROM crmOutbox WHERE CHAR_LENGTH(status) > 191;
   SELECT COUNT(*) FROM crmWebhookDelivery WHERE CHAR_LENGTH(status) > 191 OR CHAR_LENGTH(eventId) > 191;
   ```

   If a count is not 0, stop: do not run step 4 until you have dealt with
   those rows, and never by cutting the values off. Values the CRM writes
   are far shorter.
4. **Bound the three columns,** in a session with strict SQL mode, so that
   an oversized value makes the statement fail instead of being cut off.
   Strict mode is MySQL's default; check it, and turn it on for the session
   if `STRICT_TRANS_TABLES` is missing:

   ```sql
   SELECT @@SESSION.sql_mode;
   SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'STRICT_TRANS_TABLES');
   ALTER TABLE `crmOutbox` MODIFY `status` varchar(191) NOT NULL;
   ALTER TABLE `crmWebhookDelivery` MODIFY `status` varchar(191) NOT NULL, MODIFY `eventId` varchar(191) NOT NULL;
   ```

   Without strict mode, MySQL cuts an oversized value to 191 characters
   and only warns (tested on MySQL 8.4.13). Both statements rewrite their
   table. On a large outbox, prune first ([retention guide](retention.md))
   or run them in a maintenance window.
5. **Run Better Auth 1.7's migration.** It creates the indexes that 1.6
   never created, the new 0.1.5 index included.

In the test, after step 1, step 2 listed only the `cafe,café` pair; we
merged the two tags as described. Step 2 then listed no rows, the
migration ran, and a second migration planned nothing; apart from the
merged tag, every row was still there. If a unique index
fails anyway, the migration stops part-way and keeps what it has already
created (MySQL commits each statement on its own). Resolve the duplicate
and run it again: it continues with the remaining statements. Better Auth
1.7.0 stops earlier, on an index of its own `account` table; later 1.7
releases do not, so use the latest one.

### MySQL: `crmOutbox.scopeId` on fresh databases

Better Auth 1.7 creates a string column that belongs to a compound index
as `varchar(191)` on MySQL. On a database that Better Auth 1.7 creates
fresh with 0.1.5, `crmOutbox.scopeId` is therefore `varchar(191)`; with
0.1.4 it was `varchar(255)`. A database upgraded from 0.1.4 keeps
`varchar(255)`: the migration only adds the index and does not alter the
column. PostgreSQL, SQLite and MongoDB are not affected.

The CRM accepts scope ids of up to 255 characters. On MySQL, `scopeId` is
`varchar(191)` in `crmContact`, `crmCompany`, `crmTag`, `crmSegment` and
`crmAttributeDefinition` on databases that Better Auth 1.7 created (since
0.1.4), and in `crmOutbox` on databases created fresh with 0.1.5. What
happens to a write of a scope whose id has 192–255 characters there depends
on MySQL's SQL mode:

- **With strict mode** (`STRICT_TRANS_TABLES` or `STRICT_ALL_TABLES`, the
  default) MySQL rejects it (`Data too long for column 'scopeId'`) and the
  CRM write fails. In the `"transactional"` outbox mode this includes every
  write that records an event of such a scope.
- **Without strict mode** MySQL stores the id cut off at 191 characters,
  with only a warning. The scope then no longer finds those rows, and they
  become readable by another scope: the one whose id is exactly those 191
  characters. Two long ids that share their first 191 characters share
  their rows there, and a tag name used in one is refused in the other
  (reproduced on MySQL 8.4 with `sql_mode=''`).

On MySQL, keep scope ids at 191 characters or fewer, and keep strict SQL
mode on.

### MySQL: scope ids that differ only in case or accents

MySQL's default collation (`utf8mb4_0900_ai_ci`) compares strings without
regard to case and accents: for the database, `tenant-a`, `Tenant-A` and
`tenant-á` are one scope id. PostgreSQL, SQLite and MongoDB compare them
exactly. This is not new in 0.1.5.

If your scope ids can differ only in case or accents (for example ids
derived from names, slugs or domains), keep them distinct regardless of
case and accents, or make the `scopeId` columns compare exactly: the
[scope purge guide](scope-purge.md#6-rows-of-another-scope) has the
statements, and what to check before and after. Until then the database
does not keep such scopes apart. The CRM's own reads compare the scope
again, exactly, and refuse a row of another scope, so a list in such a
scope fails instead of returning it. These parts of the CRM compare the
scope id only in the database, so their uniqueness checks, limits and
statistics may treat such scopes as one:

- uniqueness checks: a tag name or custom attribute key used in one such
  scope is refused in the other, and a user linked to a contact in one is
  refused in the other;
- per-scope limits (segments, webhooks, custom attributes) count both;
- `crmPruneWebhookEvents({ scopeId })` can also delete the other scope's
  old finished, failed or canceled deliveries and events
  ([retention guide](retention.md)), and `crmGetWebhookStats({ scopeId })`
  counts both;
- code of your own that queries the CRM tables by `scopeId` reads and
  deletes both, as the scope purge recipe of earlier 0.1.5 drafts did.

Ids that Better Auth generates by default (organization ids included) are
32 random letters and digits, so two that differ only in case are
practically impossible. Ids derived from names, slugs or domains, or from
your own `generateId`, may differ only in case or accents.

### Rolling back

The index changes no rows, so neither creating nor dropping it loses data.

- **Back to 0.1.4 code, index kept:** 0.1.4 neither needs nor removes the
  index, and its migration plans nothing (verified on every adapter).
- **Drop the index** (PostgreSQL, SQLite):
  `DROP INDEX "crmOutbox_scopeId_createdAt_idx";` MySQL:
  ``DROP INDEX `crmOutbox_scopeId_createdAt_idx` ON `crmOutbox`;``
  MongoDB: `db.crmOutbox.dropIndex("crmOutbox_scopeId_createdAt_idx")`.
  Erasure and export then work as before the migration. While 0.1.5 runs on
  Better Auth 1.7, the next migration (SQL) or the next start (MongoDB)
  creates the index again.

### What was measured

These figures are not an upper bound. They describe one data shape on one
machine, one run per cell, not a benchmark.

**Data shape.** 20 scopes of 10,000 stored events each (200,000 rows);
erasing one contact with 31 events in one scope. The seeded `createdAt`
values are whole seconds, one second apart, and **every value is shared by
three events** (10,000 events, 3,334 distinct values per scope). The
databases store `createdAt` at millisecond precision (MySQL
`timestamp(3)`, SQLite, MongoDB) or finer (PostgreSQL `timestamptz`), so
the three events of a group have exactly the same stored value. Evidence:
`.coordination/v0.1.5/impl/IMP-15.md` (seed: `impl/imp15/harness.test.ts`,
`populate`).

**Why ties matter.** The scan pages in `createdAt` order. Reads grow when
the stored events' `createdAt` values are tied in many small groups
throughout the outbox (two or three events per value). Each group the scan
meets ends a read: the scan reads the group in `id` order and starts a new
read after it, so a page costs about two reads per tie group in it. In the
data above, every erasure of this scope issued about 6,800 outbox reads,
where unique values need about 100. In one run on SQLite (10,000 events in
one scope, one erasure), unique values needed 100 outbox reads, groups of
two 10,199, groups of three 6,799 and groups of ten 2,199
(`.coordination/v0.1.5/impl/imp15/evidence/ties-sqlite.txt`). Ordinary use
produces such ties: imports, bulk updates and batch jobs record events
within the same millisecond. Do not assume that your outbox has none.

| Database      | Before the index (ms) | With the index (ms) | Index dropped again (ms) | Index build (ms) |
| ------------- | --------------------: | ------------------: | -----------------------: | ---------------: |
| PostgreSQL 16 |                13,670 |        4,614, 3,955 |                   13,003 |              123 |
| MySQL 8.4     |               145,066 |        6,332, 5,745 |                  148,955 |              302 |
| SQLite        |                15,826 |        2,213, 2,311 |                   14,791 |              106 |
| MongoDB 7 ¹   |        67,626, 70,199 | 8,702, 8,952, 9,040 |                        – |                – |

¹ The Auditor's run on the same data shape
(`.coordination/v0.1.5/50-audit-report.md`, "Item 8, setup A"): the index was
dropped before the erasure and its absence checked. An earlier run of ours
is not shown: the CRM had created the index at the application's start,
during that run.

The same 200,000 rows with **unique** `createdAt` values, without the
index (the Auditor's run, same report): SQLite 368 ms, PostgreSQL 485 ms,
MySQL 4,132 ms. The ties, not the other scopes in the table, drove the
figures above.

**Create the index before you rely on any of these figures**, on every
database. Even with it, the scan reads every stored event of the scope, and
its time grows with that number and with the ties. No duration is
promised.
