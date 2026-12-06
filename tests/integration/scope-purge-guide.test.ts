import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { guideBlock, runGuideCode } from "../helpers/guide-code";
import { getTestKinds } from "../helpers/test-instance";
import { outboxFor } from "../helpers/transactions";
import { createCrmWorld } from "../helpers/world";

/**
 * IMP-11 (R-08, LEG-011): docs/guides/scope-purge.md, run as written. Two
 * scopes hold a row in every CRM model; purging one leaves zero rows of it
 * in every model and the other scope unchanged.
 */

const GUIDE = "docs/guides/scope-purge.md";

/** `outbox`: best-effort where the database runs no transactions (Better Auth 1.6). */
const plugin = (
  tenantOf: Map<string, string>,
  outbox: "transactional" | "best-effort" = "transactional",
) =>
  crm({
    companies: true,
    customAttributes: true,
    segments: true,
    activities: true,
    notes: true,
    tags: true,
    deals: true,
    lifecycle: { models: { deal: { stages: ["open", "won"] } } },
    webhooks: { outbox, transport: async () => ({ status: 200 }) },
    authorize: () => true,
    scope: { resolve: ({ session }) => tenantOf.get(session.user.id) ?? null },
  });
const typed = () => betterAuth({ plugins: [plugin(new Map())] });
type Auth = ReturnType<typeof typed>;

type Guide = {
  SCOPED_MODELS: string[];
  LINK_MODELS: [model: string, field: string, parent: string][];
  scopeRows: (scopeId: string) => Promise<Record<string, { id: string }[]>>;
  purgeScope: (scopeId: string) => Promise<void>;
};

describe.each(getTestKinds())("scope purge guide on %s", (kind) => {
  async function setup() {
    const tenantOf = new Map<string, string>();
    const world = await createCrmWorld<Auth>(kind, plugin(tenantOf, await outboxFor(kind)));
    const api = world.auth.api;
    const guide = runGuideCode(
      guideBlock(GUIDE, "async function purgeScope"),
      {
        auth: world.auth,
        CRM_MODELS,
      },
      ["SCOPED_MODELS", "LINK_MODELS", "scopeRows", "purgeScope"],
    ) as Guide;

    /** One row in every CRM model of `scopeId`. */
    async function populate(email: string, scopeId: string) {
      const user = await world.signUp(email);
      tenantOf.set(user.id, scopeId);
      const headers = user.headers;
      await api.crmCreateWebhook({
        body: { url: "https://hooks.example.com/in", events: ["*"] },
        headers,
      });
      await api.crmCreateAttribute({
        body: { entityType: "contact", key: "tier", label: "Tier", type: "string" },
        headers,
      });
      const company = await api.crmCreateCompany({ body: { name: `Co ${scopeId}` }, headers });
      const contact = await api.crmCreateContact({
        body: { email: `p@${scopeId}.example`, companyId: company.id, attributes: { tier: "a" } },
        headers,
      });
      const erased = await api.crmCreateContact({
        body: { email: `e@${scopeId}.example` },
        headers,
      });
      const deal = await api.crmCreateDeal({ body: { name: "D", companyId: company.id }, headers });
      await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });
      const record = await api.crmCreateActivity({
        body: { type: "call", title: "Call", contactId: contact.id },
        headers,
      });
      await api.crmCreateNote({ body: { contactId: contact.id, content: "Note" }, headers });
      const tag = await api.crmCreateTag({ body: { name: "vip" }, headers });
      for (const [entityType, entityId] of [
        ["contact", contact.id],
        ["company", company.id],
        ["deal", deal.id],
        ["activity", record.id],
      ] as const) {
        await api.crmAssignTag({ body: { tagId: tag.id, entityType, entityId }, headers });
      }
      await api.crmCreateSegment({
        body: {
          entityType: "contact",
          name: "Tier a",
          filter: { field: "attributes.tier", op: "eq", value: "a" },
        },
        headers,
      });
      await api.crmTrackActivity({ body: { scopeId, contactId: contact.id, type: "visit" } });
      await api.crmDispatchWebhooks({ body: {} });
      await api.crmDispatchWebhooks({ body: {} });
      await api.crmEraseContact({ body: { scopeId, contactId: erased.id } });
    }

    await populate("a@example.com", "tenant-a");
    await populate("b@example.com", "tenant-b");
    return { world, guide };
  }

  /** Rows of `scopeId` per model: scoped models by `scopeId`, links by their records. */
  async function counts(
    world: Awaited<ReturnType<typeof setup>>["world"],
    guide: Guide,
    scopeId: string,
  ) {
    const result: Record<string, number> = {};
    for (const model of guide.SCOPED_MODELS) {
      result[model] = await world.db.count({
        model,
        where: [{ field: "scopeId", value: scopeId }],
      });
    }
    return result;
  }

  it("names every CRM model", async () => {
    const { guide } = await setup();
    const covered = new Set([...guide.SCOPED_MODELS, ...guide.LINK_MODELS.map(([model]) => model)]);
    expect([...covered].sort()).toEqual(Object.values(CRM_MODELS).sort());
  });

  it("purges every CRM model of the scope and leaves another scope untouched", async () => {
    const { world, guide } = await setup();
    const before = await guide.scopeRows("tenant-a");
    // Every model has rows of the scope, so the purge has something to do.
    for (const model of Object.values(CRM_MODELS)) {
      expect(before[model]?.length ?? 0, model).toBeGreaterThan(0);
    }
    const otherRows = await guide.scopeRows("tenant-b");
    const otherCounts = await counts(world, guide, "tenant-b");

    await guide.purgeScope("tenant-a");

    // Zero rows of the scope in every model: scoped models by scopeId, link
    // models by the ids of the rows that existed before.
    expect(Object.values(await counts(world, guide, "tenant-a")).every((n) => n === 0)).toBe(true);
    for (const [model, rows] of Object.entries(before)) {
      const ids = rows.map((row) => row.id);
      const left = await world.db.count({
        model,
        where: [{ field: "id", operator: "in", value: ids }],
      });
      expect(left, model).toBe(0);
    }
    const after = await guide.scopeRows("tenant-a");
    expect(Object.values(after).every((rows) => rows.length === 0)).toBe(true);

    // The other scope is unchanged, row for row.
    expect(await counts(world, guide, "tenant-b")).toEqual(otherCounts);
    const otherAfter = await guide.scopeRows("tenant-b");
    for (const model of Object.values(CRM_MODELS)) {
      expect((otherAfter[model] ?? []).map((row) => row.id).sort(), model).toEqual(
        (otherRows[model] ?? []).map((row) => row.id).sort(),
      );
    }

    // Repeating the purge is harmless.
    await guide.purgeScope("tenant-a");
    expect(await counts(world, guide, "tenant-b")).toEqual(otherCounts);
  });

  it("reads and purges every link of a record with more links than one page (AUD-015-D10)", async () => {
    const { world, guide } = await setup();
    const [tag] = await world.db.findMany<{ id: string }>({
      model: CRM_MODELS.tag,
      where: [{ field: "scopeId", value: "tenant-a" }],
      limit: 1,
    });
    // 600 more contacts of the scope, all with the one tag: one chunk of tag
    // ids matches 601 contactTag rows, more than the guide's page of 500
    // and Better Auth's default of 100.
    for (let i = 0; i < 600; i++) {
      const created = await world.db.create<{ id: string }>({
        model: CRM_MODELS.contact,
        data: {
          scopeId: "tenant-a",
          email: `bulk${i}@tenant-a.example`,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      await world.db.create({
        model: CRM_MODELS.contactTag,
        data: { contactId: created.id, tagId: tag?.id, createdAt: new Date() },
      });
    }
    const stored = await world.db.count({
      model: CRM_MODELS.contactTag,
      where: [{ field: "tagId", value: tag?.id as string }],
    });
    expect(stored).toBe(601);
    const rows = await guide.scopeRows("tenant-a");
    const links = rows[CRM_MODELS.contactTag] ?? [];
    expect(links.length).toBe(601);
    expect(new Set(links.map((row) => row.id)).size).toBe(601);
    expect(rows[CRM_MODELS.contact]?.length).toBe(601);

    await guide.purgeScope("tenant-a");
    expect(
      await world.db.count({
        model: CRM_MODELS.contactTag,
        where: [{ field: "tagId", value: tag?.id as string }],
      }),
    ).toBe(0);
    expect(Object.values(await guide.scopeRows("tenant-a")).every((r) => r.length === 0)).toBe(
      true,
    );
    // tenant-b keeps its one contact tag.
    expect((await guide.scopeRows("tenant-b"))[CRM_MODELS.contactTag]?.length).toBe(1);
  }, 120_000);

  it("reads the scope's rows before the purge, for returning them", async () => {
    const { guide } = await setup();
    const rows = await guide.scopeRows("tenant-a");
    const contacts = rows[CRM_MODELS.contact] as unknown as { email: string }[];
    // The erased contact is gone; the other one is there, with its own scope only.
    expect(contacts.map((c) => c.email)).toEqual(["p@tenant-a.example"]);
    for (const model of guide.SCOPED_MODELS) {
      for (const row of (rows[model] ?? []) as unknown as { scopeId: string }[]) {
        expect(row.scopeId, model).toBe("tenant-a");
      }
    }
    // Stored events are wrapped, and an erased event holds the marker.
    const outbox = rows[CRM_MODELS.outbox] as unknown as { payload: unknown }[];
    const decoded = outbox.map((row) => {
      const stored = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      return JSON.parse((stored as { json: string }).json) as { erased?: boolean };
    });
    expect(decoded.some((p) => p.erased === true)).toBe(true);
    // Link rows are found through the scope's records and are not repeated.
    const tags = rows[CRM_MODELS.contactTag] as { id: string }[];
    expect(new Set(tags.map((t) => t.id)).size).toBe(tags.length);
    expect(tags.length).toBe(1);
  });
});
