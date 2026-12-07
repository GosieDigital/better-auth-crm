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
 *
 * IMP-21 (AUD-015-D25, Legal §40 R-40-M1..M3): scopes whose ids differ only
 * in case or accents. MySQL's default collation compares them as equal, the
 * other adapters do not; the recipe compares exactly, stops at a row of
 * another scope before any delete, and its step-4 check reads without the
 * database's scope filter.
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
  checkScopeGone: (
    scopeId: string,
    before: Record<string, unknown[]>,
  ) => Promise<{ left: Record<string, string[]>; review: Record<string, string[]> }>;
};

type Adapter = Record<string, (...args: never[]) => Promise<unknown>>;

/** The case and accent variants of "tenant-a" used below. */
const CASE_VARIANT = "Tenant-A";
const ACCENT_VARIANT = "tenant-á";

describe.each(getTestKinds())("scope purge guide on %s", (kind) => {
  /** The guide's functions, with `auth.$context` returning `wrap(adapter)`. */
  function guideFor(auth: unknown, wrap?: (adapter: Adapter) => Adapter, page?: number): Guide {
    const real = auth as { $context: Promise<{ adapter: Adapter; tables: unknown }> };
    const viewed = wrap
      ? {
          get $context() {
            return real.$context.then((ctx) => ({ ...ctx, adapter: wrap(ctx.adapter) }));
          },
        }
      : auth;
    return runGuideCode(
      page === undefined
        ? guideBlock(GUIDE, "async function purgeScope")
        : guideBlock(GUIDE, "async function purgeScope").replace(
            "const PAGE = 500;",
            `const PAGE = ${page};`,
          ),
      { auth: viewed, CRM_MODELS },
      ["SCOPED_MODELS", "LINK_MODELS", "scopeRows", "purgeScope", "checkScopeGone"],
    ) as Guide;
  }

  /**
   * `variants`: also populates the case and accent variants of "tenant-a"
   * (their tag name and attribute key differ, because MySQL's default
   * collation would refuse the same ones across these scopes).
   */
  async function setup(variants = false) {
    const tenantOf = new Map<string, string>();
    const world = await createCrmWorld<Auth>(kind, plugin(tenantOf, await outboxFor(kind)));
    const api = world.auth.api;
    const guide = guideFor(world.auth);

    /** One row in every CRM model of `scopeId`. */
    async function populate(email: string, scopeId: string, n = "") {
      const domain = n ? `variant${n}` : scopeId;
      const user = await world.signUp(email);
      tenantOf.set(user.id, scopeId);
      const headers = user.headers;
      await api.crmCreateWebhook({
        body: { url: "https://hooks.example.com/in", events: ["*"] },
        headers,
      });
      await api.crmCreateAttribute({
        body: { entityType: "contact", key: `tier${n}`, label: "Tier", type: "string" },
        headers,
      });
      const company = await api.crmCreateCompany({ body: { name: `Co ${scopeId}` }, headers });
      const contact = await api.crmCreateContact({
        body: {
          email: `p@${domain}.example`,
          companyId: company.id,
          attributes: { [`tier${n}`]: "a" },
        },
        headers,
      });
      const erased = await api.crmCreateContact({
        body: { email: `e@${domain}.example` },
        headers,
      });
      const deal = await api.crmCreateDeal({ body: { name: "D", companyId: company.id }, headers });
      await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });
      const record = await api.crmCreateActivity({
        body: { type: "call", title: "Call", contactId: contact.id },
        headers,
      });
      await api.crmCreateNote({ body: { contactId: contact.id, content: "Note" }, headers });
      const tag = await api.crmCreateTag({ body: { name: `vip${n}` }, headers });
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
          filter: { field: `attributes.tier${n}`, op: "eq", value: "a" },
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
    if (variants) {
      await populate("c@example.com", CASE_VARIANT, "2");
      await populate("d@example.com", ACCENT_VARIANT, "3");
    }
    return { world, guide };
  }

  /** Every row of every CRM model, by id, read without any filter. */
  async function snapshot(world: Awaited<ReturnType<typeof setup>>["world"]) {
    const result: Record<string, string[]> = {};
    for (const model of Object.values(CRM_MODELS)) {
      const ids: string[] = [];
      for (let offset = 0; ; offset += 500) {
        const rows = await world.db.findMany<{ id: string }>({
          model,
          sortBy: { field: "id", direction: "asc" },
          limit: 500,
          offset,
        });
        ids.push(...rows.map((row) => row.id));
        if (rows.length < 500) break;
      }
      result[model] = ids.sort();
    }
    return result;
  }

  /** Whether the database's `scopeId` filter also returns case variants. */
  async function comparesLoosely(world: Awaited<ReturnType<typeof setup>>["world"]) {
    const rows = await world.db.findMany<{ scopeId: string }>({
      model: CRM_MODELS.contact,
      where: [{ field: "scopeId", value: "tenant-a" }],
      limit: 100,
    });
    return rows.some((row) => row.scopeId !== "tenant-a");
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

    // The step-4 check: nothing left, nothing to review.
    expect(await guide.checkScopeGone("tenant-a", before)).toEqual({ left: {}, review: {} });

    // Repeating the purge is harmless.
    await guide.purgeScope("tenant-a");
    expect(await counts(world, guide, "tenant-b")).toEqual(otherCounts);
  });

  it("never reads or deletes the rows of a scope whose id differs only in case or accents", async () => {
    const { world, guide } = await setup(true);
    const loose = await comparesLoosely(world);
    // MySQL's default collation (utf8mb4_0900_ai_ci) is the only loose one.
    expect(loose).toBe(kind === "mysql");
    const all = await snapshot(world);

    if (loose) {
      // The recipe meets the variants' rows and stops: it returns nothing,
      // and the purge deletes nothing at all, of any scope.
      await expect(guide.scopeRows("tenant-a")).rejects.toThrow(/row of another scope/);
      await expect(guide.purgeScope("tenant-a")).rejects.toThrow(/row of another scope/);
      expect(await snapshot(world)).toEqual(all);
      // The step-4 check does not count the variants' rows as the scope's.
      const check = await guide.checkScopeGone("tenant-a", {});
      expect(check.left[CRM_MODELS.contact]?.length).toBe(1);
      expect(check.review[CRM_MODELS.contact]?.length).toBe(2);
      return;
    }
    const before = await guide.scopeRows("tenant-a");
    for (const model of guide.SCOPED_MODELS) {
      for (const row of (before[model] ?? []) as unknown as { scopeId: string }[]) {
        expect(row.scopeId, model).toBe("tenant-a");
      }
    }
    await guide.purgeScope("tenant-a");
    // Exactly the rows read for tenant-a are gone; every other row is there.
    const purged = new Set(Object.values(before).flatMap((rows) => rows.map((row) => row.id)));
    const after = await snapshot(world);
    for (const model of Object.values(CRM_MODELS)) {
      expect(after[model], model).toEqual((all[model] ?? []).filter((id) => !purged.has(id)));
    }
    const check = await guide.checkScopeGone("tenant-a", before);
    expect(check.left).toEqual({});
    // The variants are listed for review, not as the scope's own rows.
    expect(check.review[CRM_MODELS.contact]?.length).toBe(2);
    for (const variant of [CASE_VARIANT, ACCENT_VARIANT]) {
      const rows = await guide.scopeRows(variant);
      expect(rows[CRM_MODELS.contact]?.length, variant).toBe(1);
    }
  }, 120_000);

  it("stops before any delete when the database returns a row of another scope", async () => {
    const { world } = await setup();
    const all = await snapshot(world);
    let deletes = 0;
    // An adapter that compares loosely: the contact query also returns a row
    // of another scope.
    const guide = guideFor(
      world.auth,
      (adapter) =>
        new Proxy(adapter, {
          get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver) as (...args: unknown[]) => unknown;
            if (key === "deleteMany") {
              return async (...args: unknown[]) => {
                deletes++;
                return value.apply(target, args);
              };
            }
            if (key !== "findMany") return value;
            return async (input: { model: string; where?: { field: string }[] }) => {
              const rows = (await value.call(target, input)) as Record<string, unknown>[];
              const scoped = input.where?.some((clause) => clause.field === "scopeId");
              if (input.model !== CRM_MODELS.contact || !scoped) return rows;
              return [...rows, { ...rows[0], id: "zz-foreign", scopeId: "other-customer" }];
            };
          },
        }),
    );
    for (const run of [() => guide.purgeScope("tenant-a"), () => guide.scopeRows("tenant-a")]) {
      const error = await run().then(
        () => undefined,
        (e: Error) => e,
      );
      expect(error?.message).toMatch(/row of another scope \(crmContact\)/);
      expect(error?.message).toMatch(/deleted nothing and returned nothing/);
      expect(error?.message).toMatch(/may already have read or deleted another customer's rows/);
      expect(error?.message).toMatch(/consider whether that customer must be informed/);
      // No scope id in the message.
      expect(error?.message).not.toMatch(/tenant-a|other-customer/);
    }
    expect(deletes).toBe(0);
    expect(await snapshot(world)).toEqual(all);
  });

  it("stops before any delete when an id of another scope differs only in case", async () => {
    const { world } = await setup();
    const all = await snapshot(world);
    let deletes = 0;
    // An adapter that compares ids loosely: a query by a list of ids also
    // returns a row of another scope whose id differs only in case.
    const swap = (id: string) =>
      id.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
    for (const target of [
      { model: CRM_MODELS.contactTag, field: "contactId" },
      { model: CRM_MODELS.contact, field: "id" },
    ]) {
      const guide = guideFor(
        world.auth,
        (adapter) =>
          new Proxy(adapter, {
            get(on, key, receiver) {
              const value = Reflect.get(on, key, receiver) as (...args: unknown[]) => unknown;
              if (key === "deleteMany") {
                return async (...args: unknown[]) => {
                  deletes++;
                  return value.apply(on, args);
                };
              }
              if (key !== "findMany") return value;
              return async (input: {
                model: string;
                where?: { field: string; operator?: string; value: unknown }[];
              }) => {
                const rows = (await value.call(on, input)) as Record<string, unknown>[];
                const clause = input.where?.find(
                  (c) => c.field === target.field && c.operator === "in",
                );
                if (input.model !== target.model || !clause || rows.length === 0) return rows;
                const first = String((clause.value as string[])[0]);
                return [
                  ...rows,
                  { ...rows[0], id: `zz-${swap(first)}`, [target.field]: swap(first) },
                ];
              };
            },
          }),
      );
      const error = await guide.purgeScope("tenant-a").then(
        () => undefined,
        (e: Error) => e,
      );
      expect(error?.message, target.model).toMatch(
        new RegExp(`row of another scope \\(${target.model}\\)`),
      );
      expect(error?.message).toMatch(/deleted nothing and returned nothing/);
      if (target.field !== "id") {
        await expect(guide.scopeRows("tenant-a")).rejects.toThrow(/row of another scope/);
      }
    }
    expect(deletes).toBe(0);
    expect(await snapshot(world)).toEqual(all);
  });

  it("never deletes a row of another scope whose id differs only in case", async () => {
    const { world, guide } = await setup();
    const [tagA] = await world.db.findMany<{ id: string }>({
      model: CRM_MODELS.tag,
      where: [{ field: "scopeId", value: "tenant-a" }],
      limit: 1,
    });
    const [contactB] = await world.db.findMany<{ id: string }>({
      model: CRM_MODELS.contact,
      where: [{ field: "scopeId", value: "tenant-b" }],
      limit: 1,
    });
    const twinId = (tagA?.id ?? "").replace(/[a-z]/gi, (c) =>
      c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(),
    );
    expect(twinId).not.toBe(tagA?.id);
    // A tag of tenant-b whose id differs from tenant-a's tag only in case,
    // and a link of it.
    const twin = () =>
      world.db.create({
        model: CRM_MODELS.tag,
        data: {
          id: twinId,
          scopeId: "tenant-b",
          name: "twin",
          slug: "twin",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        forceAllowId: true,
      });
    if (kind === "mysql" || kind === "mongodb") {
      // MySQL's default collation compares ids loosely too, and MongoDB
      // stores ids as ObjectIds (hex, so case does not matter): the primary
      // key refuses an id that differs from a stored one only in case. Such
      // ids cannot both exist in one table.
      const all = await snapshot(world);
      await expect(twin()).rejects.toThrow(/Duplicate entry|duplicate key/);
      expect(await snapshot(world)).toEqual(all);
      return;
    }
    await twin();
    await world.db.create({
      model: CRM_MODELS.contactTag,
      data: { contactId: contactB?.id, tagId: twinId, createdAt: new Date() },
    });
    const before = await guide.scopeRows("tenant-a");
    await guide.purgeScope("tenant-a");
    expect((await guide.checkScopeGone("tenant-a", before)).left).toEqual({});
    // The twin tag and its link are still there.
    const links = await world.db.findMany<{ id: string; tagId: string }>({
      model: CRM_MODELS.contactTag,
      where: [{ field: "contactId", value: contactB?.id ?? "" }],
      limit: 100,
    });
    expect(links.some((link) => link.tagId === twinId)).toBe(true);
    expect(
      (await world.db.findMany<{ id: string }>({ model: CRM_MODELS.tag, limit: 100 })).some(
        (tag) => tag.id === twinId,
      ),
    ).toBe(true);
  }, 120_000);

  it("the step-4 check reads without the scope filter", async () => {
    const { world, guide } = await setup();
    const before = await guide.scopeRows("tenant-a");
    await guide.purgeScope("tenant-a");
    const tag = (scopeId: string, slug: string) =>
      world.db.create<{ id: string }>({
        model: CRM_MODELS.tag,
        data: { scopeId, name: slug, slug, createdAt: new Date(), updatedAt: new Date() },
      });
    // A row of the scope written after the purge, a row of a case variant,
    // and a row stored under a 191-character prefix of a longer scope id
    // (what MySQL without strict mode stores for it).
    const remaining = await tag("tenant-a", "late");
    const variant = await tag(CASE_VARIANT, "other");
    const long = `${"s".repeat(191)}${"t".repeat(9)}`;
    const cut = await tag(long.slice(0, 191), "cut");

    const check = await guide.checkScopeGone("tenant-a", before);
    expect(check.left).toEqual({ [CRM_MODELS.tag]: [remaining.id] });
    expect(check.review).toEqual({ [CRM_MODELS.tag]: [variant.id] });
    const longCheck = await guide.checkScopeGone(long, {});
    expect(longCheck.left).toEqual({});
    expect(longCheck.review).toEqual({ [CRM_MODELS.tag]: [cut.id] });
    // tenant-b is neither left nor under review.
    expect((await guide.checkScopeGone("tenant-b", {})).review).toEqual({});
  });

  it("the step-4 check finds a remaining row when another scope deletes during the check", async () => {
    const { world } = await setup();
    const tag = (scopeId: string, n: number, id?: string) =>
      world.db.create<{ id: string }>({
        model: CRM_MODELS.tag,
        data: {
          ...(id === undefined ? {} : { id }),
          scopeId,
          name: `k${n}`,
          slug: `k${n}`,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        ...(id === undefined ? {} : { forceAllowId: true }),
      });
    let order: string[];
    if (kind === "memory") {
      // Better Auth's memory adapter sorts with localeCompare but compares
      // `gt` by code units, so for mixed-case ids its keyset order does not
      // hold. Ids that sort first: "000a", "000b", then "000C" (after "000b"
      // for localeCompare, before it by code units).
      for (const [n, id] of ["000a", "000b", "000C"].entries()) await tag("tenant-b", n, id);
      order = ["000a", "000b", "000C"];
    } else {
      // Ids as the database generates them, in the order it returns them.
      for (let n = 0; n < 2; n++) await tag("tenant-b", n);
      const rows = await world.db.findMany<{ id: string }>({
        model: CRM_MODELS.tag,
        sortBy: { field: "id", direction: "asc" },
        limit: 100,
      });
      order = rows.map((row) => row.id);
      if (kind !== "mongodb") {
        // Generated ids mix upper and lower case (MongoDB's are lower-case hex).
        expect(order.join("")).toMatch(/[A-Z]/);
        expect(order.join("")).toMatch(/[a-z]/);
      }
    }
    expect(order.length).toBeGreaterThanOrEqual(3);
    const [first, second, third] = order as [string, string, string];
    // The first two rows belong to other scopes; the third is the one row of
    // the purged scope, and remains.
    for (const [n, id] of [first, second].entries()) {
      await world.db.update({
        model: CRM_MODELS.tag,
        where: [{ field: "id", value: id }],
        update: { scopeId: `other${n}` },
      });
    }
    await world.db.update({
      model: CRM_MODELS.tag,
      where: [{ field: "id", value: third }],
      update: { scopeId: "purged" },
    });

    // Pages of two rows. After the first page of tags, the other scope deletes
    // its first tag: with offset paging, the remaining row would move from the
    // third place to the second and be skipped.
    const firstPage: string[] = [];
    const guide = guideFor(
      world.auth,
      (adapter) =>
        new Proxy(adapter, {
          get(on, key, receiver) {
            const value = Reflect.get(on, key, receiver) as (...args: unknown[]) => unknown;
            if (key !== "findMany") return value;
            return async (input: { model: string }) => {
              const rows = (await value.call(on, input)) as { id: string }[];
              if (input.model === CRM_MODELS.tag && firstPage.length === 0) {
                firstPage.push(...rows.map((row) => row.id));
                await world.db.delete({
                  model: CRM_MODELS.tag,
                  where: [{ field: "id", value: first }],
                });
              }
              return rows;
            };
          },
        }),
      2,
    );
    const check = await guide.checkScopeGone("purged", {});
    // The precondition: the deleted row was read on page 1, the remaining row
    // comes after the page boundary.
    expect(firstPage).toEqual([first, second]);
    if (kind === "memory") {
      // OBSERVED, a known limitation stated in the guide: on the memory
      // adapter the check skips the remaining row.
      expect(check.left[CRM_MODELS.tag]).toBeUndefined();
      return;
    }
    expect(check.left[CRM_MODELS.tag]).toEqual([third]);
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
