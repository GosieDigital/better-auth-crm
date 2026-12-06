# Upgrading

This guide lists what an upgrade needs beyond installing the new version.
The changelog lists every change.

## 0.1.4 → 0.1.5: one new outbox index

0.1.5 adds one index and changes nothing else in the schema: no table, no
column, no other index. It exists only where webhooks are enabled, because
only then does the `crmOutbox` table exist.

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
does not create it.** Until you have run the statement below, erasure and
export are not faster than in 0.1.4.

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
new index (open risk RR-21 of the 0.1.5 release).

The migration then applies nothing, so it **does not create the new index
either**. Create the new index by hand with the MySQL statement in the
[1.6 section](#better-auth-16-create-the-index-by-hand). It fits the key
limit (`scopeId` is `varchar(255)` there), and it succeeded on such a
database (tested manual step); later Better Auth 1.7 migrations still
stop at the older index. No workaround for the older indexes has been
tested.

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

Evidence: `.coordination/v0.1.5/impl/IMP-15.md`. One machine, one run per
row, not a benchmark: 20 scopes of 10,000 stored events each, erasing one
contact with 31 events in one scope.

| Database      | Before the index (ms) | With the index (ms, 2 runs) | Index dropped again (ms) | Index build (ms) |
| ------------- | --------------------: | --------------------------: | -----------------------: | ---------------: |
| PostgreSQL 16 |                13,670 |                4,614, 3,955 |                   13,003 |              123 |
| MySQL 8.4     |               145,066 |                6,332, 5,745 |                  148,955 |              302 |
| SQLite        |                15,826 |                2,213, 2,311 |                   14,791 |              106 |
| MongoDB 7     |                9,206¹ |                8,152, 7,860 |                        – |                – |

¹ Not a clean measurement: on MongoDB the CRM creates the index when the
application starts, which overlapped this run.

In this setup the index made little difference on MongoDB. Every run issued
the same 6,800 outbox reads; the index changes how each read finds its rows,
not how many reads there are. No duration is promised.
