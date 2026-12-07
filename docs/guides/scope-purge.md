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
› "the step-4 check reads without the scope filter"). Those tests run on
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
Then it deletes by those ids, never by `scopeId`, in an order that respects
the foreign keys:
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
      "This run deleted nothing and returned nothing. An earlier run of this procedure, " +
      "or of an earlier version of it, may already have read or deleted another " +
      "customer's rows: check this, and consider whether that customer must be " +
      'informed. See "Rows of another scope" in docs/guides/scope-purge.md.',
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
    for (let i = 0; i < ids.length; i += PAGE) {
      // One chunk of records can have more links than one page: page them too.
      for (let offset = 0; ; offset += PAGE) {
        const rows = await adapter.findMany<{ id: string }>({
          model,
          where: [{ field, operator: "in", value: ids.slice(i, i + PAGE) }],
          sortBy: { field: "id", direction: "asc" },
          limit: PAGE,
          offset,
        });
        result[model] = [...(result[model] ?? []), ...rows.filter((row) => !seen.has(row.id))];
        for (const row of rows) seen.add(row.id);
        if (rows.length < PAGE) break;
      }
    }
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
// scope ids that a loose comparison could confuse with it (same letters apart
// from case or accents), or that may be its id cut off at 191 or more
// characters. Link rows are checked by the ids `scopeRows` read before the purge.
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
    for (let offset = 0; ; offset += PAGE) {
      const rows = await adapter.findMany<{ id: string; scopeId: string }>({
        model,
        sortBy: { field: "id", direction: "asc" },
        limit: PAGE,
        offset,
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
    }
  }
  for (const model of new Set(LINK_MODELS.map(([model]) => model))) {
    if (!(model in tables)) continue;
    const ids = (before[model] ?? []).map((row) => (row as { id: string }).id);
    for (let i = 0; i < ids.length; i += PAGE) {
      const rows = await adapter.findMany<{ id: string }>({
        model,
        where: [{ field: "id", operator: "in", value: ids.slice(i, i + PAGE) }],
        limit: PAGE,
      });
      if (rows.length > 0)
        add(
          left,
          model,
          rows.map((row) => row.id),
        );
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
  could confuse with the purged one: the same letters apart from case or
  accents, or the purged id cut off at 191 characters or more (MySQL
  without strict SQL mode stores a too-long id cut off,
  [upgrading guide](upgrading.md#mysql-crmoutboxscopeid-on-fresh-databases)). They are not counted as
  left. Check each one: it may belong to another customer (leave it), or
  it may be this customer's row stored under a cut-off id (then delete it
  yourself, by id).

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

**What the recipe does.** Every read compares `scopeId` exactly. When a
read returns a row of another scope, `scopeRows` and `purgeScope` stop with
an error that names the model. `purgeScope` reads all ids before its first
delete, so that run deleted nothing. The error tells you that an earlier
run of this procedure, or of an earlier version of it (which deleted by
`scopeId` and kept every row the database returned), may already have read
or deleted another customer's rows. Check this, for example against a
backup or your logs of earlier runs, and consider whether that customer
must be informed.

**Before you run it again on MySQL**, make the `scopeId` columns compare
exactly. First list the scope ids that the database treats as one but that
differ (run it for each CRM table with a `scopeId` column; no rows means
none):

```sql
SELECT scopeId COLLATE utf8mb4_0900_ai_ci AS loose_id,
       COUNT(DISTINCT CAST(scopeId AS BINARY)) AS exact_ids,
       GROUP_CONCAT(DISTINCT scopeId) AS ids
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

Read the 13 statements it returns, then run them in a maintenance window:
each rewrites its table. They lose no row and cannot fail on existing data,
because exact comparison only separates ids, never joins them; the unique
indexes on `(scopeId, slug)` and `(scopeId, entityType, key)` are rebuilt.
Afterwards Better Auth's migration (1.6 and 1.7) plans nothing for these
columns, and the query above, run again, still lists the ids that differ
only in case or accents, now as separate scopes. Verified on MySQL 8.4
(`.coordination/v0.1.5/impl/IMP-21.md`).

The change does not undo what happened before it: rows that an earlier
purge already deleted stay deleted (restore them from a backup if needed),
and a tag or attribute that one scope could not create because the other
had it was never created. Tell the customers concerned, if any, and let
them create it again. Read [the upgrading guide](upgrading.md#mysql-crmoutboxscopeid-on-fresh-databases)
for scope ids longer than 191 characters.

**What the recipe does not cover.** Link rows have no `scopeId`; they are
found and deleted through the ids of the scope's records, which MySQL also
compares without regard to case. Better Auth's generated ids are random, so
two that differ only in case do not occur in practice; if your
`generateId` produces such ids, the recipe cannot tell their links apart.
