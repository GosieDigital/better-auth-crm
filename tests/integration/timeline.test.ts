import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import {
  CRM_ACTIVITY_TYPES,
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmAction,
  type CrmActivity,
  type CrmAuthorize,
  type CrmAuthorizeContext,
  type CrmOptions,
  type CrmScopeOptions,
  crm,
} from "../../src";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestKinds,
  type TestKind,
} from "../helpers/test-instance";

/**
 * Timeline read API (`crmListTimeline`, ADR 0029): the `crmActivity` entries
 * that contact, company and deal writes record, read back for one subject.
 * Runs on every configured database and on Better Auth's memory adapter.
 * Everything goes through the public endpoint (`auth.api` or `auth.handler`);
 * entries are produced by the real write endpoints, or seeded directly in the
 * table where a test needs control over `occurredAt` (ties, ordering) or
 * needs entries that the write paths do not produce (application types).
 */

const TENANT_HEADER = "x-tenant-id";
const PASSWORD = "password1234";
const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer"] },
    company: { stages: ["prospect", "client"] },
    deal: { stages: ["open", { id: "won", outcome: "won", final: true }] },
  },
} as const;

type Role = "admin" | "owner-reader" | "lister";

/**
 * Header-based tenancy, as an application would configure it.
 * - admin: everything in the tenant;
 * - owner-reader: may read contacts, companies and deals it owns, nothing else;
 * - lister: may list everything but read nothing (`<entity>:list` only).
 */
function appTenancy() {
  const members = new Map<string, Map<string, Role>>();
  const scope: CrmScopeOptions = {
    resolve: ({ session, headers }) => {
      const requested = headers?.get(TENANT_HEADER);
      if (!requested) return null;
      return members.get(session.user.id)?.has(requested) ? requested : null;
    },
    isUserInScope: ({ userId, scopeId }) => members.get(userId)?.has(scopeId) === true,
  };
  const calls: CrmAuthorizeContext[] = [];
  const authorize: CrmAuthorize = (context) => {
    calls.push(context);
    const { action, session, scope: tenant, entity } = context;
    const role = members.get(session.user.id)?.get(tenant);
    if (role === "admin") return true;
    if (role === "lister") return action.endsWith(":list");
    if (role === "owner-reader") {
      const reads: CrmAction[] = ["contact:read", "company:read", "deal:read"];
      return reads.includes(action) && entity?.ownerUserId === session.user.id;
    }
    return false;
  };
  return { members, scope, authorize, calls };
}

const baseOptions = {
  companies: true,
  deals: true,
  activities: true,
  lifecycle,
} as const;

/** Type carrier only: the `auth` of a fully enabled configuration. */
function typedAuth() {
  return betterAuth({ plugins: [crm(baseOptions)] });
}
type Auth = ReturnType<typeof typedAuth>;

async function makeWorld(kind: TestKind, options: CrmOptions) {
  const plugin = crm(options as typeof baseOptions);
  if (kind !== "memory") {
    const instance = await createCrmTestInstance(kind, { plugins: [plugin] });
    const auth = instance.auth as unknown as Auth;
    return {
      auth,
      db: instance.db as unknown as DBAdapter,
      signUp: async (email: string) => {
        await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: email } });
        const { headers, res } = await instance.signInWithUser(email, PASSWORD);
        return { id: res.user.id, headers };
      },
    };
  }
  const tables: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  for (const table of Object.keys(plugin.schema)) tables[table] = [];
  const auth = betterAuth({
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    plugins: [plugin],
  }) as unknown as Auth;
  const ctx = await auth.$context;
  return {
    auth,
    db: ctx.adapter as unknown as DBAdapter,
    signUp: async (email: string) => {
      const response = await auth.api.signUpEmail({
        body: { email, password: PASSWORD, name: email },
        asResponse: true,
      });
      const { user } = (await response.json()) as { user: { id: string } };
      const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      return { id: user.id, headers: new Headers({ cookie }) };
    },
  };
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status: unknown; body: { code: string } },
  );
  // Better Auth reports schema validation failures with a numeric status.
  const status = typeof error.status === "number" ? "BAD_REQUEST" : error.status;
  return { status, code: error.body.code };
}

const contactNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code };
const companyNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.COMPANY_NOT_FOUND.code };
const dealNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code };

type Subject = "contactId" | "companyId" | "dealId";

describe.each(getTestKinds())("timeline API on %s", (kind) => {
  async function setup(opts: { noPolicy?: boolean } = {}) {
    const tenancy = appTenancy();
    const world = await makeWorld(kind, {
      ...baseOptions,
      scope: tenancy.scope,
      ...(opts.noPolicy ? {} : { authorize: tenancy.authorize }),
    });
    async function member(email: string, roles: Record<string, Role>) {
      const user = await world.signUp(email);
      tenancy.members.set(user.id, new Map(Object.entries(roles)));
      const as = (tenant: string) => {
        const headers = new Headers(user.headers);
        headers.set(TENANT_HEADER, tenant);
        return headers;
      };
      return { id: user.id, as };
    }
    const admin = await member("admin@example.com", { a: "admin", b: "admin" });
    const headers = admin.as("a");
    const { api } = world.auth;

    /** Reads every page of a timeline with `limit`, returning the pages. */
    async function walk(
      query: { [K in Subject]?: string } & { type?: string },
      limit: number,
      h: Headers = headers,
    ) {
      const pages: CrmActivity[][] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 1000; i++) {
        const page = await api.crmListTimeline({
          query: { ...query, limit, ...(cursor ? { cursor } : {}) },
          headers: h,
        });
        pages.push(page.items);
        if (page.nextCursor === null) return pages;
        cursor = page.nextCursor;
      }
      throw new Error("pagination did not terminate");
    }

    /** Inserts timeline entries directly, as `recordActivity` stores them. */
    async function seed(
      subject: { [K in Subject]?: string },
      entries: { type: string; occurredAt: Date; properties?: Record<string, unknown> | null }[],
      scopeId = "a",
    ) {
      const ids: string[] = [];
      for (const entry of entries) {
        const row = await world.db.create<Record<string, unknown>, { id: string }>({
          model: CRM_MODELS.activity,
          data: {
            scopeId,
            ...subject,
            type: entry.type,
            ...(entry.properties !== undefined ? { properties: entry.properties } : {}),
            actorUserId: null,
            occurredAt: entry.occurredAt,
          },
        });
        ids.push(row.id);
      }
      return ids;
    }

    return { ...world, api, tenancy, member, admin, headers, walk, seed };
  }

  describe("contacts, companies and deals", () => {
    it("returns a contact's timeline as written by the contact endpoints, newest first", async () => {
      const { api, headers, admin } = await setup();
      const contact = await api.crmCreateContact({
        body: { firstName: "Ada", lifecycleStage: "lead" },
        headers,
      });
      await api.crmUpdateContact({
        body: { contactId: contact.id, jobTitle: "CTO", ownerUserId: admin.id },
        headers,
      });

      const page = await api.crmListTimeline({ query: { contactId: contact.id }, headers });
      expect(page.nextCursor).toBeNull();
      expect(page.items.map((entry) => entry.type).sort()).toEqual(
        [
          CRM_ACTIVITY_TYPES.contactCreated,
          CRM_ACTIVITY_TYPES.contactUpdated,
          CRM_ACTIVITY_TYPES.contactOwnerChanged,
        ].sort(),
      );
      // Newest first. Entries of one request may share a millisecond.
      const times = page.items.map((entry) => new Date(entry.occurredAt).getTime());
      expect(times).toEqual([...times].sort((x, y) => y - x));
      for (const entry of page.items) {
        expect(entry).toMatchObject({
          scopeId: "a",
          contactId: contact.id,
          actorUserId: admin.id,
        });
        expect(entry.id).toEqual(expect.any(String));
        expect(new Date(entry.occurredAt).getTime()).not.toBeNaN();
        expect(new Date(entry.createdAt).getTime()).not.toBeNaN();
      }
      const byType = new Map(page.items.map((entry) => [entry.type, entry]));
      expect(byType.get(CRM_ACTIVITY_TYPES.contactCreated)?.properties).toEqual({ stage: "lead" });
      // Field names only, never values.
      expect(byType.get(CRM_ACTIVITY_TYPES.contactUpdated)?.properties).toEqual({
        fields: ["jobTitle", "ownerUserId"],
      });
      expect(byType.get(CRM_ACTIVITY_TYPES.contactOwnerChanged)?.properties).toEqual({
        from: null,
        to: admin.id,
      });
    });

    it("returns a company's timeline", async () => {
      const { api, headers } = await setup();
      const company = await api.crmCreateCompany({
        body: { name: "Acme", lifecycleStage: "prospect" },
        headers,
      });
      await api.crmUpdateCompany({ body: { companyId: company.id, industry: "Tools" }, headers });
      const page = await api.crmListTimeline({ query: { companyId: company.id }, headers });
      expect(page.items.map((entry) => entry.type).sort()).toEqual(
        [CRM_ACTIVITY_TYPES.companyCreated, CRM_ACTIVITY_TYPES.companyUpdated].sort(),
      );
      expect(page.items.every((entry) => entry.companyId === company.id)).toBe(true);
      expect(
        page.items.find((entry) => entry.type === CRM_ACTIVITY_TYPES.companyCreated)?.properties,
      ).toEqual({ stage: "prospect" });
    });

    it("returns a deal's timeline, including links and the won outcome", async () => {
      const { api, headers } = await setup();
      const deal = await api.crmCreateDeal({ body: { name: "Big deal" }, headers });
      const contact = await api.crmCreateContact({ body: { firstName: "Bo" }, headers });
      await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });
      await api.crmMoveDealStage({ body: { dealId: deal.id, stage: "won" }, headers });

      const page = await api.crmListTimeline({ query: { dealId: deal.id }, headers });
      const types = page.items.map((entry) => entry.type);
      expect([...types].sort()).toEqual(
        [
          CRM_ACTIVITY_TYPES.dealCreated,
          CRM_ACTIVITY_TYPES.dealContactLinked,
          CRM_ACTIVITY_TYPES.lifecycleStageChanged,
          CRM_ACTIVITY_TYPES.dealWon,
        ].sort(),
      );
      expect(page.items.every((entry) => entry.dealId === deal.id)).toBe(true);
      expect(page.items.find((e) => e.type === CRM_ACTIVITY_TYPES.dealWon)?.properties).toEqual({
        pipeline: "deal",
        stage: "won",
      });
      // The linked contact's own timeline does not receive the deal's entries.
      const contactTypes = (
        await api.crmListTimeline({ query: { contactId: contact.id }, headers })
      ).items.map((entry) => entry.type);
      expect(contactTypes).toEqual([CRM_ACTIVITY_TYPES.contactCreated]);
    });

    it("returns an empty page for a record without entries", async () => {
      const { api, headers, db } = await setup();
      // Created outside the CRM endpoints, so nothing was recorded for it.
      const contact = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "a", firstName: "Silent" },
      });
      await expect(
        api.crmListTimeline({ query: { contactId: contact.id }, headers }),
      ).resolves.toEqual({ items: [], nextCursor: null });
    });

    it("never returns entries of other records, subject types or scopes", async () => {
      const { api, headers, admin, seed } = await setup();
      const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const contact = await api.crmCreateContact({
        body: { firstName: "Ada", companyId: company.id },
        headers,
      });
      const other = await api.crmCreateContact({ body: { firstName: "Other" }, headers });
      const deal = await api.crmCreateDeal({ body: { name: "D", companyId: company.id }, headers });
      // Another scope, with entries under the same contact id (a forged row).
      const foreign = await api.crmCreateContact({
        body: { firstName: "Foreign" },
        headers: admin.as("b"),
      });
      await seed(
        { contactId: contact.id },
        [{ type: "forged", occurredAt: new Date("2030-01-01T00:00:00Z") }],
        "b",
      );

      const read = async (query: { [K in Subject]?: string }) =>
        (await api.crmListTimeline({ query, headers })).items;
      const contactEntries = await read({ contactId: contact.id });
      expect(contactEntries.map((e) => e.type)).toEqual([CRM_ACTIVITY_TYPES.contactCreated]);
      expect(contactEntries.every((e) => e.contactId === contact.id && e.scopeId === "a")).toBe(
        true,
      );
      const companyEntries = await read({ companyId: company.id });
      expect(companyEntries.map((e) => e.type)).toEqual([CRM_ACTIVITY_TYPES.companyCreated]);
      const dealEntries = await read({ dealId: deal.id });
      expect(dealEntries.map((e) => e.type)).toEqual([CRM_ACTIVITY_TYPES.dealCreated]);
      expect((await read({ contactId: other.id })).every((e) => e.contactId === other.id)).toBe(
        true,
      );
      // A contact id is not a company or deal id.
      await expect(
        rejection(api.crmListTimeline({ query: { companyId: contact.id }, headers })),
      ).resolves.toEqual(companyNotFound);
      // The other scope's record is hidden, its own entries visible only there.
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: foreign.id }, headers })),
      ).resolves.toEqual(contactNotFound);
      const inB = await api.crmListTimeline({
        query: { contactId: foreign.id },
        headers: admin.as("b"),
      });
      expect(inB.items.map((e) => e.type)).toEqual([CRM_ACTIVITY_TYPES.contactCreated]);
    });

    it("removes a record's entries with the record", async () => {
      const { api, headers, db } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Gone" }, headers });
      await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: contact.id }, headers })),
      ).resolves.toEqual(contactNotFound);
      await expect(
        db.count({
          model: CRM_MODELS.activity,
          where: [{ field: "contactId", value: contact.id }],
        }),
      ).resolves.toBe(0);
    });

    it("reads entries stored without properties or actor", async () => {
      const { api, headers, seed } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const [id] = await seed({ contactId: contact.id }, [
        { type: "imported", occurredAt: new Date("2031-01-01T00:00:00Z") },
      ]);
      const page = await api.crmListTimeline({ query: { contactId: contact.id }, headers });
      expect(page.items[0]).toMatchObject({ id, type: "imported", actorUserId: null });
      expect(page.items[0]?.properties ?? null).toBeNull();
    });
  });

  describe("ordering, pagination and filters", () => {
    it("orders by occurredAt, newest first, independent of insertion order", async () => {
      const { api, headers, seed } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const at = (day: number) => new Date(Date.UTC(2020, 0, day));
      const [d3, d1, d5, d2, d4] = await seed(
        { contactId: contact.id },
        [3, 1, 5, 2, 4].map((day) => ({ type: "app.event", occurredAt: at(day) })),
      );
      const page = await api.crmListTimeline({
        query: { contactId: contact.id, type: "app.event" },
        headers,
      });
      expect(page.items.map((e) => e.id)).toEqual([d5, d4, d3, d2, d1]);
      const times = page.items.map((e) => new Date(e.occurredAt).getTime());
      expect(times).toEqual([5, 4, 3, 2, 1].map((day) => at(day).getTime()));
      // The created entry (now) comes before all of them.
      const all = await api.crmListTimeline({ query: { contactId: contact.id }, headers });
      expect(all.items[0]?.type).toBe(CRM_ACTIVITY_TYPES.contactCreated);
      expect(all.items.slice(1).map((e) => e.id)).toEqual([d5, d4, d3, d2, d1]);
    });

    it("pages through every entry exactly once", async () => {
      const { api, headers, seed, walk } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const seeded = await seed(
        { contactId: contact.id },
        Array.from({ length: 23 }, (_, i) => ({
          type: "app.event",
          occurredAt: new Date(Date.UTC(2021, 0, 1, 0, i)),
        })),
      );
      const ids = [...seeded].reverse();
      for (const limit of [1, 5, 10, 23, 100]) {
        const pages = await walk({ contactId: contact.id, type: "app.event" }, limit);
        expect(pages.flat().map((e) => e.id)).toEqual(ids);
        // Full pages until the last one.
        for (const page of pages.slice(0, -1)) expect(page).toHaveLength(limit);
        expect(pages.at(-1)?.length).toBeGreaterThan(0);
      }
      // The default page size is 25.
      const first = await api.crmListTimeline({ query: { contactId: contact.id }, headers });
      expect(first.items).toHaveLength(24);
      expect(first.nextCursor).toBeNull();
    });

    it("returns each of many entries with identical occurredAt exactly once", async () => {
      const { api, headers, seed, walk } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const same = new Date("2022-06-01T12:00:00.000Z");
      const seeded = await seed(
        { contactId: contact.id },
        Array.from({ length: 40 }, () => ({ type: "tie", occurredAt: same })),
      );
      const sequences: string[][] = [];
      for (const limit of [1, 3, 7, 10, 40]) {
        const pages = await walk({ contactId: contact.id, type: "tie" }, limit);
        const ids = pages.flat().map((e) => e.id);
        expect(ids).toHaveLength(40);
        expect(new Set(ids)).toEqual(new Set(seeded));
        for (const page of pages.slice(0, -1)) expect(page).toHaveLength(limit);
        sequences.push(ids);
      }
      // One total order: every page size walks the tied entries in the same
      // sequence, so page boundaries never reorder them.
      for (const sequence of sequences) expect(sequence).toEqual(sequences[0]);
      // Reading the same page twice gives the same entries.
      const one = await api.crmListTimeline({
        query: { contactId: contact.id, limit: 7 },
        headers,
      });
      const two = await api.crmListTimeline({
        query: { contactId: contact.id, limit: 7 },
        headers,
      });
      expect(two.items.map((e) => e.id)).toEqual(one.items.map((e) => e.id));
    });

    it("filters by built-in and application-defined types", async () => {
      const { api, headers, seed } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      await api.crmUpdateContact({ body: { contactId: contact.id, jobTitle: "CTO" }, headers });
      const [used] = await seed({ contactId: contact.id }, [
        { type: "feature_used", occurredAt: new Date(), properties: { feature: "export" } },
      ]);
      const byType = async (type: string) =>
        (await api.crmListTimeline({ query: { contactId: contact.id, type }, headers })).items;
      expect((await byType(CRM_ACTIVITY_TYPES.contactUpdated)).map((e) => e.type)).toEqual([
        CRM_ACTIVITY_TYPES.contactUpdated,
      ]);
      expect(await byType("feature_used")).toEqual([
        expect.objectContaining({ id: used, properties: { feature: "export" } }),
      ]);
      expect(await byType("never_happened")).toEqual([]);
    });

    it("returns entries recorded with crmTrackActivity on the right subject", async () => {
      const { api, headers, admin } = await setup();
      const deal = await api.crmCreateDeal({ body: { name: "Tracked" }, headers });
      const other = await api.crmCreateDeal({ body: { name: "Other" }, headers });
      const occurredAt = new Date("2031-05-01T08:00:00.000Z");
      const tracked = await api.crmTrackActivity({
        body: {
          scopeId: "a",
          dealId: deal.id,
          type: "invoice_paid",
          properties: { invoiceId: "inv_1", amount: 49 },
          occurredAt,
          actorUserId: admin.id,
        },
      });
      const page = await api.crmListTimeline({ query: { dealId: deal.id }, headers });
      // Read back from storage exactly once, newest first: the tracked entry
      // (2031) precedes the creation entry.
      expect(page.items.filter((e) => e.id === tracked.id)).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        id: tracked.id,
        scopeId: "a",
        dealId: deal.id,
        type: "invoice_paid",
        properties: { invoiceId: "inv_1", amount: 49 },
        actorUserId: admin.id,
      });
      expect(new Date(page.items[0]?.occurredAt ?? 0).getTime()).toBe(occurredAt.getTime());
      // Not on another deal's timeline, which holds only its own entry.
      const otherItems = (await api.crmListTimeline({ query: { dealId: other.id }, headers }))
        .items;
      expect(otherItems.map((e) => e.id)).not.toContain(tracked.id);
      expect(otherItems.map((e) => e.type)).toEqual([CRM_ACTIVITY_TYPES.dealCreated]);
    });
  });

  describe("validation", () => {
    it("rejects a missing or ambiguous subject, bad types, limits and cursors", async () => {
      const { api, headers } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const invalid = [
        {},
        { type: CRM_ACTIVITY_TYPES.contactCreated },
        { contactId: contact.id, companyId: "x" },
        { contactId: contact.id, companyId: "x", dealId: "y" },
        { contactId: "" },
        { contactId: contact.id, type: "" },
        { contactId: contact.id, type: "has space" },
        { contactId: contact.id, type: "x".repeat(101) },
        { contactId: contact.id, limit: 0 },
        { contactId: contact.id, limit: 101 },
        { contactId: contact.id, limit: "ten" },
      ];
      for (const query of invalid) {
        await expect(
          rejection(api.crmListTimeline({ query: query as { contactId: string }, headers })),
          JSON.stringify(query),
        ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      }
      await expect(
        rejection(
          api.crmListTimeline({ query: { contactId: contact.id, cursor: "nope" }, headers }),
        ),
      ).resolves.toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_CURSOR.code });
    });

    it("answers 404 with the subject's code for unknown ids", async () => {
      const { api, headers } = await setup();
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: "missing" }, headers })),
      ).resolves.toEqual(contactNotFound);
      await expect(
        rejection(api.crmListTimeline({ query: { companyId: "missing" }, headers })),
      ).resolves.toEqual(companyNotFound);
      await expect(
        rejection(api.crmListTimeline({ query: { dealId: "missing" }, headers })),
      ).resolves.toEqual(dealNotFound);
    });
  });

  describe("authorization", () => {
    it("requires a session and a resolvable scope", async () => {
      const { api, admin } = await setup();
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: "x" }, headers: new Headers() })),
      ).resolves.toMatchObject({ status: "UNAUTHORIZED" });
      const noTenant = new Headers(admin.as("a"));
      noTenant.delete(TENANT_HEADER);
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: "x" }, headers: noTenant })),
      ).resolves.toEqual({ status: "FORBIDDEN", code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code });
    });

    it("hides every timeline without a policy (default-deny)", async () => {
      const { api, db, headers } = await setup({ noPolicy: true });
      const contact = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "a", firstName: "Seeded" },
      });
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: contact.id }, headers })),
      ).resolves.toEqual(contactNotFound);
    });

    it("needs <entity>:read on the subject, checked against the stored record", async () => {
      const { api, headers, member, tenancy } = await setup();
      const reader = await member("reader@example.com", { a: "owner-reader" });
      const lister = await member("lister@example.com", { a: "lister" });
      const mine = await api.crmCreateContact({
        body: { firstName: "Mine", ownerUserId: reader.id },
        headers,
      });
      const theirs = await api.crmCreateContact({ body: { firstName: "Theirs" }, headers });
      const myCompany = await api.crmCreateCompany({
        body: { name: "Mine", ownerUserId: reader.id },
        headers,
      });
      const theirDeal = await api.crmCreateDeal({ body: { name: "Theirs" }, headers });

      tenancy.calls.length = 0;
      const page = await api.crmListTimeline({
        query: { contactId: mine.id },
        headers: reader.as("a"),
      });
      expect(page.items.map((e) => e.type)).toEqual([CRM_ACTIVITY_TYPES.contactCreated]);
      // Exactly one policy question: contact:read on the stored contact.
      expect(tenancy.calls.map((call) => [call.action, call.entity])).toEqual([
        [
          "contact:read",
          expect.objectContaining({
            type: "contact",
            id: mine.id,
            scopeId: "a",
            ownerUserId: reader.id,
          }),
        ],
      ]);
      await expect(
        api.crmListTimeline({ query: { companyId: myCompany.id }, headers: reader.as("a") }),
      ).resolves.toMatchObject({ nextCursor: null });

      // Denied reads look exactly like missing records.
      await expect(
        rejection(
          api.crmListTimeline({ query: { contactId: theirs.id }, headers: reader.as("a") }),
        ),
      ).resolves.toEqual(contactNotFound);
      await expect(
        rejection(
          api.crmListTimeline({ query: { dealId: theirDeal.id }, headers: reader.as("a") }),
        ),
      ).resolves.toEqual(dealNotFound);
      // `<entity>:list` alone does not grant a record's timeline.
      await expect(
        rejection(api.crmListTimeline({ query: { contactId: mine.id }, headers: lister.as("a") })),
      ).resolves.toEqual(contactNotFound);
    });
  });

  describe("HTTP", () => {
    it("is reachable over HTTP with a session and parses query strings", async () => {
      const { auth, api, headers } = await setup();
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      await api.crmUpdateContact({ body: { contactId: contact.id, jobTitle: "CTO" }, headers });
      const url = (query: string) => `http://localhost:3000/api/auth/crm/timeline/list?${query}`;

      const anonymous = await auth.handler(new Request(url(`contactId=${contact.id}`)));
      expect(anonymous.status).toBe(401);

      const first = await auth.handler(
        new Request(url(`contactId=${contact.id}&limit=1`), { headers }),
      );
      expect(first.status).toBe(200);
      const page = (await first.json()) as {
        items: { id: string; type: string; contactId: string; occurredAt: string }[];
        nextCursor: string | null;
      };
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ contactId: contact.id });
      expect(typeof page.items[0]?.occurredAt).toBe("string");
      expect(page.nextCursor).toEqual(expect.any(String));
      const second = await auth.handler(
        new Request(url(`contactId=${contact.id}&limit=1&cursor=${page.nextCursor}`), {
          headers,
        }),
      );
      const rest = (await second.json()) as { items: { id: string }[]; nextCursor: null };
      expect(rest.nextCursor).toBeNull();
      expect(rest.items.map((e) => e.id)).not.toContain(page.items[0]?.id);

      const filtered = await auth.handler(
        new Request(url(`contactId=${contact.id}&type=${CRM_ACTIVITY_TYPES.contactUpdated}`), {
          headers,
        }),
      );
      expect(((await filtered.json()) as { items: unknown[] }).items).toHaveLength(1);

      const bad = await auth.handler(new Request(url("limit=5"), { headers }));
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as { code: string }).code).toBe("VALIDATION_ERROR");
      const missing = await auth.handler(new Request(url("dealId=missing"), { headers }));
      expect(missing.status).toBe(404);
      expect(((await missing.json()) as { code: string }).code).toBe(
        CRM_ERROR_CODES.DEAL_NOT_FOUND.code,
      );
    });
  });
});

describe("timeline with some modules disabled", () => {
  it("treats a subject of a disabled module like a missing record", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ activities: true, authorize: () => true })],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    await expect(
      api.crmListTimeline({ query: { contactId: contact.id }, headers }),
    ).resolves.toMatchObject({ items: [expect.objectContaining({ contactId: contact.id })] });
    await expect(
      rejection(api.crmListTimeline({ query: { companyId: contact.id }, headers })),
    ).resolves.toEqual(companyNotFound);
    await expect(
      rejection(api.crmListTimeline({ query: { dealId: contact.id }, headers })),
    ).resolves.toEqual(dealNotFound);
  });

  it("does not exist without the activities module", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ authorize: () => true })],
    });
    const { headers } = await instance.signInWithTestUser();
    expect("crmListTimeline" in instance.auth.api).toBe(false);
    const response = await instance.auth.handler(
      new Request("http://localhost:3000/api/auth/crm/timeline/list?contactId=x", { headers }),
    );
    expect(response.status).toBe(404);
  });
});
