import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmAction,
  type CrmAuthorize,
  type CrmOptions,
  type CrmScopeOptions,
  type CrmTaggableType,
  crm,
} from "../../src";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestKinds,
  type TestKind,
} from "../helpers/test-instance";

/**
 * Tags API (ADR 0024): tags shared by a CRM scope and their assignments to
 * contacts, companies, deals and activity records. Every suite runs on SQLite
 * (foreign keys enforced) and on Better Auth's memory adapter (no foreign
 * keys, no transaction isolation), so integrity never depends on the database.
 */

const TENANT_HEADER = "x-tenant-id";
const PASSWORD = "password1234";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;

type Role = "admin" | "rep" | "viewer" | "reader";

/**
 * Application-defined tenancy (tenant from a header, verified against a
 * trusted membership table):
 * - admin: everything in the tenant;
 * - rep: read/list tags and assign them, except tags in `locked`; read, list
 *   and update contacts; read companies (cannot update them);
 * - viewer: read/list tags and contacts only;
 * - reader: read contacts only (no tag access at all).
 */
function appTenancy() {
  const members = new Map<string, Map<string, Role>>();
  const locked = new Set<string>();
  const scope: CrmScopeOptions = {
    resolve: ({ session, headers }) => {
      const requested = headers?.get(TENANT_HEADER);
      if (!requested) return null;
      return members.get(session.user.id)?.has(requested) ? requested : null;
    },
  };
  const authorize: CrmAuthorize = ({ action, session, scope: tenant, entity }) => {
    const role = members.get(session.user.id)?.get(tenant);
    if (!role) return false;
    if (role === "admin") return true;
    if (role === "reader") return action === "contact:read";
    const viewer: CrmAction[] = ["tag:read", "tag:list", "contact:read", "contact:list"];
    if (viewer.includes(action)) return true;
    if (role !== "rep") return false;
    if (action === "tag:assign") return !(entity && locked.has(entity.id));
    return action === "contact:update" || action === "company:read";
  };
  return { members, locked, scope, authorize };
}

const baseOptions = {
  companies: true,
  deals: true,
  activities: true,
  tags: true,
  lifecycle,
} as const;

/** Type carrier only: the `auth` of a fully enabled configuration. */
function typedAuth() {
  return betterAuth({ plugins: [crm(baseOptions)] });
}
type Auth = ReturnType<typeof typedAuth>;

type Kind = TestKind;
const KINDS: Kind[] = getTestKinds();

async function makeWorld(kind: Kind, options: CrmOptions) {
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
    (e: unknown) =>
      e as { status: unknown; statusCode: number; body: { code: string; message?: string } },
  );
  // Better Auth reports schema validation failures with a numeric status.
  const status = typeof error.status === "number" ? "BAD_REQUEST" : error.status;
  return { status, code: error.body.code };
}

const tagNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.TAG_NOT_FOUND.code };
const duplicateTag = { status: "CONFLICT", code: CRM_ERROR_CODES.DUPLICATE_TAG.code };
const forbidden = { status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code };
const invalidReference = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_REFERENCE.code };

const JOIN_MODELS: Record<CrmTaggableType, string> = {
  contact: CRM_MODELS.contactTag,
  company: CRM_MODELS.companyTag,
  deal: CRM_MODELS.dealTag,
  activity: CRM_MODELS.activityRecordTag,
};

describe.each(KINDS)("tags API on %s", (kind) => {
  /**
   * Tenants `a` and `b`. `race.during` (when set) runs once, inside the policy
   * call for `race.on`, i.e. after the records were loaded and before the
   * write — a deterministic stand-in for a concurrent request.
   */
  async function setup(opts: { noPolicy?: boolean } = {}) {
    const tenancy = appTenancy();
    const race: { on?: CrmAction; during?: () => Promise<unknown> } = {};
    const authorize: CrmAuthorize = async (context) => {
      if (race.during && context.action === race.on) {
        const during = race.during;
        race.during = undefined;
        await during();
      }
      return tenancy.authorize(context);
    };
    const events = {
      "tag.created": vi.fn(),
      "tag.updated": vi.fn(),
      "tag.deleted": vi.fn(),
      "tag.assigned": vi.fn(),
      "tag.unassigned": vi.fn(),
    };
    const world = await makeWorld(kind, {
      ...baseOptions,
      scope: tenancy.scope,
      events,
      ...(opts.noPolicy ? {} : { authorize }),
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
    /** One record of each taggable type in the tenant of `h`. */
    async function records(name: string, h: Headers = headers) {
      const company = await api.crmCreateCompany({ body: { name }, headers: h });
      const contact = await api.crmCreateContact({ body: { firstName: name }, headers: h });
      const deal = await api.crmCreateDeal({ body: { name }, headers: h });
      const activity = await api.crmCreateActivity({
        body: { type: "call", title: name },
        headers: h,
      });
      return { contact: contact.id, company: company.id, deal: deal.id, activity: activity.id };
    }
    const assignments = (entityType: CrmTaggableType, tagId: string) =>
      world.db.count({
        model: JOIN_MODELS[entityType],
        where: [{ field: "tagId", value: tagId }],
      });
    return { ...world, api, tenancy, race, events, member, admin, headers, records, assignments };
  }

  describe("tags", () => {
    it("creates, reads, lists, updates and deletes tags", async () => {
      const { api, headers, events } = await setup();
      const tag = await api.crmCreateTag({
        body: { name: "VIP", color: "#f00", description: "Top accounts" },
        headers,
      });
      expect(tag).toMatchObject({
        scopeId: "a",
        name: "VIP",
        slug: "vip",
        color: "#f00",
        description: "Top accounts",
      });
      expect(events["tag.created"]).toHaveBeenCalledWith({ tag });
      await expect(api.crmGetTag({ query: { tagId: tag.id }, headers })).resolves.toEqual(tag);

      await api.crmCreateTag({ body: { name: "churn risk" }, headers });
      await api.crmCreateTag({ body: { name: "Agency" }, headers });
      const page = await api.crmListTags({ query: {}, headers });
      // Alphabetical by slug, whatever the case of the names.
      expect(page.items.map((t) => t.name)).toEqual(["Agency", "churn risk", "VIP"]);
      const first = await api.crmListTags({ query: { limit: 2 }, headers });
      expect(first.items).toHaveLength(2);
      const rest = await api.crmListTags({
        query: { limit: 2, cursor: first.nextCursor ?? undefined },
        headers,
      });
      expect(rest).toEqual({ items: [expect.objectContaining({ name: "VIP" })], nextCursor: null });
      // Lookup by name, normalized like the slug.
      await expect(api.crmListTags({ query: { name: " Churn  RISK " }, headers })).resolves.toEqual(
        {
          items: [expect.objectContaining({ name: "churn risk" })],
          nextCursor: null,
        },
      );

      const updated = await api.crmUpdateTag({
        body: { tagId: tag.id, name: "Key account", color: null, description: null },
        headers,
      });
      expect(updated).toMatchObject({
        name: "Key account",
        slug: "key-account",
        color: null,
        description: null,
      });
      expect(events["tag.updated"]).toHaveBeenCalledWith({
        tag: updated,
        changes: ["name", "color", "description"],
      });
      // No-op update: same values, no event.
      await api.crmUpdateTag({ body: { tagId: tag.id, name: "Key account" }, headers });
      expect(events["tag.updated"]).toHaveBeenCalledTimes(1);

      await expect(api.crmDeleteTag({ body: { tagId: tag.id }, headers })).resolves.toEqual({
        success: true,
      });
      expect(events["tag.deleted"]).toHaveBeenCalledWith({ tagId: tag.id, scopeId: "a" });
      await expect(
        rejection(api.crmGetTag({ query: { tagId: tag.id }, headers })),
      ).resolves.toEqual(tagNotFound);
    });

    it("normalizes names and keeps them unique per scope, ignoring case and spacing", async () => {
      const { api, headers, admin } = await setup();
      const tag = await api.crmCreateTag({ body: { name: "  VIP \t Customer  " }, headers });
      expect(tag).toMatchObject({ name: "VIP Customer", slug: "vip-customer" });
      for (const name of [
        "vip customer",
        "VIP-CUSTOMER",
        "Vip   Customer",
        "ＶＩＰ customer",
        "VIP\u200B Customer", // a zero-width space must not make a look-alike
      ]) {
        await expect(
          rejection(api.crmCreateTag({ body: { name }, headers })),
          name,
        ).resolves.toEqual(duplicateTag);
      }
      // Renaming another tag onto it is a conflict too.
      const other = await api.crmCreateTag({ body: { name: "Partner" }, headers });
      await expect(
        rejection(api.crmUpdateTag({ body: { tagId: other.id, name: "vip customer" }, headers })),
      ).resolves.toEqual(duplicateTag);
      // Changing only the case or spacing of its own name keeps the slug.
      await expect(
        api.crmUpdateTag({ body: { tagId: tag.id, name: "vip   customer" }, headers }),
      ).resolves.toMatchObject({ name: "vip customer", slug: "vip-customer" });
      // Another scope has its own namespace.
      await expect(
        api.crmCreateTag({ body: { name: "VIP Customer" }, headers: admin.as("b") }),
      ).resolves.toMatchObject({ scopeId: "b", slug: "vip-customer" });
    });

    it("rejects invalid input and never lets clients set server fields", async () => {
      const { api, headers } = await setup();
      const bad = [
        { name: "" },
        { name: "   " },
        { name: "x".repeat(65) },
        { name: "tab\u0000null" },
        { name: "ok", color: "red" },
        { name: "ok", description: "x".repeat(501) },
      ];
      for (const body of bad) {
        await expect(
          rejection(api.crmCreateTag({ body: body as { name: string }, headers })),
          JSON.stringify(body),
        ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      }
      const tag = await api.crmCreateTag({
        body: { name: "x".repeat(64), scopeId: "b", slug: "forged", id: "forged" } as {
          name: string;
        },
        headers,
      });
      expect(tag).toMatchObject({ scopeId: "a", slug: "x".repeat(64) });
      expect(tag.id).not.toBe("forged");
    });
  });

  describe("HTTP", () => {
    it("is reachable over HTTP with a session and parses query strings", async () => {
      const { auth, headers, records } = await setup();
      const url = (path: string) => `http://localhost:3000/api/auth/crm/tag/${path}`;
      expect((await auth.handler(new Request(url("list")))).status).toBe(401);
      const json = new Headers([...headers, ["content-type", "application/json"]]);
      const created = await auth.handler(
        new Request(url("create"), {
          method: "POST",
          headers: json,
          body: JSON.stringify({ name: "Over HTTP", scopeId: "b" }),
        }),
      );
      expect(created.status).toBe(200);
      const tag = (await created.json()) as { id: string; scopeId: string };
      expect(tag.scopeId).toBe("a");
      const { contact } = await records("Http");
      const assigned = await auth.handler(
        new Request(url("assign"), {
          method: "POST",
          headers: json,
          body: JSON.stringify({ tagId: tag.id, entityType: "contact", entityId: contact }),
        }),
      );
      expect(assigned.status).toBe(200);
      const list = await auth.handler(
        new Request(`${url("record-tags")}?entityType=contact&entityId=${contact}&limit=5`, {
          headers,
        }),
      );
      expect(await list.json()).toEqual({
        items: [expect.objectContaining({ id: tag.id })],
        nextCursor: null,
      });
      const bad = await auth.handler(
        new Request(`${url("records")}?tagId=${tag.id}&entityType=user`, { headers }),
      );
      expect(bad.status).toBe(400);
    });
  });

  describe("assignments", () => {
    it("tags every record type, idempotently, and lists both directions", async () => {
      const { api, headers, events, records, assignments } = await setup();
      const vip = await api.crmCreateTag({ body: { name: "VIP" }, headers });
      const hot = await api.crmCreateTag({ body: { name: "Hot" }, headers });
      const target = await records("Acme");
      const other = await records("Other");
      for (const entityType of ["contact", "company", "deal", "activity"] as const) {
        const entityId = target[entityType];
        const assignment = await api.crmAssignTag({
          body: { tagId: vip.id, entityType, entityId },
          headers,
        });
        expect(assignment).toMatchObject({ tagId: vip.id, entityType, entityId });
        // Assigning again returns the same assignment, without a second row or event.
        await expect(
          api.crmAssignTag({ body: { tagId: vip.id, entityType, entityId }, headers }),
        ).resolves.toMatchObject({ id: assignment.id });
        await expect(assignments(entityType, vip.id)).resolves.toBe(1);
        await api.crmAssignTag({ body: { tagId: hot.id, entityType, entityId }, headers });
        await api.crmAssignTag({
          body: { tagId: vip.id, entityType, entityId: other[entityType] },
          headers,
        });

        const tags = await api.crmListRecordTags({ query: { entityType, entityId }, headers });
        expect(
          tags.items.map((t) => t.name),
          entityType,
        ).toEqual(["VIP", "Hot"]);
        const tagged = await api.crmListTaggedRecords({
          query: { tagId: vip.id, entityType },
          headers,
        });
        expect(tagged.items.map((a) => a.entityId).sort(), entityType).toEqual(
          [entityId, other[entityType]].sort(),
        );
        const firstPage = await api.crmListTaggedRecords({
          query: { tagId: vip.id, entityType, limit: 1 },
          headers,
        });
        expect(firstPage.items).toHaveLength(1);
        expect(firstPage.nextCursor).not.toBeNull();
      }
      expect(events["tag.assigned"]).toHaveBeenCalledTimes(12);
      expect(events["tag.assigned"]).toHaveBeenCalledWith({
        tag: vip,
        entityType: "deal",
        entityId: target.deal,
      });

      await expect(
        api.crmUnassignTag({
          body: { tagId: vip.id, entityType: "deal", entityId: target.deal },
          headers,
        }),
      ).resolves.toEqual({ success: true });
      expect(events["tag.unassigned"]).toHaveBeenCalledWith({
        tag: vip,
        entityType: "deal",
        entityId: target.deal,
      });
      // Removing a tag the record does not have is a no-op.
      await api.crmUnassignTag({
        body: { tagId: vip.id, entityType: "deal", entityId: target.deal },
        headers,
      });
      expect(events["tag.unassigned"]).toHaveBeenCalledTimes(1);
      const dealTags = await api.crmListRecordTags({
        query: { entityType: "deal", entityId: target.deal },
        headers,
      });
      expect(dealTags.items.map((t) => t.name)).toEqual(["Hot"]);
      // The tag and the record are untouched.
      await expect(api.crmGetTag({ query: { tagId: vip.id }, headers })).resolves.toBeTruthy();
      await expect(
        api.crmGetDeal({ query: { dealId: target.deal }, headers }),
      ).resolves.toBeTruthy();
    });

    it("removes assignments with the tag or the record, never the other side", async () => {
      const { api, headers, records, assignments, events } = await setup();
      const vip = await api.crmCreateTag({ body: { name: "VIP" }, headers });
      const keep = await api.crmCreateTag({ body: { name: "Keep" }, headers });
      const target = await records("Acme");
      for (const entityType of ["contact", "company", "deal", "activity"] as const) {
        for (const tag of [vip, keep]) {
          await api.crmAssignTag({
            body: { tagId: tag.id, entityType, entityId: target[entityType] },
            headers,
          });
        }
      }
      await api.crmDeleteTag({ body: { tagId: vip.id }, headers });
      for (const entityType of ["contact", "company", "deal", "activity"] as const) {
        await expect(assignments(entityType, vip.id), entityType).resolves.toBe(0);
        await expect(assignments(entityType, keep.id), entityType).resolves.toBe(1);
      }
      await expect(
        api.crmGetContact({ query: { contactId: target.contact }, headers }),
      ).resolves.toBeTruthy();
      // Deletes do not emit `tag.unassigned`.
      expect(events["tag.unassigned"]).not.toHaveBeenCalled();

      await api.crmDeleteContact({ body: { contactId: target.contact }, headers });
      await api.crmDeleteActivity({ body: { activityId: target.activity }, headers });
      await expect(assignments("contact", keep.id)).resolves.toBe(0);
      await expect(assignments("activity", keep.id)).resolves.toBe(0);
      await expect(assignments("company", keep.id)).resolves.toBe(1);
      await expect(api.crmGetTag({ query: { tagId: keep.id }, headers })).resolves.toBeTruthy();
    });

    it("rejects missing, other-scope and unauthorized records with the same error", async () => {
      const { api, headers, admin, records, member } = await setup();
      const tag = await api.crmCreateTag({ body: { name: "VIP" }, headers });
      const foreign = await records("Foreign", admin.as("b"));
      for (const entityType of ["contact", "company", "deal", "activity"] as const) {
        for (const entityId of ["missing", foreign[entityType]]) {
          await expect(
            rejection(api.crmAssignTag({ body: { tagId: tag.id, entityType, entityId }, headers })),
            `${entityType} ${entityId}`,
          ).resolves.toEqual(invalidReference);
        }
      }
      // A rep may assign tags and update contacts, but not companies.
      const rep = await member("rep@example.com", { a: "rep" });
      const own = await records("Own");
      await expect(
        api.crmAssignTag({
          body: { tagId: tag.id, entityType: "contact", entityId: own.contact },
          headers: rep.as("a"),
        }),
      ).resolves.toMatchObject({ entityId: own.contact });
      await expect(
        rejection(
          api.crmAssignTag({
            body: { tagId: tag.id, entityType: "company", entityId: own.company },
            headers: rep.as("a"),
          }),
        ),
      ).resolves.toEqual(invalidReference);
      // A tag of another scope does not exist here.
      const foreignTag = await api.crmCreateTag({ body: { name: "B" }, headers: admin.as("b") });
      await expect(
        rejection(
          api.crmAssignTag({
            body: { tagId: foreignTag.id, entityType: "contact", entityId: own.contact },
            headers,
          }),
        ),
      ).resolves.toEqual(tagNotFound);
    });
  });

  describe("authorization", () => {
    it("denies everything without a policy (default-deny)", async () => {
      const { api, headers } = await setup({ noPolicy: true });
      await expect(rejection(api.crmCreateTag({ body: { name: "x" }, headers }))).resolves.toEqual(
        forbidden,
      );
      await expect(rejection(api.crmListTags({ query: {}, headers }))).resolves.toEqual(forbidden);
    });

    it("requires a session", async () => {
      const { api } = await setup();
      await expect(
        rejection(api.crmListTags({ query: {}, headers: new Headers() })),
      ).resolves.toMatchObject({ status: "UNAUTHORIZED" });
    });

    it("applies tag:* and the record's own actions; hides denied tags", async () => {
      const { api, headers, member, tenancy, records } = await setup();
      const viewer = await member("viewer@example.com", { a: "viewer" });
      const rep = await member("rep@example.com", { a: "rep" });
      const tag = await api.crmCreateTag({ body: { name: "VIP" }, headers });
      const locked = await api.crmCreateTag({ body: { name: "System" }, headers });
      tenancy.locked.add(locked.id);
      const { contact } = await records("Acme");
      await api.crmAssignTag({
        body: { tagId: tag.id, entityType: "contact", entityId: contact },
        headers,
      });
      const v = viewer.as("a");

      // Viewers read tags and a readable record's tags, change nothing.
      await expect(api.crmListTags({ query: {}, headers: v })).resolves.toMatchObject({
        items: [{ name: "System" }, { name: "VIP" }],
      });
      await expect(
        api.crmListRecordTags({ query: { entityType: "contact", entityId: contact }, headers: v }),
      ).resolves.toMatchObject({ items: [{ id: tag.id }] });
      await expect(
        api.crmListTaggedRecords({ query: { tagId: tag.id, entityType: "contact" }, headers: v }),
      ).resolves.toMatchObject({ items: [{ entityId: contact }] });
      await expect(
        rejection(api.crmCreateTag({ body: { name: "New" }, headers: v })),
      ).resolves.toEqual(forbidden);
      for (const call of [
        () => api.crmUpdateTag({ body: { tagId: tag.id, name: "Renamed" }, headers: v }),
        () => api.crmDeleteTag({ body: { tagId: tag.id }, headers: v }),
        () =>
          api.crmUnassignTag({
            body: { tagId: tag.id, entityType: "contact", entityId: contact },
            headers: v,
          }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(tagNotFound);
      }
      // Listing a type's records needs that type's list action.
      await expect(
        rejection(
          api.crmListTaggedRecords({ query: { tagId: tag.id, entityType: "deal" }, headers: v }),
        ),
      ).resolves.toEqual(forbidden);
      // Reading a record's tags needs read access to the record.
      const { deal } = await records("Deal");
      await expect(
        rejection(
          api.crmListRecordTags({ query: { entityType: "deal", entityId: deal }, headers: v }),
        ),
      ).resolves.toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code });

      // A record's tags also need `tag:list`, not only read access to the record.
      const reader = await member("reader@example.com", { a: "reader" });
      await expect(
        rejection(
          api.crmListRecordTags({
            query: { entityType: "contact", entityId: contact },
            headers: reader.as("a"),
          }),
        ),
      ).resolves.toEqual(forbidden);

      // The policy sees the tag being assigned: reps cannot use locked tags.
      await expect(
        rejection(
          api.crmAssignTag({
            body: { tagId: locked.id, entityType: "contact", entityId: contact },
            headers: rep.as("a"),
          }),
        ),
      ).resolves.toEqual(tagNotFound);
      await expect(
        api.crmUnassignTag({
          body: { tagId: tag.id, entityType: "contact", entityId: contact },
          headers: rep.as("a"),
        }),
      ).resolves.toEqual({ success: true });
    });

    it("isolates scopes", async () => {
      const { api, headers, admin, records } = await setup();
      const b = admin.as("b");
      const foreign = await api.crmCreateTag({ body: { name: "Foreign" }, headers: b });
      const foreignRecords = await records("Foreign", b);
      await api.crmAssignTag({
        body: { tagId: foreign.id, entityType: "contact", entityId: foreignRecords.contact },
        headers: b,
      });
      await api.crmCreateTag({ body: { name: "Local" }, headers });
      for (const call of [
        () => api.crmGetTag({ query: { tagId: foreign.id }, headers }),
        () => api.crmUpdateTag({ body: { tagId: foreign.id, name: "Hijacked" }, headers }),
        () => api.crmDeleteTag({ body: { tagId: foreign.id }, headers }),
        () =>
          api.crmListTaggedRecords({
            query: { tagId: foreign.id, entityType: "contact" },
            headers,
          }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(tagNotFound);
      }
      await expect(
        rejection(
          api.crmListRecordTags({
            query: { entityType: "contact", entityId: foreignRecords.contact },
            headers,
          }),
        ),
      ).resolves.toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code });
      const page = await api.crmListTags({ query: {}, headers });
      expect(page.items.map((t) => t.name)).toEqual(["Local"]);
      await expect(api.crmGetTag({ query: { tagId: foreign.id }, headers: b })).resolves.toEqual(
        foreign,
      );
    });
  });

  describe("concurrency", () => {
    it("rejects an assignment whose tag or record was deleted after the check", async () => {
      const { api, headers, race, records, assignments } = await setup();
      const tag = await api.crmCreateTag({ body: { name: "Doomed" }, headers });
      const { contact, company } = await records("Acme");
      // The tag is loaded, then deleted while the record is checked.
      race.on = "contact:update";
      race.during = () => api.crmDeleteTag({ body: { tagId: tag.id }, headers });
      await expect(
        rejection(
          api.crmAssignTag({
            body: { tagId: tag.id, entityType: "contact", entityId: contact },
            headers,
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(assignments("contact", tag.id)).resolves.toBe(0);

      const kept = await api.crmCreateTag({ body: { name: "Kept" }, headers });
      race.on = "company:update";
      race.during = () => api.crmDeleteCompany({ body: { companyId: company }, headers });
      await expect(
        rejection(
          api.crmAssignTag({
            body: { tagId: kept.id, entityType: "company", entityId: company },
            headers,
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(assignments("company", kept.id)).resolves.toBe(0);
    });

    it("never duplicates an assignment when two requests race", async () => {
      const { api, headers, race, records, assignments, events } = await setup();
      const tag = await api.crmCreateTag({ body: { name: "VIP" }, headers });
      const { deal } = await records("Acme");
      const body = { tagId: tag.id, entityType: "deal" as const, entityId: deal };
      let winner: { id: string } | undefined;
      race.on = "deal:update";
      race.during = async () => {
        winner = await api.crmAssignTag({ body, headers });
      };
      const loser = await api.crmAssignTag({ body, headers });
      expect(loser.id).toBe(winner?.id);
      await expect(assignments("deal", tag.id)).resolves.toBe(1);
      expect(events["tag.assigned"]).toHaveBeenCalledTimes(1);
    });

    it("rejects a duplicate tag created concurrently", async () => {
      const { api, headers, race, db } = await setup();
      race.on = "tag:create";
      race.during = () => api.crmCreateTag({ body: { name: "Race" }, headers });
      await expect(
        rejection(api.crmCreateTag({ body: { name: "RACE" }, headers })),
      ).resolves.toEqual(duplicateTag);
      await expect(
        db.count({ model: CRM_MODELS.tag, where: [{ field: "slug", value: "race" }] }),
      ).resolves.toBe(1);
    });

    it("answers 404 when the tag was deleted before a rename", async () => {
      const { api, headers, race } = await setup();
      const tag = await api.crmCreateTag({ body: { name: "Old" }, headers });
      race.on = "tag:update";
      race.during = () => api.crmDeleteTag({ body: { tagId: tag.id }, headers });
      await expect(
        rejection(api.crmUpdateTag({ body: { tagId: tag.id, name: "New" }, headers })),
      ).resolves.toEqual(tagNotFound);
    });
  });
});

describe("tags with only some record modules", () => {
  it("treats record types of disabled modules as missing", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ tags: true, authorize: () => true })],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    const tag = await api.crmCreateTag({ body: { name: "VIP" }, headers });
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    await api.crmAssignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: contact.id },
      headers,
    });
    for (const entityType of ["company", "deal", "activity"] as const) {
      await expect(
        rejection(
          api.crmAssignTag({ body: { tagId: tag.id, entityType, entityId: "x" }, headers }),
        ),
        entityType,
      ).resolves.toEqual(invalidReference);
      await expect(
        api.crmListTaggedRecords({ query: { tagId: tag.id, entityType }, headers }),
      ).resolves.toEqual({ items: [], nextCursor: null });
    }
    // Deleting the tag works without the disabled modules' join tables.
    await api.crmDeleteTag({ body: { tagId: tag.id }, headers });
    await expect(
      api.crmListRecordTags({ query: { entityType: "contact", entityId: contact.id }, headers }),
    ).resolves.toEqual({ items: [], nextCursor: null });
  });
});
