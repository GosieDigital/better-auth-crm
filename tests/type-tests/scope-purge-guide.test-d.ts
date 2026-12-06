import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";

// Compiled copy of the example in docs/guides/scope-purge.md (checked by
// tests/unit/docs-examples.test.ts; run by
// tests/integration/scope-purge-guide.test.ts).
const auth = betterAuth({ plugins: [crm({ webhooks: true, tags: true, deals: true })] });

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

describe("scope purge guide example", () => {
  it("reads and purges a scope", () => {
    expectTypeOf(scopeRows).returns.resolves.toEqualTypeOf<Record<string, unknown[]>>();
    expectTypeOf(purgeScope).returns.resolves.toBeVoid();
  });
});
