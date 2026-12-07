# Deleting a whole scope

When a customer organization that is one CRM scope (`scopeId`) leaves, you
may have to delete all of its CRM data, or return it and then delete it.
If you run the CRM for that customer as its processor, your contract
usually requires you, at the customer's choice, to return or delete its
data at the end of the service and to delete existing copies, unless a law
requires you to keep them (GDPR Art. 28(3)(g)). The CRM has
no call for it. This guide shows a procedure that uses only Better Auth's
adapter, and what it does not reach. It is information, not legal advice.

The functions below run as written
(`tests/integration/scope-purge-guide.test.ts` › "purges every CRM model of
the scope and leaves another scope untouched"; › "reads the scope's rows
before the purge, for returning them"; › "reads and purges every link of a
record with more links than one page (AUD-015-D10)"; › "never reads or
deletes the rows of a scope whose id differs only in case or accents"; ›
"stops before any delete when the database returns a row of another scope";
› "stops before any delete when an id of another scope differs only in
case"; › "never deletes a row of another scope whose id differs only in
case"; › "the step-4 check reads without the scope filter"; › "the step-4
check finds a remaining row when another scope deletes during the check"). Those tests run on
SQLite, PostgreSQL, MySQL (default collation) and MongoDB, and on Better
Auth's memory adapter. Every read pages with `limit`: without one, Better
Auth returns at most 100 rows by default and does not say that more exist.

## 1. Before you start

- **Deleting or returning the wrong customer's data is itself a
  data-protection matter** (GDPR Art. 5(1)(f), Art. 32). Run the procedure
  on a copy of the database first, and on MySQL read
  [section 6](#6-rows-of-another-scope) before the first run.
- **Stop all writes to the scope.** Make sure no request, job or
  integration writes to it any more before you start. This is required,
  not just advisable: on a database without foreign-key cascades (MongoDB,
  the memory adapter, or MySQL without them), a tag or deal-contact link
  written during the purge can stay behind after its contact, tag or deal
  is deleted. Neither the check in step 4 nor a rerun finds such a row,
  because both find links only through records that are then gone.
- **Disable its webhooks** (`crmUpdateWebhook` with `enabled: false`) and
  let any running dispatcher finish. An attempt that already read its
  payload can still send it.
- **Decide whether the data must be returned.** If so, read it first
  (step 2). After the purge nothing can be read back.
- **Give the customer the list of webhook receivers** before you purge:
  the webhooks (`crmWebhook`) and their delivery rows (`crmWebhookDelivery`)
  read in step 2 show which receivers got data. The customer can then
  inform them; notifying recipients (GDPR Art. 19) is the controller's
  duty, not yours.

## 2. Read the scope's rows (to return them)

`scopeRows` reads every CRM row of the scope, model by model. It keeps a
row only if its `scopeId` is exactly the one you asked for; if the database
returns a row of another scope, it stops and returns nothing
([section 6](#6-rows-of-another-scope)). Keep its result: step 4 uses it.
Stored
webhook payloads are wrapped as `{ json: "<the event's JSON text>" }`;
erased events hold the erasure marker. Turn the rows into the format your
customer needs; they are raw rows, not an export format.

## 3. Delete them

`purgeScope` first reads the ids of every row of the scope, with the same
exact check as `scopeRows`. If any read returns a row of another scope, it
stops before deleting anything ([section 6](#6-rows-of-another-scope)).
Still before the first delete, it reads the rows each delete will match and
checks their ids exactly too. Then it deletes by those ids, never by
`scopeId`, in an order that respects the foreign keys:
first the tag and deal-contact links (they have no `scopeId`, so they are
found through the scope's tags, contacts, companies, deals and activity
records), then the webhook deliveries, stored events and webhooks, then
attribute values and definitions, notes, timeline entries, activity
records, segments, deals, contacts, companies and tags. Models of
disabled modules are skipped.

```ts
// Reads and deletes stored rows directly; the shape may change in a minor release.
const SCOPED_MODELS = [
  CRM_MODELS.webhookDelivery,
  CRM_MODELS.outbox,
  CRM_MODELS.webhook,
  CRM_MODELS.attributeValue,
  CRM_MODELS.attributeDefinition,
  CRM_MODELS.note,
  CRM_MODELS.activity,
  CRM_MODELS.activityRecord,
  CRM_MODELS.segment,
  CRM_MODELS.deal,
  CRM_MODELS.contact,
  CRM_MODELS.company,
  CRM_MODELS.tag,
];

// Link tables have no scopeId: each is found through the records it links.
const LINK_MODELS: [model: string, field: string, parent: string][] = [
  [CRM_MODELS.contactTag, "tagId", CRM_MODELS.tag],
  [CRM_MODELS.contactTag, "contactId", CRM_MODELS.contact],
  [CRM_MODELS.companyTag, "tagId", CRM_MODELS.tag],
  [CRM_MODELS.companyTag, "companyId", CRM_MODELS.company],
  [CRM_MODELS.dealTag, "tagId", CRM_MODELS.tag],
  [CRM_MODELS.dealTag, "dealId", CRM_MODELS.deal],
  [CRM_MODELS.activityRecordTag, "tagId", CRM_MODELS.tag],
  [CRM_MODELS.activityRecordTag, "activityId", CRM_MODELS.activityRecord],
  [CRM_MODELS.dealContact, "dealId", CRM_MODELS.deal],
  [CRM_MODELS.dealContact, "contactId", CRM_MODELS.contact],
];

const PAGE = 500;

// The database filters by `scopeId`, but may compare loosely (MySQL's default
// collation ignores case and accents). Every row is therefore compared again,
// exactly. A row of another scope stops the run; see "Rows of another scope".
function foreignScopeRow(model: string): Error {
  return new Error(
    `Scope purge stopped: the database returned a row of another scope (${model}). ` +
      "This run deleted nothing and returned nothing. An earlier run of this procedure " +
      "or of an earlier version of it, or other code that queries these tables by scopeId, " +
      "may already have read or deleted another customer's rows: check this, and " +
      "consider whether that customer must be informed. " +
      'See "Rows of another scope" in docs/guides/scope-purge.md.',
  );
}

async function scopeIds(scopeId: string, model: string): Promise<string[]> {
  const { adapter } = await auth.$context;
  const ids: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const rows = await adapter.findMany<{ id: string; scopeId: string }>({
      model,
      where: [{ field: "scopeId", value: scopeId }],
      sortBy: { field: "id", direction: "asc" },
      limit: PAGE,
      offset,
    });
    for (const row of rows) {
      if (row.scopeId !== scopeId) throw foreignScopeRow(model);
      ids.push(row.id);
    }
    if (rows.length < PAGE) return ids;
  }
}

// Reads the rows whose `field` is one of `values`. The database may compare
// ids loosely too, so a row whose `field` is not exactly one of `values` (an
// id of another scope that differs only in case) stops the run.
async function rowsWhereIn(
  model: string,
  field: string,
  values: string[],
): Promise<Record<string, unknown>[]> {
  const { adapter } = await auth.$context;
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < values.length; i += PAGE) {
    const chunk = values.slice(i, i + PAGE);
    const exact = new Set(chunk);
    // One chunk of records can have more links than one page: page them too.
    for (let offset = 0; ; offset += PAGE) {
      const page = await adapter.findMany<Record<string, unknown>>({
        model,
        where: [{ field, operator: "in", value: chunk }],
        sortBy: { field: "id", direction: "asc" },
        limit: PAGE,
        offset,
      });
      if (page.some((row) => !exact.has(row[field] as string))) throw foreignScopeRow(model);
      rows.push(...page);
      if (page.length < PAGE) break;
    }
  }
  return rows;
}

async function scopeRows(scopeId: string): Promise<Record<string, unknown[]>> {
  const { adapter, tables } = await auth.$context;
  const result: Record<string, unknown[]> = {};
  for (const model of SCOPED_MODELS) {
    if (!(model in tables)) continue;
    result[model] = [];
    for (let offset = 0; ; offset += PAGE) {
      const rows = await adapter.findMany<Record<string, unknown>>({
        model,
        where: [{ field: "scopeId", value: scopeId }],
        sortBy: { field: "id", direction: "asc" },
        limit: PAGE,
        offset,
      });
      if (rows.some((row) => row.scopeId !== scopeId)) throw foreignScopeRow(model);
      result[model].push(...rows);
      if (rows.length < PAGE) break;
    }
  }
  for (const [model, field, parent] of LINK_MODELS) {
    if (!(model in tables) || !(parent in tables)) continue;
    const seen = new Set((result[model] ?? []).map((row) => (row as { id: string }).id));
    // The parent ids of this scope, as checked above.
    const ids = (result[parent] ?? []).map((row) => (row as { id: string }).id);
    const rows = await rowsWhereIn(model, field, ids);
    result[model] = [
      ...(result[model] ?? []),
      ...rows.filter((row) => !seen.has(row.id as string)),
    ];
    for (const row of rows) seen.add(row.id as string);
  }
  return result;
}

async function purgeScope(scopeId: string): Promise<void> {
  const { adapter, tables } = await auth.$context;
  // Read every id first: a row of another scope stops the run before any delete.
  const ids: Record<string, string[]> = {};
  for (const model of SCOPED_MODELS) {
    if (model in tables) ids[model] = await scopeIds(scopeId, model);
  }
  // Read what each delete below matches, still before the first delete: the
  // database compares ids loosely too, so an id of another scope that differs
  // only in case stops the run here instead of being deleted.
  for (const [model, field, parent] of LINK_MODELS) {
    if (model in tables && ids[parent]) await rowsWhereIn(model, field, ids[parent]);
  }
  for (const model of SCOPED_MODELS) {
    if (ids[model]) await rowsWhereIn(model, "id", ids[model]);
  }
  for (const [model, field, parent] of LINK_MODELS) {
    const parents = ids[parent];
    if (!(model in tables) || !parents) continue;
    for (let i = 0; i < parents.length; i += PAGE) {
      await adapter.deleteMany({
        model,
        where: [{ field, operator: "in", value: parents.slice(i, i + PAGE) }],
      });
    }
  }
  // Scoped rows are deleted by the ids read above, never by `scopeId`.
  for (const model of SCOPED_MODELS) {
    const own = ids[model] ?? [];
    for (let i = 0; i < own.length; i += PAGE) {
      await adapter.deleteMany({
        model,
        where: [{ field: "id", operator: "in", value: own.slice(i, i + PAGE) }],
      });
    }
  }
}

// Step 4. Reads every row of the scoped models without a scope filter and
// compares in JavaScript, so it does not depend on the database's comparison.
// `left`: rows whose scopeId is exactly `scopeId`. `review`: rows of other
// scope ids that differ from it only in case, accents or character width, or
// that may be its id cut off at 191 or more characters. Not every pair MySQL
// treats as equal is listed (for example "æ" and "ae"). Link rows are checked by the ids `scopeRows` read before the purge.
async function checkScopeGone(
  scopeId: string,
  before: Record<string, unknown[]>,
): Promise<{ left: Record<string, string[]>; review: Record<string, string[]> }> {
  const { adapter, tables } = await auth.$context;
  const fold = (id: string) =>
    id.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().toLowerCase();
  const left: Record<string, string[]> = {};
  const review: Record<string, string[]> = {};
  const add = (into: Record<string, string[]>, model: string, ids: string[]) => {
    into[model] = [...(into[model] ?? []), ...ids];
  };
  for (const model of SCOPED_MODELS) {
    if (!(model in tables)) continue;
    // Paged by `id` from the last id read, not by offset: other scopes keep
    // writing, and a delete before the offset would shift a row past it.
    for (let after: string | undefined; ; ) {
      const rows = await adapter.findMany<{ id: string; scopeId: string }>({
        model,
        where: after === undefined ? [] : [{ field: "id", operator: "gt", value: after }],
        sortBy: { field: "id", direction: "asc" },
        limit: PAGE,
      });
      for (const row of rows) {
        if (row.scopeId === scopeId) add(left, model, [row.id]);
        else if (
          fold(row.scopeId) === fold(scopeId) ||
          (row.scopeId.length >= 191 && scopeId.startsWith(row.scopeId))
        )
          add(review, model, [row.id]);
      }
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]?.id;
    }
  }
  for (const model of new Set(LINK_MODELS.map(([model]) => model))) {
    if (!(model in tables)) continue;
    const ids = (before[model] ?? []).map((row) => (row as { id: string }).id);
    const exact = new Set(ids);
    for (let i = 0; i < ids.length; i += PAGE) {
      const rows = await adapter.findMany<{ id: string }>({
        model,
        where: [{ field: "id", operator: "in", value: ids.slice(i, i + PAGE) }],
        limit: PAGE,
      });
      // Only the exact ids: another scope's link whose id differs in case is not left.
      const found = rows.map((row) => row.id).filter((id) => exact.has(id));
      if (found.length > 0) add(left, model, found);
    }
  }
  return { left, review };
}
```

The purge does not run the CRM's hooks, writes no events and sends no
webhooks: receivers get no `contact.deleted` or other notice. It is not one
transaction. If it fails part-way, run it again; it continues where it
stopped.

## 4. Check that nothing is left

Run `checkScopeGone(scopeId, before)`, where `before` is what `scopeRows`
returned in step 2. It does not use the database's scope filter: it reads
every row of the scoped models and compares `scopeId` in JavaScript, so a
database that compares loosely can neither hide a remaining row nor make
another scope's row count as this one's.

- **`left`** lists the rows whose `scopeId` is exactly the purged one, and
  the link rows read in step 2 that still exist. Every list must be empty;
  if one is not, run the purge again.
- **`review`** lists rows of _other_ scope ids that a loose comparison
  could confuse with the purged one, for example ids that differ only in
  case, accents or character width, or the purged id cut off at 191
  characters or more (MySQL
  without strict SQL mode stores a too-long id cut off,
  [upgrading guide](upgrading.md#mysql-crmoutboxscopeid-on-fresh-databases)). They are not counted as
  left. Check each one: it may belong to another customer (leave it), or
  it may be this customer's row stored under a cut-off id (then delete it
  yourself, by id). MySQL treats a few more strings as equal (such as `æ`
  and `ae`), which this check does not list; `left` does not depend on
  this, and the purge itself compares exactly.

Both lists give only the model and each row's id, never its field values:
`review` may name another customer's rows, so look at them only as far as
you need to decide.

The check pages by `id`, continuing after the last id it read, not by
position. On SQLite, PostgreSQL, MySQL and MongoDB the tests delete a row
of another scope while the check runs, and the check still finds the
remaining row of the purged scope. Better Auth's memory adapter sorts ids
one way and compares them another, so there the check can skip rows: do
not rely on it with that adapter.

The check reads whole tables, so it takes longer than the purge on a large
database. It finds link rows only through the ids read in step 2, so it
cannot show a link written during the purge (step 1).

## 5. What this does not reach

- **Better Auth's users, sessions and accounts.** The scope is your own
  value; the CRM does not know which users belong to it. Delete or keep
  them under your own rules. If you run the CRM as the customer's
  processor, end-of-service deletion usually also covers the Better Auth
  users who belong only to that customer. Deleting a user deletes no CRM data; it only
  clears the CRM's references to it, in every scope
  (`tests/integration/relationships.test.ts` › "deleting a Better Auth user
  clears every CRM reference to it and deletes no CRM data").
- **Data already delivered** to webhook receivers, and anything your
  application copied elsewhere (mail tools, analytics, files, logs).
- **Backups and database replicas.** Rows stay there until those expire
  under your backup policy. State in your contract how long backups keep
  the data.
- **Your own tables** that store scope or contact ids.

## 6. Rows of another scope

**Why it can happen.** The recipe asks the database for the rows whose
`scopeId` equals the scope's id. MySQL compares strings with the column's
collation, and its default (`utf8mb4_0900_ai_ci`) ignores case and accents:
for it, `tenant-a`, `Tenant-A` and `tenant-á` are the same id. PostgreSQL,
SQLite and MongoDB compare exactly. So on MySQL, scopes whose ids differ
only in case or accents are not kept apart by the database. The CRM's own
reads compare the scope again and refuse a foreign row, so a list in such a
scope fails instead of returning it, but its uniqueness checks and
per-scope limits run in the database: a tag name or custom attribute key
used in one such scope is refused in the other, and limits can count both.

**What the recipe does.** Every read compares `scopeId` exactly, and every
read by a list of ids compares the ids exactly. When a read returns a row
of another scope, `scopeRows` and `purgeScope` stop with an error that
names the model. `purgeScope` reads all ids before its first
delete, so that run deleted nothing. The error tells you that an earlier
run of this procedure or of an earlier version of it (which deleted by
`scopeId` and kept every row the database returned), or other code that
queries these tables by `scopeId` (such as a per-scope prune, below), may
already have read or deleted another customer's rows. Check this, for example against a
backup or your logs of earlier runs, and consider whether that customer
must be informed.

**Before you run it again on MySQL**, take a backup and try the steps
below on a copy of the database first. Then make the `scopeId` columns compare
exactly. First list the scope ids that the database treats as one but that
differ (run it for each CRM table with a `scopeId` column; no rows means
none):

```sql
SELECT scopeId COLLATE utf8mb4_0900_ai_ci AS loose_id,
       COUNT(DISTINCT CAST(scopeId AS BINARY)) AS exact_ids,
       GROUP_CONCAT(DISTINCT scopeId COLLATE utf8mb4_0900_bin) AS ids
FROM crmContact
GROUP BY loose_id
HAVING exact_ids > 1;
```

Then generate one statement per `scopeId` column. Each keeps the column's
type and `NULL` setting, which differ between databases (`varchar(191)` or
`varchar(255)`), and only changes the collation:

```sql
SELECT CONCAT('ALTER TABLE `', table_name, '` MODIFY `', column_name, '` ', column_type,
              ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin',
              IF(is_nullable = 'NO', ' NOT NULL', ' NULL'), ';')
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name LIKE 'crm%' AND column_name = 'scopeId'
ORDER BY table_name;
```

It returns one statement for each of these 13 columns (fewer if a module
is disabled): `crmActivity`, `crmActivityRecord`, `crmAttributeDefinition`,
`crmAttributeValue`, `crmCompany`, `crmContact`, `crmDeal`, `crmNote`,
`crmOutbox`, `crmSegment`, `crmTag`, `crmWebhook` and `crmWebhookDelivery`,
each `.scopeId`. Read them, then run them on a copy of the database first,
and then in a maintenance window:

- Each statement rewrites its table, and in `crmTag` and
  `crmAttributeDefinition` rebuilds the unique indexes on
  `(scopeId, slug)` and `(scopeId, entityType, key)`. On a large table this
  takes time, and writes to it may wait until it finishes.
- They lose no row and cannot fail because of duplicate keys: exact
  comparison only separates scope ids, never joins them, and `slug` and
  `key` keep their own collation, so data that the old unique indexes
  accepted also fits the rebuilt ones. A statement can still fail for
  other reasons, such as a lock wait timeout or a full disk. In our test
  on MySQL 8.4, with rows of `tenant-a`, `Tenant-A` and `tenant-á`, all 13
  statements succeeded, the tag and attribute rows were all still there,
  and Better Auth's migration (1.6 and 1.7) planned nothing afterwards on
  the databases each created
  (`.coordination/v0.1.5/impl/IMP-21.md`).
- The statements change how ids are compared, not the rows. They do not
  separate rows that are already mixed: a row stored under a cut-off id
  (see the upgrading guide) or written into the wrong scope stays where it
  is. Run the query above again afterwards: it still lists the ids that
  differ only in case or accents, now as separate scopes.
- The statements cover the `scopeId` columns that exist when you run them.
  A table that a later version of the CRM adds gets the database's default
  collation: after each upgrade, run the generator again and run the
  statements it returns for new columns.

The change does not undo what happened before it: rows that an earlier
purge already deleted stay deleted (restore them from a backup if needed),
and a tag or attribute that one scope could not create because the other
had it was never created. Tell the customers concerned, if any, and let
them create it again. Read [the upgrading guide](upgrading.md#mysql-crmoutboxscopeid-on-fresh-databases)
for scope ids longer than 191 characters.

**Record ids that differ only in case.** This is about the `id` column of
each row, not about `scopeId`. Link rows have no `scopeId`; the recipe
finds and deletes them through the record ids of the scope's records.
Under MySQL's default collation, and in MongoDB (whose ids are hexadecimal
ObjectIds), one table cannot hold two record ids that differ only in case:
the primary key refuses the second. PostgreSQL and SQLite compare record
ids exactly. On every database, the recipe also checks every record id it
reads exactly, and stops with the error above, before its first delete, if
one does not match.

**What the tests show, per database** (the tests cited at the top):

- **PostgreSQL, SQLite, MongoDB:** the database compares `scopeId`
  exactly. The recipe read and deleted exactly the rows of the scope, and
  the rows of scopes whose ids differ only in case or accents stayed.
- **MySQL with the default collation:** the database returns the rows of
  such scopes too. The recipe stopped with the error above before its first
  delete, returned nothing, and every row of every scope stayed. Until the
  `scopeId` columns compare exactly, it cannot purge such a scope.
- **Every database:** when a read returns a row of another scope, or a
  record id that is not exactly one asked for, the recipe stops before its
  first delete. Rows written during the purge are not covered (step 1).

**What the recipe does not cover.** A link written during the purge
(step 1). And the CRM itself: on MySQL with the default collation, its
uniqueness checks, limits and statistics may treat such scopes as one, and
a per-scope prune, `crmPruneWebhookEvents({ scopeId })`, can also delete
old finished, failed or canceled rows of a scope whose id differs only in
case or accents
([upgrading guide](upgrading.md#mysql-scope-ids-that-differ-only-in-case-or-accents)).
The `scopeId` statements above make these comparisons exact too.
