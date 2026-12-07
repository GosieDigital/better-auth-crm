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

describe("scope purge guide example", () => {
  it("reads, purges and checks a scope", () => {
    expectTypeOf(scopeRows).returns.resolves.toEqualTypeOf<Record<string, unknown[]>>();
    expectTypeOf(purgeScope).returns.resolves.toBeVoid();
    expectTypeOf(checkScopeGone).returns.resolves.toEqualTypeOf<{
      left: Record<string, string[]>;
      review: Record<string, string[]>;
    }>();
  });
});
