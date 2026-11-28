import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { beforeAll, describe, expect, it } from "vitest";
import { CRM_ERROR_CODES, CRM_MODELS, type CrmAuthorize, crm } from "../../src";
import { createCrmTestInstance, getTestKinds, type TestKind } from "../helpers/test-instance";

/**
 * Deterministic pagination (B-04): walking a list page by page returns every
 * record exactly once, in the endpoint's documented order, even when many
 * records share the sort value. Exercised through the public list endpoints
 * on every configured database (SQLite by default; PostgreSQL in CI, where
 * the offset cursor used to repeat one tied row and skip another) and on the
 * memory adapter.
 */

const ADMIN = "admin@corp.example";
const REP = "rep@corp.example";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;

/** Admin: everything. Rep: lists restricted to own records (ADR 0025 list constraint). */
const policy: CrmAuthorize = ({ action, session, entity }) => {
  if (session.user.email === ADMIN) return true;
  if (action.startsWith("tag:")) return true;
  if (action.endsWith(":list")) return { where: { ownerUserId: session.user.id } };
  return entity?.ownerUserId === session.user.id;
};

const config = {
  companies: true,
  deals: true,
  activities: true,
  tags: true,
  lifecycle,
  authorize: policy,
} as const;

type Api = ReturnType<typeof makeApi>;
function makeApi() {
  return betterAuth({ plugins: [crm(config)] }).api;
}
type User = { id: string; headers: Headers };
interface World {
  api: Api;
  db: DBAdapter;
  user: (email: string) => Promise<User>;
}

async function signUp(
  auth: { api: { signUpEmail: (input: never) => Promise<unknown> } },
  email: string,
): Promise<User> {
  const response = (await auth.api.signUpEmail({
    body: { email, password: "password1234", name: email },
    asResponse: true,
  } as never)) as Response;
  const body = (await response.clone().json()) as { user: { id: string } };
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { id: body.user.id, headers: new Headers({ cookie }) };
}

async function world(kind: TestKind): Promise<World> {
  if (kind !== "memory") {
    const { auth } = await createCrmTestInstance(kind, { plugins: [crm(config)] });
    return {
      api: auth.api as unknown as Api,
      db: (await auth.$context).adapter as unknown as DBAdapter,
      user: (email) => signUp(auth as never, email),
    };
  }
  const tables: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  for (const table of Object.keys(crm(config).schema)) tables[table] = [];
  const auth = betterAuth({
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    plugins: [crm(config)],
  });
  return {
    api: auth.api as unknown as Api,
    db: (await auth.$context).adapter as unknown as DBAdapter,
    user: (email) => signUp(auth as never, email),
  };
}

type Page<T> = { items: T[]; nextCursor: string | null };
type Fetch<T> = (query: { limit: number; cursor?: string }) => Promise<Page<T>>;

/** Walks every page; asserts full pages until the last, and a null cursor only on the last. */
async function walk<T>(fetch: Fetch<T>, limit: number): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  // 100 rows at most per list and pages of at least 1: more requests mean a broken cursor.
  for (let request = 0; request <= 100; request++) {
    const page = await fetch(cursor === undefined ? { limit } : { limit, cursor });
    all.push(...page.items);
    if (page.nextCursor === null) {
      expect(page.items.length).toBeLessThanOrEqual(limit);
      return all;
    }
    expect(page.items).toHaveLength(limit);
    cursor = page.nextCursor;
  }
  throw new Error("pagination did not terminate");
}

/** Every expected id exactly once: no duplicates, nothing skipped, nothing extra. */
function expectEachOnce(actual: readonly string[], expected: readonly string[]) {
  const duplicates = actual.filter((id, index) => actual.indexOf(id) !== index);
  expect(duplicates, "duplicated across pages").toEqual([]);
  expect([...actual].sort(), "missing or extra records").toEqual([...expected].sort());
}

/** The primary sort value never goes backwards. */
function expectSorted(values: readonly Date[], direction: "asc" | "desc") {
  for (let index = 1; index < values.length; index++) {
    const previous = values[index - 1] as Date;
    const current = values[index] as Date;
    if (direction === "desc") expect(current.getTime()).toBeLessThanOrEqual(previous.getTime());
    else expect(current.getTime()).toBeGreaterThanOrEqual(previous.getTime());
  }
}

const T0 = Date.UTC(2026, 0, 1);
/**
 * 40 sort values in groups that straddle the boundaries of pages of 3, 7
 * and 10: 17 rows tied, 1 alone, 15 tied, 7 tied — and one value shared by
 * all 40 (the case measured on PostgreSQL).
 */
const SPREAD = [17, 1, 15, 7].flatMap((size, group) =>
  Array.from({ length: size }, () => new Date(T0 + group * 60_000)),
);
const ALL_TIED = Array.from({ length: 40 }, () => new Date(T0));
const PAGE_SIZES = [1, 3, 7, 10, 40, 100];

/** Overwrites a timestamp column directly: the API never lets a client set `createdAt`. */
async function setTimestamps(
  db: DBAdapter,
  model: string,
  field: string,
  ids: readonly string[],
  values: readonly Date[],
) {
  for (const [index, id] of ids.entries()) {
    await db.update({
      model,
      where: [{ field: "id", value: id }],
      update: { [field]: values[index] },
    });
  }
}

describe.each(getTestKinds())("deterministic pagination (%s)", (kind) => {
  let w: World;
  let admin: User;
  let rep: User;

  beforeAll(async () => {
    w = await world(kind);
    admin = await w.user(ADMIN);
    rep = await w.user(REP);
  });

  describe("contacts (createdAt desc)", () => {
    const ids: string[] = [];
    beforeAll(async () => {
      for (let index = 0; index < 40; index++) {
        const contact = await w.api.crmCreateContact({
          body: { firstName: `c${index}`, ownerUserId: index % 2 ? rep.id : admin.id },
          headers: admin.headers,
        });
        ids.push(contact.id);
      }
    });

    it.each(PAGE_SIZES)("all 40 tied, pages of %i: each contact once", async (limit) => {
      await setTimestamps(w.db, CRM_MODELS.contact, "createdAt", ids, ALL_TIED);
      const fetch: Fetch<{ id: string }> = (query) =>
        w.api.crmListContacts({ query, headers: admin.headers });
      const first = await walk(fetch, limit);
      expectEachOnce(
        first.map((contact) => contact.id),
        ids,
      );
      // Deterministic: the same walk returns the same order.
      expect((await walk(fetch, limit)).map((contact) => contact.id)).toEqual(
        first.map((contact) => contact.id),
      );
    });

    it.each([3, 7, 10])("tie groups across page boundaries, pages of %i", async (limit) => {
      await setTimestamps(w.db, CRM_MODELS.contact, "createdAt", ids, SPREAD);
      const all = await walk(
        (query) => w.api.crmListContacts({ query, headers: admin.headers }),
        limit,
      );
      expectEachOnce(
        all.map((contact) => contact.id),
        ids,
      );
      expectSorted(
        all.map((contact) => new Date(contact.createdAt)),
        "desc",
      );
    });

    it("with an explicit filter, pages only the matching records, each once", async () => {
      await setTimestamps(w.db, CRM_MODELS.contact, "createdAt", ids, ALL_TIED);
      const all = await walk(
        (query) =>
          w.api.crmListContacts({
            query: { ...query, ownerUserId: rep.id },
            headers: admin.headers,
          }),
        3,
      );
      expectEachOnce(
        all.map((contact) => contact.id),
        ids.filter((_, index) => index % 2),
      );
    });

    it("with a policy list constraint, pages only visible records, each once", async () => {
      await setTimestamps(w.db, CRM_MODELS.contact, "createdAt", ids, ALL_TIED);
      const all = await walk((query) => w.api.crmListContacts({ query, headers: rep.headers }), 7);
      expectEachOnce(
        all.map((contact) => contact.id),
        ids.filter((_, index) => index % 2),
      );
    });

    it("a record created between page requests neither repeats nor skips existing ones", async () => {
      await setTimestamps(w.db, CRM_MODELS.contact, "createdAt", ids, SPREAD);
      const seen: string[] = [];
      let cursor: string | undefined;
      const created: string[] = [];
      do {
        const page = await w.api.crmListContacts({
          query: cursor === undefined ? { limit: 7 } : { limit: 7, cursor },
          headers: admin.headers,
        });
        seen.push(...page.items.map((contact) => contact.id));
        cursor = page.nextCursor ?? undefined;
        // Newest first: a new contact sorts before every existing one.
        const extra = await w.api.crmCreateContact({
          body: { firstName: "late" },
          headers: admin.headers,
        });
        created.push(extra.id);
      } while (cursor !== undefined);
      expectEachOnce(
        seen.filter((id) => !created.includes(id)),
        ids,
      );
      expect(seen.filter((id) => created.includes(id))).toEqual([]);
      for (const id of created)
        await w.api.crmDeleteContact({ body: { contactId: id }, headers: admin.headers });
    });
  });

  describe("companies and deals (createdAt desc)", () => {
    it.each([3, 7])("companies, all tied, pages of %i", async (limit) => {
      const ids: string[] = [];
      for (let index = 0; index < 20; index++) {
        ids.push(
          (
            await w.api.crmCreateCompany({
              body: { name: `co${limit}-${index}` },
              headers: admin.headers,
            })
          ).id,
        );
      }
      await setTimestamps(w.db, CRM_MODELS.company, "createdAt", ids, ALL_TIED);
      const all = await walk(
        (query) => w.api.crmListCompanies({ query, headers: admin.headers }),
        limit,
      );
      expectEachOnce(
        all.map((company) => company.id).filter((id) => ids.includes(id)),
        ids,
      );
      expect(all.map((company) => company.id)).toHaveLength(new Set(all.map((c) => c.id)).size);
    });

    it("deals with stage and createdAfter filters, ties across pages", async () => {
      const won: string[] = [];
      const all: string[] = [];
      for (let index = 0; index < 30; index++) {
        const deal = await w.api.crmCreateDeal({
          body: { name: `d${index}`, ...(index % 3 === 0 ? { stage: "won" } : {}) },
          headers: admin.headers,
        });
        all.push(deal.id);
        if (index % 3 === 0) won.push(deal.id);
      }
      await setTimestamps(w.db, CRM_MODELS.deal, "createdAt", all, SPREAD);
      for (const limit of [1, 3, 4]) {
        const page = await walk(
          (query) =>
            w.api.crmListDeals({
              query: { ...query, stage: "won", createdAfter: new Date(T0).toISOString() },
              headers: admin.headers,
            }),
          limit,
        );
        expectEachOnce(
          page.map((deal) => deal.id),
          won,
        );
        expect(page.every((deal) => deal.stage === "won")).toBe(true);
        expectSorted(
          page.map((deal) => new Date(deal.createdAt)),
          "desc",
        );
      }
    });
  });

  describe("activities (occurredAt / createdAt, both directions)", () => {
    const calls: string[] = [];
    const all: string[] = [];
    beforeAll(async () => {
      const contact = await w.api.crmCreateContact({
        body: { firstName: "act" },
        headers: admin.headers,
      });
      // Client-supplied `occurredAt`: ties come straight from the public API.
      for (const [index, occurredAt] of SPREAD.entries()) {
        const activity = await w.api.crmCreateActivity({
          body: {
            type: index % 4 === 0 ? "meeting" : "call",
            title: `a${index}`,
            contactId: contact.id,
            occurredAt: occurredAt.toISOString(),
          },
          headers: admin.headers,
        });
        all.push(activity.id);
        if (index % 4 !== 0) calls.push(activity.id);
      }
    });

    it.each([
      ["occurredAt", "asc"],
      ["occurredAt", "desc"],
      ["createdAt", "asc"],
      ["createdAt", "desc"],
    ] as const)("sortBy %s %s, pages of 3, 7 and 10", async (sortBy, sortDirection) => {
      if (sortBy === "createdAt") {
        await setTimestamps(w.db, CRM_MODELS.activityRecord, "createdAt", all, ALL_TIED);
      }
      for (const limit of [3, 7, 10]) {
        const page = await walk(
          (query) =>
            w.api.crmListActivities({
              query: { ...query, sortBy, sortDirection },
              headers: admin.headers,
            }),
          limit,
        );
        expectEachOnce(
          page.map((activity) => activity.id),
          all,
        );
        expectSorted(
          page.map((activity) => new Date(activity[sortBy])),
          sortDirection,
        );
      }
    });

    it("with the type filter and an occurredAt range", async () => {
      const page = await walk(
        (query) =>
          w.api.crmListActivities({
            query: {
              ...query,
              type: "call",
              sortBy: "occurredAt",
              sortDirection: "asc",
              occurredBefore: new Date(T0 + 3 * 60_000).toISOString(),
            },
            headers: admin.headers,
          }),
        4,
      );
      // The last group (7 rows at T0+3min) is excluded by the range.
      expectEachOnce(
        page.map((activity) => activity.id),
        calls.filter((id) => all.indexOf(id) < 33),
      );
    });

    it("rejects a cursor issued for another sort order", async () => {
      const page = await w.api.crmListActivities({
        query: { limit: 2, sortBy: "occurredAt", sortDirection: "asc" },
        headers: admin.headers,
      });
      expect(page.nextCursor).not.toBeNull();
      await expect(
        w.api.crmListActivities({
          query: {
            limit: 2,
            sortBy: "occurredAt",
            sortDirection: "desc",
            cursor: page.nextCursor ?? "",
          },
          headers: admin.headers,
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_CURSOR.code } });
    });
  });

  describe("relationship lists (oldest link first)", () => {
    it("deal contacts with tied link times, each once", async () => {
      const deal = await w.api.crmCreateDeal({ body: { name: "rel" }, headers: admin.headers });
      const contactIds: string[] = [];
      for (let index = 0; index < 20; index++) {
        const contact = await w.api.crmCreateContact({
          body: { firstName: `dc${index}` },
          headers: admin.headers,
        });
        contactIds.push(contact.id);
        await w.api.crmLinkDealContact({
          body: { dealId: deal.id, contactId: contact.id },
          headers: admin.headers,
        });
      }
      const rows = await w.db.findMany<{ id: string }>({
        model: CRM_MODELS.dealContact,
        where: [{ field: "dealId", value: deal.id }],
        limit: 100,
      });
      await setTimestamps(
        w.db,
        CRM_MODELS.dealContact,
        "createdAt",
        rows.map((row) => row.id),
        ALL_TIED,
      );
      for (const limit of [3, 7]) {
        const page = await walk(
          (query) =>
            w.api.crmListDealContacts({
              query: { ...query, dealId: deal.id },
              headers: admin.headers,
            }),
          limit,
        );
        expectEachOnce(
          page.map((link) => link.contactId),
          contactIds,
        );
      }
    });

    it("contact deals with tied link times, unrestricted and constrained, each once", async () => {
      const contact = await w.api.crmCreateContact({
        body: { firstName: "many deals", ownerUserId: rep.id },
        headers: admin.headers,
      });
      const mine: string[] = [];
      const every: string[] = [];
      for (let index = 0; index < 20; index++) {
        const owner = index % 2 ? rep.id : admin.id;
        const deal = await w.api.crmCreateDeal({
          body: { name: `cd${index}`, ownerUserId: owner },
          headers: admin.headers,
        });
        every.push(deal.id);
        if (owner === rep.id) mine.push(deal.id);
        await w.api.crmLinkDealContact({
          body: { dealId: deal.id, contactId: contact.id },
          headers: admin.headers,
        });
      }
      const rows = await w.db.findMany<{ id: string }>({
        model: CRM_MODELS.dealContact,
        where: [{ field: "contactId", value: contact.id }],
        limit: 100,
      });
      expect(rows).toHaveLength(20);
      await setTimestamps(
        w.db,
        CRM_MODELS.dealContact,
        "createdAt",
        rows.map((row) => row.id),
        ALL_TIED,
      );
      for (const [user, expected] of [
        [admin, every],
        [rep, mine],
      ] as const) {
        for (const limit of [3, 7]) {
          const page = await walk(
            (query) =>
              w.api.crmListContactDeals({
                query: { ...query, contactId: contact.id },
                headers: user.headers,
              }),
            limit,
          );
          expectEachOnce(
            page.map((link) => link.dealId),
            expected,
          );
        }
      }
    });

    it("tagged records with tied assignment times, unrestricted and constrained", async () => {
      const tag = await w.api.crmCreateTag({ body: { name: "tied" }, headers: admin.headers });
      const mine: string[] = [];
      const every: string[] = [];
      for (let index = 0; index < 20; index++) {
        const owner = index % 2 ? rep.id : admin.id;
        const contact = await w.api.crmCreateContact({
          body: { firstName: `tg${index}`, ownerUserId: owner },
          headers: admin.headers,
        });
        every.push(contact.id);
        if (owner === rep.id) mine.push(contact.id);
        await w.api.crmAssignTag({
          body: { tagId: tag.id, entityType: "contact", entityId: contact.id },
          headers: admin.headers,
        });
      }
      const rows = await w.db.findMany<{ id: string }>({
        model: CRM_MODELS.contactTag,
        where: [{ field: "tagId", value: tag.id }],
        limit: 100,
      });
      await setTimestamps(
        w.db,
        CRM_MODELS.contactTag,
        "createdAt",
        rows.map((row) => row.id),
        ALL_TIED,
      );
      for (const [user, expected] of [
        [admin, every],
        [rep, mine],
      ] as const) {
        const page = await walk(
          (query) =>
            w.api.crmListTaggedRecords({
              query: { ...query, tagId: tag.id, entityType: "contact" },
              headers: user.headers,
            }),
          3,
        );
        expectEachOnce(
          page.map((assignment) => assignment.entityId),
          expected,
        );
      }
    });

    it("record tags with tied assignment times, each once", async () => {
      const deal = await w.api.crmCreateDeal({
        body: { name: "many tags" },
        headers: admin.headers,
      });
      const tagIds: string[] = [];
      for (let index = 0; index < 20; index++) {
        const tag = await w.api.crmCreateTag({
          body: { name: `rt ${index}` },
          headers: admin.headers,
        });
        tagIds.push(tag.id);
        await w.api.crmAssignTag({
          body: { tagId: tag.id, entityType: "deal", entityId: deal.id },
          headers: admin.headers,
        });
      }
      const rows = await w.db.findMany<{ id: string }>({
        model: CRM_MODELS.dealTag,
        where: [{ field: "dealId", value: deal.id }],
        limit: 100,
      });
      expect(rows).toHaveLength(20);
      await setTimestamps(
        w.db,
        CRM_MODELS.dealTag,
        "createdAt",
        rows.map((row) => row.id),
        ALL_TIED,
      );
      for (const limit of [1, 3, 7]) {
        const page = await walk(
          (query) =>
            w.api.crmListRecordTags({
              query: { ...query, entityType: "deal", entityId: deal.id },
              headers: admin.headers,
            }),
          limit,
        );
        expectEachOnce(
          page.map((tag) => tag.id),
          tagIds,
        );
      }
    });
  });

  describe("tags (slug asc)", () => {
    it("pages non-ASCII and mixed-punctuation slugs in a stable order", async () => {
      const names = [
        "éclair",
        "fig",
        "Zebra",
        "apple",
        "a-b",
        "ab",
        "ångström",
        "Ölfass",
        "z9",
        "z10",
      ];
      const ids: string[] = [];
      for (const name of names) {
        ids.push(
          (await w.api.crmCreateTag({ body: { name: `p ${name}` }, headers: admin.headers })).id,
        );
      }
      const reference = (
        await walk((query) => w.api.crmListTags({ query, headers: admin.headers }), 100)
      ).map((tag) => tag.id);
      for (const limit of [1, 2, 3]) {
        const page = await walk(
          (query) => w.api.crmListTags({ query, headers: admin.headers }),
          limit,
        );
        expect(page.map((tag) => tag.id)).toEqual(reference);
      }
      expect(reference.filter((id) => ids.includes(id)).sort()).toEqual([...ids].sort());
    });
  });
});
