import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_LIST_CONSTRAINT_MAX_ROWS,
  CRM_MODELS,
  type CrmAuthorize,
  crm,
} from "../../src";
import { createCrmTestInstance, getTestKinds, type TestKind } from "../helpers/test-instance";

/**
 * List authorization (ADR 0025): a list never returns a record the caller may
 * not read. Every enumerating endpoint is exercised with record-level
 * policies — the audit's reproduction ("read only your own records" while
 * `<entity>:list` is allowed) and the intended fix (a policy list constraint)
 * — on SQLite and on the memory adapter.
 */

const ADMIN = "admin@corp.example";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;

/** Mutable policy so one world can be reused across policies. */
const policy: { current: CrmAuthorize } = { current: () => true };

const config = {
  companies: true,
  deals: true,
  activities: true,
  tags: true,
  lifecycle,
  authorize: ((context) => policy.current(context)) as CrmAuthorize,
} as const;

/** The audit's policy: records are readable by their owner only; lists are allowed. */
const ownerReadOnly: CrmAuthorize = ({ action, session, entity }) => {
  if (session.user.email === ADMIN) return true;
  const verb = action.split(":")[1];
  if (action.startsWith("tag:")) return true; // tags are shared by the scope
  if (verb === "list" || verb === "create") return true;
  if (verb === "read" || verb === "update") return entity?.ownerUserId === session.user.id;
  return false;
};

/** The fix: the same record-level rule, expressed as a list constraint. */
const ownerConstrained: CrmAuthorize = (context) => {
  const { action, session } = context;
  if (session.user.email === ADMIN) return true;
  if (action.endsWith(":list") && !action.startsWith("tag:")) {
    return { where: { ownerUserId: session.user.id } };
  }
  return ownerReadOnly(context);
};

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

async function world(adapter: TestKind): Promise<World> {
  if (adapter !== "memory") {
    const instance = await createCrmTestInstance(adapter, { plugins: [crm(config)] });
    const auth = instance.auth;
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

/** Records owned by `rep` and by `other`, created by the admin. */
async function seed(w: World) {
  policy.current = () => true;
  const admin = await w.user(ADMIN);
  const rep = await w.user("rep@corp.example");
  const other = await w.user("other@corp.example");
  const h = admin.headers;
  const owned = async (ownerUserId: string, name: string) => {
    const company = await w.api.crmCreateCompany({ body: { name, ownerUserId }, headers: h });
    const contact = await w.api.crmCreateContact({
      body: { firstName: name, ownerUserId, companyId: company.id },
      headers: h,
    });
    const deal = await w.api.crmCreateDeal({ body: { name, ownerUserId }, headers: h });
    const activity = await w.api.crmCreateActivity({
      body: { type: "call", title: name, ownerUserId, contactId: contact.id },
      headers: h,
    });
    return { company, contact, deal, activity };
  };
  const mine = [await owned(rep.id, "mine-1"), await owned(rep.id, "mine-2")] as const;
  const theirs = [await owned(other.id, "theirs-1"), await owned(other.id, "theirs-2")] as const;

  const tag = await w.api.crmCreateTag({ body: { name: "VIP" }, headers: h });
  const deal = await w.api.crmCreateDeal({
    body: { name: "shared", ownerUserId: rep.id },
    headers: h,
  });
  for (const set of [...mine, ...theirs]) {
    for (const [entityType, entityId] of [
      ["contact", set.contact.id],
      ["company", set.company.id],
      ["deal", set.deal.id],
      ["activity", set.activity.id],
    ] as const) {
      await w.api.crmAssignTag({ body: { tagId: tag.id, entityType, entityId }, headers: h });
    }
    await w.api.crmLinkDealContact({
      body: { dealId: deal.id, contactId: set.contact.id },
      headers: h,
    });
  }
  return { admin, rep, other, mine, theirs, tag, deal };
}

const ids = (page: { items: readonly { id: string }[] }) =>
  page.items.map((item) => item.id).sort();
const sorted = (values: string[]) => [...values].sort();

async function rejection(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (error: { status?: string; body?: { code?: string } }) => ({
      status: error.status,
      code: error.body?.code,
    }),
  );
}

const forbidden = { status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code };

/** Walks every page; asserts no page is empty while announcing more. */
async function walk<T extends { id: string }>(
  list: (query: {
    limit: number;
    cursor?: string;
  }) => Promise<{ items: T[]; nextCursor: string | null }>,
  limit = 1,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 100; guard++) {
    const page = await list({ limit, ...(cursor ? { cursor } : {}) });
    expect(Object.keys(page).sort()).toEqual(["items", "nextCursor"]); // no counts
    if (page.nextCursor !== null) expect(page.items).toHaveLength(limit);
    items.push(...page.items);
    if (page.nextCursor === null) return items;
    cursor = page.nextCursor;
  }
  throw new Error("pagination did not terminate");
}

const ADAPTERS = getTestKinds();

describe.each(ADAPTERS)("list authorization on %s", (adapter) => {
  describe("a policy that allows list but restricts read (audit reproduction)", () => {
    it("never returns a record the read policy denies — entity lists fail closed", async () => {
      const w = await world(adapter);
      const { rep } = await seed(w);
      policy.current = ownerReadOnly;
      const headers = rep.headers;
      for (const call of [
        () => w.api.crmListContacts({ query: {}, headers }),
        () => w.api.crmListCompanies({ query: {}, headers }),
        () => w.api.crmListDeals({ query: {}, headers }),
        () => w.api.crmListActivities({ query: {}, headers }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(forbidden);
      }
    });

    it("a narrowing client filter that selects only readable records still works", async () => {
      const w = await world(adapter);
      const { rep, mine } = await seed(w);
      policy.current = ownerReadOnly;
      const page = await w.api.crmListContacts({
        query: { ownerUserId: rep.id },
        headers: rep.headers,
      });
      expect(ids(page)).toEqual(sorted(mine.map((set) => set.contact.id)));
    });

    it("relationship lists fail closed instead of exposing unreadable records", async () => {
      const w = await world(adapter);
      const { rep, tag, deal } = await seed(w);
      policy.current = ownerReadOnly;
      for (const entityType of ["contact", "company", "deal", "activity"] as const) {
        await expect(
          rejection(
            w.api.crmListTaggedRecords({
              query: { tagId: tag.id, entityType },
              headers: rep.headers,
            }),
          ),
        ).resolves.toEqual(forbidden);
      }
      await expect(
        rejection(w.api.crmListDealContacts({ query: { dealId: deal.id }, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
    });

    it("a contact's deals fail closed when a linked deal is not readable", async () => {
      const w = await world(adapter);
      const { admin, rep, mine, theirs } = await seed(w);
      // rep's own contact, linked (by the admin) to a deal owned by someone else.
      await w.api.crmLinkDealContact({
        body: { dealId: theirs[0].deal.id, contactId: mine[0].contact.id },
        headers: admin.headers,
      });
      policy.current = ownerReadOnly;
      await expect(
        rejection(
          w.api.crmListContactDeals({
            query: { contactId: mine[0].contact.id },
            headers: rep.headers,
          }),
        ),
      ).resolves.toEqual(forbidden);
    });

    it("listing tags fails closed when a tag is not readable", async () => {
      const w = await world(adapter);
      const { rep, mine } = await seed(w);
      const hidden = await w.api.crmCreateTag({ body: { name: "Hidden" }, headers: rep.headers });
      await w.api.crmAssignTag({
        body: { tagId: hidden.id, entityType: "contact", entityId: mine[0].contact.id },
        headers: rep.headers,
      });
      policy.current = (context) =>
        context.action === "tag:read" ? context.entity?.id !== hidden.id : ownerReadOnly(context);
      await expect(
        rejection(w.api.crmListTags({ query: {}, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
      await expect(
        rejection(
          w.api.crmListRecordTags({
            query: { entityType: "contact", entityId: mine[0].contact.id },
            headers: rep.headers,
          }),
        ),
      ).resolves.toEqual(forbidden);
    });
  });

  describe("a policy list constraint", () => {
    it("returns exactly the readable records of every entity list", async () => {
      const w = await world(adapter);
      const { rep, mine } = await seed(w);
      policy.current = ownerConstrained;
      const headers = rep.headers;
      expect(ids(await w.api.crmListContacts({ query: {}, headers }))).toEqual(
        sorted(mine.map((set) => set.contact.id)),
      );
      expect(ids(await w.api.crmListCompanies({ query: {}, headers }))).toEqual(
        sorted(mine.map((set) => set.company.id)),
      );
      const deals = ids(await w.api.crmListDeals({ query: {}, headers }));
      expect(deals).toEqual(expect.arrayContaining(mine.map((set) => set.deal.id)));
      expect(deals).toHaveLength(3); // + the shared deal owned by rep
      expect(ids(await w.api.crmListActivities({ query: {}, headers }))).toEqual(
        sorted(mine.map((set) => set.activity.id)),
      );
    });

    it("paginates over readable records only: full pages, no hint of hidden ones", async () => {
      const w = await world(adapter);
      const { rep, mine } = await seed(w);
      policy.current = ownerConstrained;
      const headers = rep.headers;
      const contacts = await walk((query) => w.api.crmListContacts({ query, headers }));
      expect(sorted(contacts.map((c) => c.id))).toEqual(sorted(mine.map((set) => set.contact.id)));
      const activities = await walk((query) => w.api.crmListActivities({ query, headers }));
      expect(activities).toHaveLength(2);
    });

    it("restricts tagged-record lists by the record type's constraint, with clean pages", async () => {
      const w = await world(adapter);
      const { rep, mine, tag } = await seed(w);
      policy.current = ownerConstrained;
      for (const entityType of ["contact", "company", "deal", "activity"] as const) {
        const assignments = await walk(async (query) => {
          const page = await w.api.crmListTaggedRecords({
            query: { tagId: tag.id, entityType, ...query },
            headers: rep.headers,
          });
          return { ...page, items: page.items.map((a) => ({ ...a, id: a.entityId })) };
        });
        expect(sorted(assignments.map((a) => a.entityId))).toEqual(
          sorted(mine.map((set) => set[entityType].id)),
        );
      }
    });

    it("restricts deal-contact links by the contact constraint and requires contact:list", async () => {
      const w = await world(adapter);
      const { rep, mine, deal } = await seed(w);
      policy.current = ownerConstrained;
      const links = await walk(async (query) => {
        const page = await w.api.crmListDealContacts({
          query: { dealId: deal.id, ...query },
          headers: rep.headers,
        });
        return { ...page, items: page.items.map((link) => ({ ...link, id: link.contactId })) };
      });
      expect(sorted(links.map((link) => link.contactId))).toEqual(
        sorted(mine.map((set) => set.contact.id)),
      );

      policy.current = (context) =>
        context.action === "contact:list" ? false : ownerConstrained(context);
      await expect(
        rejection(w.api.crmListDealContacts({ query: { dealId: deal.id }, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
    });

    it("restricts a contact's deals by the deal constraint and requires deal:list", async () => {
      const w = await world(adapter);
      const { admin, rep, mine, theirs, deal } = await seed(w);
      const contactId = mine[0].contact.id; // already linked to the shared deal (rep's)
      for (const dealId of [mine[1].deal.id, theirs[0].deal.id, theirs[1].deal.id]) {
        await w.api.crmLinkDealContact({ body: { dealId, contactId }, headers: admin.headers });
      }
      policy.current = ownerConstrained;
      const links = await walk(async (query) => {
        const page = await w.api.crmListContactDeals({
          query: { contactId, ...query },
          headers: rep.headers,
        });
        return { ...page, items: page.items.map((link) => ({ ...link, id: link.dealId })) };
      });
      expect(sorted(links.map((link) => link.dealId))).toEqual(sorted([deal.id, mine[1].deal.id]));
      expect(links.every((link) => link.contactId === contactId)).toBe(true);

      // The admin (unrestricted) sees every link of the contact.
      const all = await w.api.crmListContactDeals({
        query: { contactId, limit: 100 },
        headers: admin.headers,
      });
      expect(all.items).toHaveLength(4);

      policy.current = (context) =>
        context.action === "deal:list" ? false : ownerConstrained(context);
      await expect(
        rejection(w.api.crmListContactDeals({ query: { contactId }, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
    });

    it("restricts tags of a record by the tag constraint", async () => {
      const w = await world(adapter);
      const { rep, mine, tag } = await seed(w);
      const second = await w.api.crmCreateTag({ body: { name: "Second" }, headers: rep.headers });
      const contactId = mine[0].contact.id;
      await w.api.crmAssignTag({
        body: { tagId: second.id, entityType: "contact", entityId: contactId },
        headers: rep.headers,
      });
      policy.current = (context) => {
        if (context.action === "tag:list") return { where: { id: [tag.id] } };
        if (context.action === "tag:read") return context.entity?.id === tag.id;
        return ownerConstrained(context);
      };
      const page = await w.api.crmListRecordTags({
        query: { entityType: "contact", entityId: contactId },
        headers: rep.headers,
      });
      expect(ids(page)).toEqual([tag.id]);
      expect(ids(await w.api.crmListTags({ query: {}, headers: rep.headers }))).toEqual([tag.id]);
    });

    it("cannot be overridden or widened by client filters", async () => {
      const w = await world(adapter);
      const { rep, other } = await seed(w);
      policy.current = ownerConstrained;
      const headers = rep.headers;
      // Asking for another owner's records AND-s with the constraint: nothing.
      const page = await w.api.crmListContacts({ query: { ownerUserId: other.id }, headers });
      expect(page).toEqual({ items: [], nextCursor: null });
      // Unknown query keys (an attempted constraint) are stripped by validation.
      const smuggled = await w.api.crmListDeals({
        query: { where: { ownerUserId: other.id }, scopeId: "x" } as never,
        headers,
      });
      expect(smuggled.items.every((deal) => deal.ownerUserId === rep.id)).toBe(true);
      expect(smuggled.items).toHaveLength(3);
    });

    it("combines with client filters (both apply)", async () => {
      const w = await world(adapter);
      const { rep, mine } = await seed(w);
      policy.current = ownerConstrained;
      const page = await w.api.crmListContacts({
        query: { companyId: mine[1].company.id },
        headers: rep.headers,
      });
      expect(ids(page)).toEqual([mine[1].contact.id]);
    });

    it("fails closed when a constraint is broader than the read policy", async () => {
      const w = await world(adapter);
      const { rep, other } = await seed(w);
      policy.current = (context) =>
        context.action === "contact:list"
          ? { where: { ownerUserId: [rep.id, other.id] } }
          : ownerConstrained(context);
      await expect(
        rejection(w.api.crmListContacts({ query: {}, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
    });

    it("never reaches records of another scope", async () => {
      const w = await world(adapter);
      const { rep } = await seed(w);
      await w.db.create({
        model: CRM_MODELS.contact,
        data: { scopeId: "elsewhere", firstName: "Planted", ownerUserId: rep.id },
      });
      policy.current = ownerConstrained;
      const page = await w.api.crmListContacts({ query: {}, headers: rep.headers });
      expect(page.items.every((contact) => contact.scopeId === "default")).toBe(true);
      expect(page.items).toHaveLength(2);
    });

    it("an empty membership list matches nothing", async () => {
      const w = await world(adapter);
      const { rep } = await seed(w);
      policy.current = (context) =>
        context.action === "deal:list" ? { where: { id: [] } } : ownerConstrained(context);
      await expect(w.api.crmListDeals({ query: {}, headers: rep.headers })).resolves.toEqual({
        items: [],
        nextCursor: null,
      });
    });

    it("rejects invalid constraints with 500 INVALID_LIST_CONSTRAINT (fail closed)", async () => {
      const w = await world(adapter);
      const { rep } = await seed(w);
      const invalid: unknown[] = [
        { where: { email: "x@example.com" } }, // field not constrainable
        { where: { ownerUserId: "" } },
        { where: { ownerUserId: 42 } },
        { where: { ownerUserId: undefined } },
        { where: { ownerUserId: [rep.id, 7] } },
        { where: { ownerUserId: rep.id }, or: [] }, // unknown key
        { where: null },
        { where: [] },
        { where: { ownerUserId: Array.from({ length: 1001 }, (_, i) => `u${i}`) } },
      ];
      for (const constraint of invalid) {
        policy.current = (context) =>
          context.action === "contact:list" ? (constraint as never) : ownerConstrained(context);
        await expect(
          rejection(w.api.crmListContacts({ query: {}, headers: rep.headers })),
        ).resolves.toEqual({
          status: "INTERNAL_SERVER_ERROR",
          code: CRM_ERROR_CODES.INVALID_LIST_CONSTRAINT.code,
        });
      }
    });

    it("does not turn a constraint into permission for non-list actions", async () => {
      const w = await world(adapter);
      const { rep, theirs } = await seed(w);
      policy.current = () => ({ where: { ownerUserId: rep.id } }) as never;
      await expect(
        rejection(
          w.api.crmGetContact({
            query: { contactId: theirs[0].contact.id },
            headers: rep.headers,
          }),
        ),
      ).resolves.toMatchObject({ status: "NOT_FOUND" });
      await expect(
        rejection(w.api.crmCreateContact({ body: { firstName: "x" }, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
    });

    it(`fails closed above ${CRM_LIST_CONSTRAINT_MAX_ROWS} relationship rows`, async () => {
      const w = await world(adapter);
      const { rep, deal } = await seed(w);
      for (let i = 0; i < CRM_LIST_CONSTRAINT_MAX_ROWS; i++) {
        const contact = await w.db.create<Record<string, unknown>, { id: string }>({
          model: CRM_MODELS.contact,
          data: { scopeId: "default", firstName: `bulk-${i}`, ownerUserId: rep.id },
        });
        await w.db.create({
          model: CRM_MODELS.dealContact,
          data: { dealId: deal.id, contactId: contact.id },
        });
      }
      policy.current = ownerConstrained;
      await expect(
        rejection(w.api.crmListDealContacts({ query: { dealId: deal.id }, headers: rep.headers })),
      ).resolves.toEqual({
        status: "FORBIDDEN",
        code: CRM_ERROR_CODES.LIST_CONSTRAINT_LIMIT.code,
      });
    }, 60_000);
  });

  describe("unchanged behavior", () => {
    it("an unrestricted policy lists everything, as before", async () => {
      const w = await world(adapter);
      const { rep, mine, theirs, tag, deal } = await seed(w);
      policy.current = () => true;
      const all = [...mine, ...theirs];
      expect(ids(await w.api.crmListContacts({ query: {}, headers: rep.headers }))).toEqual(
        sorted(all.map((set) => set.contact.id)),
      );
      const tagged = await w.api.crmListTaggedRecords({
        query: { tagId: tag.id, entityType: "company", limit: 100 },
        headers: rep.headers,
      });
      expect(tagged.items).toHaveLength(4);
      const links = await w.api.crmListDealContacts({
        query: { dealId: deal.id },
        headers: rep.headers,
      });
      expect(links.items).toHaveLength(4);
    });

    it("default deny: without a policy every list is forbidden", async () => {
      const w = await world(adapter);
      const { rep } = await seed(w);
      policy.current = () => false;
      await expect(
        rejection(w.api.crmListContacts({ query: {}, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
      policy.current = (() => undefined) as never;
      await expect(
        rejection(w.api.crmListDeals({ query: {}, headers: rep.headers })),
      ).resolves.toEqual(forbidden);
    });
  });
});
