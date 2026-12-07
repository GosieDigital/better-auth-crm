import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { guideBlock, runGuideCode } from "../helpers/guide-code";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";
import { supportedOutbox } from "./outbox-mode";

/**
 * Independent audit probes for IMP-11, docs/guides/scope-purge.md
 * (50-audit-report.md §R24). The guide's block is run as written through
 * tests/helpers/guide-code.ts, with `auth` replaced where a probe needs to
 * intercept the adapter.
 */

const GUIDE = "docs/guides/scope-purge.md";

const full = (tenantOf: Map<string, string>, outbox: "transactional" | "best-effort") =>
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
const typed = () => betterAuth({ plugins: [full(new Map(), "transactional")] });
type Auth = ReturnType<typeof typed>;

type Guide = {
  scopeRows: (scopeId: string) => Promise<Record<string, { id: string }[]>>;
  purgeScope: (scopeId: string) => Promise<void>;
  checkScopeGone: (
    scopeId: string,
    before: Record<string, unknown[]>,
  ) => Promise<{ left: Record<string, string[]>; review: Record<string, string[]> }>;
};

type Adapter = Record<string, (...args: never[]) => Promise<unknown>>;
type Ctx = { adapter: Adapter; tables: Record<string, unknown> };

/** The guide's functions, with `auth.$context` returning `wrap(adapter)`. */
function guideWith(auth: unknown, wrap?: (adapter: Adapter) => Adapter): Guide {
  const real = auth as { $context: Promise<Ctx> };
  const fakeAuth = {
    get $context() {
      return real.$context.then((ctx) => ({
        adapter: wrap ? wrap(ctx.adapter) : ctx.adapter,
        tables: ctx.tables,
      }));
    },
  };
  return runGuideCode(
    guideBlock(GUIDE, "async function purgeScope"),
    { auth: fakeAuth, CRM_MODELS },
    ["scopeRows", "purgeScope", "checkScopeGone"],
  ) as Guide;
}

function intercept(
  adapter: Adapter,
  onDeleteMany: (input: { model: string }) => Promise<void> | void,
): Adapter {
  return new Proxy(adapter, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (key !== "deleteMany" || typeof value !== "function") return value;
      return async (input: { model: string }) => {
        await onDeleteMany(input);
        return (value as (i: unknown) => Promise<unknown>).call(target, input);
      };
    },
  });
}

describe.each(getTestKinds())("IMP-11 audit probes on %s", (kind) => {
  async function setup() {
    const tenantOf = new Map<string, string>();
    const world = await createCrmWorld<Auth>(kind, full(tenantOf, await supportedOutbox(kind)));
    const api = world.auth.api;
    async function tenant(email: string, scopeId: string) {
      const user = await world.signUp(email);
      tenantOf.set(user.id, scopeId);
      const headers = user.headers;
      const contact = await api.crmCreateContact({
        body: { email: `c@${scopeId}.example` },
        headers,
      });
      const tag = await api.crmCreateTag({ body: { name: "vip" }, headers });
      const deal = await api.crmCreateDeal({ body: { name: "D" }, headers });
      await api.crmAssignTag({
        body: { tagId: tag.id, entityType: "contact", entityId: contact.id },
        headers,
      });
      await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });
      return { headers, contact, tag, deal };
    }
    const a = await tenant("a@example.com", "tenant-a");
    const b = await tenant("b@example.com", "tenant-b");
    const allRows = async () => {
      const out: Record<string, string[]> = {};
      for (const model of Object.values(CRM_MODELS)) {
        const rows = await world.db.findMany<{ id: string }>({ model, limit: 100_000 });
        out[model] = rows.map((r) => r.id).sort();
      }
      return out;
    };
    return { world, api, a, b, allRows };
  }

  it("paging: 501 tagged contacts are purged, and scopeRows returns all 502 of their links (AUD-015-D10, inverted after IMP-11-R1)", async () => {
    const { world, api, a, b, allRows } = await setup();
    for (let i = 0; i < 501; i++) {
      const c = await world.db.create<{ id: string }>({
        model: CRM_MODELS.contact,
        data: {
          scopeId: "tenant-a",
          email: `bulk${i}@a.example`,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      await world.db.create({
        model: CRM_MODELS.contactTag,
        data: { contactId: c.id, tagId: a.tag.id, createdAt: new Date() },
      });
    }
    const bBefore = (await guideWith(world.auth).scopeRows("tenant-b")) as Record<
      string,
      { id: string }[]
    >;
    const guide = guideWith(world.auth);
    const before = await guide.scopeRows("tenant-a");
    // 502 contactTag rows of tenant-a are stored ...
    expect((await world.db.findMany({ model: CRM_MODELS.contactTag, limit: 100_000 })).length).toBe(
      503,
    );
    // ... and scopeRows returns all of them. Before IMP-11-R1 its link reads
    // passed no `limit`, so Better Auth's default (`defaultFindManyLimit`,
    // 100) cut each read (AUD-015-D10, OBSERVED 102 or 184); they now page.
    const returned = before[CRM_MODELS.contactTag]?.length ?? 0;
    console.log(`R24-OBSERVED ${kind}: scopeRows contactTag rows=${returned} of 502`);
    expect(returned).toBe(502);
    // The purge itself pages its id reads and deletes without a limit.
    await guide.purgeScope("tenant-a");
    const after = await guide.scopeRows("tenant-a");
    expect(Object.values(after).every((rows) => rows.length === 0)).toBe(true);
    // Every row left in the database belongs to tenant-b.
    const left = await allRows();
    const bAfter = await guideWith(world.auth).scopeRows("tenant-b");
    for (const model of Object.values(CRM_MODELS)) {
      expect(left[model], model).toEqual((bBefore[model] ?? []).map((r) => r.id).sort());
      expect((bAfter[model] ?? []).map((r) => r.id).sort(), model).toEqual(left[model]);
    }
    void api;
    void b;
  }, 120_000);

  it("a failure part-way leaves the scope purgeable: the rerun completes it", async () => {
    const { world, allRows } = await setup();
    const bBefore = await guideWith(world.auth).scopeRows("tenant-b");
    // First run: fails at the contact delete (after the links, deals and
    // the rest were deleted).
    const failing = guideWith(world.auth, (adapter) =>
      intercept(adapter, ({ model }) => {
        if (model === CRM_MODELS.contact) throw new Error("injected failure");
      }),
    );
    await expect(failing.purgeScope("tenant-a")).rejects.toThrow("injected failure");
    // Second failure: in the link phase, on the second link delete.
    let linkDeletes = 0;
    const failingLinks = guideWith(world.auth, (adapter) =>
      intercept(adapter, ({ model }) => {
        if (model === CRM_MODELS.dealContact && ++linkDeletes === 1)
          throw new Error("link failure");
      }),
    );
    await expect(failingLinks.purgeScope("tenant-a")).rejects.toThrow("link failure");
    const guide = guideWith(world.auth);
    await guide.purgeScope("tenant-a");
    const after = await guide.scopeRows("tenant-a");
    expect(Object.values(after).every((rows) => rows.length === 0)).toBe(true);
    const left = await allRows();
    for (const model of Object.values(CRM_MODELS)) {
      expect(left[model], model).toEqual((bBefore[model] ?? []).map((r) => r.id).sort());
    }
  });

  it("a link written during the purge, after the link phase (OBSERVED per adapter)", async () => {
    const { world, a, allRows } = await setup();
    // Simulates the write the guide's step 1 tells you to stop: a tag
    // assignment of a scope contact lands after the link phase, before the
    // contact and tag are deleted.
    const tag2 = await world.db.create<{ id: string }>({
      model: CRM_MODELS.tag,
      data: {
        scopeId: "tenant-a",
        name: "late",
        slug: "late",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    // Anchored on the first delete of a scoped model (R46): since IMP-21 the
    // guide deletes scoped rows only by the ids it read, so the first such
    // delete is the first one after the link phase, whichever model it is.
    const linkModels = new Set<string>([
      CRM_MODELS.contactTag,
      CRM_MODELS.companyTag,
      CRM_MODELS.dealTag,
      CRM_MODELS.dealContact,
      CRM_MODELS.activityRecordTag,
    ]);
    const before = await guideWith(world.auth).scopeRows("tenant-a");
    let injected = false;
    const guide = guideWith(world.auth, (adapter) =>
      intercept(adapter, async ({ model }) => {
        if (!linkModels.has(model) && !injected) {
          injected = true;
          await world.db.create({
            model: CRM_MODELS.contactTag,
            data: { contactId: a.contact.id, tagId: tag2.id, createdAt: new Date() },
          });
        }
      }),
    );
    await guide.purgeScope("tenant-a");
    expect(injected).toBe(true);
    const { left } = await guideWith(world.auth).checkScopeGone("tenant-a", before);
    const checkEmpty = Object.values(left).every((ids) => ids.length === 0);
    const orphans = (await allRows())[CRM_MODELS.contactTag]?.filter((id) => id !== undefined);
    const orphan = await world.db.findMany<{ id: string }>({
      model: CRM_MODELS.contactTag,
      where: [{ field: "tagId", value: tag2.id }],
    });
    console.log(
      `R24-OBSERVED ${kind}: step-4 check empty=${checkEmpty}; orphan link rows left=${orphan.length}; contactTag rows total=${orphans?.length}`,
    );
    // The guide states (step 4) that the check cannot show a link written
    // during the purge: `left` is empty while the late link row remains.
    expect(checkEmpty).toBe(true);
    // OBSERVED (R46): on SQLite and PostgreSQL the database's foreign-key
    // cascade deletes the late link with its contact; elsewhere it remains.
    expect(orphan.length).toBe(kind === "sqlite" || kind === "postgres" ? 0 : 1);
  });

  it("modules disabled: the purge skips their models and completes", async () => {
    const tenantOf = new Map<string, string>();
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        tags: true,
        authorize: () => true,
        scope: { resolve: ({ session }) => tenantOf.get(session.user.id) ?? null },
      }) as never,
    );
    for (const s of ["tenant-a", "tenant-b"]) {
      const user = await world.signUp(`${s}@example.com`);
      tenantOf.set(user.id, s);
      const c = await world.auth.api.crmCreateContact({
        body: { email: `x@${s}.example` },
        headers: user.headers,
      });
      const t = await world.auth.api.crmCreateTag({ body: { name: "t" }, headers: user.headers });
      await world.auth.api.crmAssignTag({
        body: { tagId: t.id, entityType: "contact", entityId: c.id },
        headers: user.headers,
      });
    }
    const guide = guideWith(world.auth);
    const before = await guide.scopeRows("tenant-a");
    expect(Object.keys(before).sort()).toEqual(
      [
        CRM_MODELS.company,
        CRM_MODELS.contact,
        CRM_MODELS.tag,
        CRM_MODELS.contactTag,
        CRM_MODELS.companyTag,
        CRM_MODELS.activity,
      ]
        .filter((m) => m in before)
        .sort(),
    );
    expect(before[CRM_MODELS.contactTag]?.length).toBe(1);
    await guide.purgeScope("tenant-a");
    expect(Object.values(await guide.scopeRows("tenant-a")).every((r) => r.length === 0)).toBe(
      true,
    );
    expect((await guide.scopeRows("tenant-b"))[CRM_MODELS.contactTag]?.length).toBe(1);
    console.log(
      `R24-OBSERVED ${kind}: minimal config models=${Object.keys(before).sort().join(",")}`,
    );
  });

  it("privacy.md §4 recipientsAfterErasure: more than 100 deliveries in a chunk are all found (AUD-015-D10, inverted after IMP-09-F2)", async () => {
    const { world, api, a } = await setup();
    for (const n of [1, 2]) {
      await api.crmCreateWebhook({
        body: { url: `https://h${n}.example.com/in`, events: ["*"] },
        headers: a.headers,
      });
    }
    for (let i = 0; i < 60; i++) {
      await api.crmUpdateContact({
        body: { contactId: a.contact.id, firstName: `N${i}` },
        headers: a.headers,
      });
    }
    for (let i = 0; i < 6; i++) await api.crmDispatchWebhooks({ body: {} });
    await api.crmEraseContact({ body: { scopeId: "tenant-a", contactId: a.contact.id } });
    const { recipientsAfterErasure } = runGuideCode(
      guideBlock("docs/guides/privacy.md", "function recipientsAfterErasure"),
      { auth: world.auth, CRM_MODELS },
      ["recipientsAfterErasure"],
    ) as { recipientsAfterErasure: (s: string, c: string) => Promise<unknown[]> };
    const found = await recipientsAfterErasure("tenant-a", a.contact.id);
    // The stored truth: every delivery row of tenant-a (all of its events
    // are about this contact, except the webhook and tag rows' none).
    const truth = await world.db.count({
      model: CRM_MODELS.webhookDelivery,
      where: [{ field: "scopeId", value: "tenant-a" }],
    });
    console.log(
      `R24-OBSERVED ${kind}: recipientsAfterErasure=${found.length}; delivery rows=${truth}`,
    );
    expect(truth).toBeGreaterThan(100);
    // Before IMP-09-F2 the delivery read passed no `limit` and returned 100.
    expect(found.length).toBe(truth);
  }, 120_000);
});
