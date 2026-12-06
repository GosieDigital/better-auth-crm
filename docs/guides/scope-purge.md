# Deleting a whole scope

When a customer organization that is one CRM scope (`scopeId`) leaves, you
may have to delete all of its CRM data, or return it and then delete it.
If you run the CRM for that customer as its processor, your contract
usually requires you, at the customer's choice, to return or delete its
data at the end of the service and to delete existing copies, unless a law
requires you to keep them (GDPR Art. 28(3)(g)). The CRM has
no call for it. This guide shows a procedure that uses only Better Auth's
adapter, and what it does not reach. It is information, not legal advice.

Both functions below run as written
(`tests/integration/scope-purge-guide.test.ts` › "purges every CRM model of
the scope and leaves another scope untouched"; › "reads the scope's rows
before the purge, for returning them"; › "reads and purges every link of a
record with more links than one page (AUD-015-D10)"). Every read pages
with `limit`: without one, Better Auth returns at most 100 rows by default and does not
say that more exist.

## 1. Before you start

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

`scopeRows` reads every CRM row of the scope, model by model. Stored
webhook payloads are wrapped as `{ json: "<the event's JSON text>" }`;
erased events hold the erasure marker. Turn the rows into the format your
customer needs; they are raw rows, not an export format.

## 3. Delete them

`purgeScope` deletes the rows in an order that respects the foreign keys:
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

async function scopeIds(scopeId: string, model: string): Promise<string[]> {
  const { adapter } = await auth.$context;
  const ids: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const rows = await adapter.findMany<{ id: string }>({
      model,
      where: [{ field: "scopeId", value: scopeId }],
      sortBy: { field: "id", direction: "asc" },
      limit: PAGE,
      offset,
    });
    ids.push(...rows.map((row) => row.id));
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
      result[model].push(...rows);
      if (rows.length < PAGE) break;
    }
  }
  for (const [model, field, parent] of LINK_MODELS) {
    if (!(model in tables) || !(parent in tables)) continue;
    const seen = new Set((result[model] ?? []).map((row) => (row as { id: string }).id));
    const ids = await scopeIds(scopeId, parent);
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
  for (const [model, field, parent] of LINK_MODELS) {
    if (!(model in tables) || !(parent in tables)) continue;
    const ids = await scopeIds(scopeId, parent);
    for (let i = 0; i < ids.length; i += PAGE) {
      await adapter.deleteMany({
        model,
        where: [{ field, operator: "in", value: ids.slice(i, i + PAGE) }],
      });
    }
  }
  for (const model of SCOPED_MODELS) {
    if (!(model in tables)) continue;
    await adapter.deleteMany({ model, where: [{ field: "scopeId", value: scopeId }] });
  }
}
```

The purge does not run the CRM's hooks, writes no events and sends no
webhooks: receivers get no `contact.deleted` or other notice. It is not one
transaction. If it fails part-way, run it again; it continues where it
stopped.

## 4. Check that nothing is left

Run `scopeRows(scopeId)` again: every list must be empty. Repeat the purge
if one is not. The check finds link rows only through the scope's records,
so it cannot show a link left behind by a write during the purge (step 1).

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
