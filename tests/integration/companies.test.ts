import { getAuthTables } from "better-auth/db";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ACTIVITY_TYPES,
  CRM_DEFAULT_SCOPE_ID,
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmAuthorize,
  type CrmScopeOptions,
  crm,
} from "../../src";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestAdapters,
} from "../helpers/test-instance";

const TENANT_HEADER = "x-tenant-id";

const lifecycle = {
  models: {
    company: {
      stages: ["prospect", "customer", { id: "churned", final: true }],
      transitions: { prospect: ["customer"], customer: ["churned"] },
    },
    deal: { stages: ["open", "won"] },
  },
} as const;

/**
 * Application-defined tenancy (no Better Auth organization plugin): a trusted
 * server-side membership table; the client selects a tenant with a header
 * and the resolver verifies it.
 */
function appTenancy() {
  const members = new Map<string, Map<string, "admin" | "rep" | "viewer">>();
  const scope: CrmScopeOptions = {
    resolve: ({ session, headers }) => {
      const requested = headers?.get(TENANT_HEADER);
      if (!requested) return null;
      return members.get(session.user.id)?.has(requested) ? requested : null;
    },
    // Owners must be members of the tenant (same membership data as `resolve`).
    isUserInScope: ({ userId, scopeId }) => members.get(userId)?.has(scopeId) === true,
  };
  const roleOf = (userId: string, tenant: string) => members.get(userId)?.get(tenant);
  /**
   * admin: everything; rep: create companies and work on the companies they own;
   * viewer: read/list companies. Assignment only to members of the tenant.
   */
  const authorize: CrmAuthorize = ({ action, session, scope: tenant, entity, targetUserId }) => {
    const role = roleOf(session.user.id, tenant);
    if (!role) return false;
    if (targetUserId != null && !roleOf(targetUserId, tenant)) return false;
    if (role === "admin") return true;
    if (action === "company:read" || action === "company:list") return true;
    if (role !== "rep") return false;
    if (action === "company:create" || action === "contact:create") return true;
    if (action === "company:update") return entity?.ownerUserId === session.user.id;
    return false;
  };
  return { members, scope, authorize, roleOf };
}

function codeOf(error: unknown): unknown {
  return (error as { body?: { code?: unknown } }).body?.code;
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status: unknown; body: { code: string; message: string } },
  );
  return { status: error.status, code: error.body.code, message: error.body.message };
}

describe.each(getTestAdapters())("companies API on %s", (adapter) => {
  async function setup(authorizeOverride?: CrmAuthorize | null) {
    const tenancy = appTenancy();
    const authorize =
      authorizeOverride === null ? undefined : vi.fn(authorizeOverride ?? tenancy.authorize);
    const events = {
      "company.created": vi.fn(),
      "company.updated": vi.fn(),
      "company.deleted": vi.fn(),
      "lifecycle.stageChanged": vi.fn(),
    };
    const options = {
      companies: true,
      deals: true,
      activities: true,
      notes: true,
      tags: true,
      lifecycle,
      scope: tenancy.scope,
      events,
      ...(authorize ? { authorize } : {}),
    } as const;
    const instance = await createCrmTestInstance(adapter, { plugins: [crm(options)] });
    const { auth } = instance;
    async function member(email: string, roles: Record<string, "admin" | "rep" | "viewer">) {
      await auth.api.signUpEmail({ body: { email, password: "password1234", name: email } });
      const { headers, res } = await instance.signInWithUser(email, "password1234");
      tenancy.members.set(res.user.id, new Map(Object.entries(roles)));
      const as = (tenant: string) => {
        const h = new Headers(headers);
        h.set(TENANT_HEADER, tenant);
        return h;
      };
      return { id: res.user.id, headers, as };
    }
    const admin = await member("admin@a.example", { "tenant-a": "admin", "tenant-b": "admin" });
    return { ...instance, tenancy, authorize, events, member, admin };
  }

  describe("CRUD", () => {
    it("creates, reads, lists, updates and deletes a company", async () => {
      const { auth, db, admin, events } = await setup();
      const headers = admin.as("tenant-a");
      const created = await auth.api.crmCreateCompany({
        body: {
          name: "  Acme Corp ",
          description: "Rockets",
          domain: "ACME.com",
          industry: "Aerospace",
          website: "https://acme.example/about",
          phone: "+1 555 0100",
        },
        headers,
      });
      expect(created).toMatchObject({
        scopeId: "tenant-a",
        name: "Acme Corp",
        domain: "acme.com",
        industry: "Aerospace",
        website: "https://acme.example/about",
        phone: "+1 555 0100",
        lifecycleStage: "prospect",
      });
      expect(created.ownerUserId ?? null).toBeNull();
      expect(events["company.created"]).toHaveBeenCalledWith({
        company: expect.objectContaining({ id: created.id }),
      });
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "company", recordId: created.id, from: null }),
      );

      await expect(
        auth.api.crmGetCompany({ query: { companyId: created.id }, headers }),
      ).resolves.toMatchObject({ id: created.id, name: "Acme Corp" });
      const page = await auth.api.crmListCompanies({ query: {}, headers });
      expect(page.items.map((a) => a.id)).toEqual([created.id]);

      const updated = await auth.api.crmUpdateCompany({
        body: { companyId: created.id, industry: "Space", phone: null, lifecycleStage: "customer" },
        headers,
      });
      expect(updated).toMatchObject({ industry: "Space", phone: null, lifecycleStage: "customer" });
      expect(events["company.updated"]).toHaveBeenLastCalledWith({
        company: expect.objectContaining({ id: created.id }),
        changes: ["industry", "phone", "lifecycleStage"],
      });

      await expect(
        auth.api.crmDeleteCompany({ body: { companyId: created.id }, headers }),
      ).resolves.toEqual({ success: true });
      expect(events["company.deleted"]).toHaveBeenCalledWith({
        companyId: created.id,
        scopeId: "tenant-a",
      });
      await expect(
        db.count({ model: CRM_MODELS.company, where: [{ field: "id", value: created.id }] }),
      ).resolves.toBe(0);
    });

    it("records activities with field names only", async () => {
      const { auth, db, admin } = await setup();
      const headers = admin.as("tenant-a");
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      await auth.api.crmUpdateCompany({
        body: { companyId: company.id, phone: "+49 30 1234567", description: "secret plans" },
        headers,
      });
      const activities = await db.findMany<{
        type: string;
        scopeId: string;
        actorUserId: string;
        properties: unknown;
      }>({
        model: CRM_MODELS.activity,
        where: [{ field: "companyId", value: company.id }],
        sortBy: { field: "occurredAt", direction: "asc" },
      });
      expect(activities.map((a) => a.type)).toEqual([
        CRM_ACTIVITY_TYPES.companyCreated,
        CRM_ACTIVITY_TYPES.companyUpdated,
      ]);
      expect(activities.every((a) => a.scopeId === "tenant-a" && a.actorUserId === admin.id)).toBe(
        true,
      );
      // Properties only: ids and timestamps can contain any digits.
      const serialized = JSON.stringify(activities.map((a) => a.properties));
      expect(serialized).not.toContain("1234567");
      expect(serialized).not.toContain("secret plans");
    });

    it("is a no-op when nothing changes", async () => {
      const { auth, admin, events } = await setup();
      const headers = admin.as("tenant-a");
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const same = await auth.api.crmUpdateCompany({
        body: { companyId: company.id, name: "Acme", lifecycleStage: "prospect" },
        headers,
      });
      expect(same.updatedAt).toEqual(company.updatedAt);
      expect(events["company.updated"]).not.toHaveBeenCalled();
    });

    it("enforces configured lifecycle transitions", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const move = (lifecycleStage: "prospect" | "customer" | "churned") =>
        auth.api.crmUpdateCompany({ body: { companyId: company.id, lifecycleStage }, headers });
      await expect(move("churned")).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code },
      });
      await expect(move("customer")).resolves.toMatchObject({ lifecycleStage: "customer" });
      await expect(move("churned")).resolves.toMatchObject({ lifecycleStage: "churned" });
      await expect(move("customer")).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code },
      });
    });

    it.each([
      ["missing name", {}],
      ["empty name", { name: "   " }],
      ["oversized name", { name: "x".repeat(201) }],
      ["invalid domain", { name: "A", domain: "https://acme.com/path" }],
      ["invalid website", { name: "A", website: "ftp://acme.com" }],
      ["website without scheme", { name: "A", website: "acme.com" }],
      ["invalid phone", { name: "A", phone: "call me" }],
      ["empty owner", { name: "A", ownerUserId: "" }],
      ["unknown stage", { name: "A", lifecycleStage: "vip" }],
    ])("rejects invalid create input: %s", async (_label, body) => {
      const { auth, admin } = await setup();
      await expect(
        auth.api.crmCreateCompany({ body: body as never, headers: admin.as("tenant-a") }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects invalid updates and cannot clear the name", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      for (const body of [
        { companyId: company.id, name: null },
        { companyId: company.id, name: "" },
        { companyId: company.id, website: "not a url" },
        { companyId: "" },
      ]) {
        await expect(
          auth.api.crmUpdateCompany({ body: body as never, headers }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });

    it("strips protected fields on create and update (mass assignment)", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      const company = await auth.api.crmCreateCompany({
        body: {
          name: "Acme",
          id: "chosen",
          scopeId: "tenant-b",
          createdAt: new Date(0),
        } as never,
        headers,
      });
      expect(company.id).not.toBe("chosen");
      expect(company.scopeId).toBe("tenant-a");
      expect(new Date(company.createdAt).getTime()).toBeGreaterThan(0);
      const updated = await auth.api.crmUpdateCompany({
        body: { companyId: company.id, scopeId: "tenant-b", name: "Acme 2" } as never,
        headers,
      });
      expect(updated).toMatchObject({ scopeId: "tenant-a", name: "Acme 2" });
    });
  });

  describe("list", () => {
    it("filters, paginates newest first and stays in the scope", async () => {
      const { auth, admin, member } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const headers = admin.as("tenant-a");
      const ids: Record<string, string> = {};
      for (const [name, domain, industry, owner] of [
        ["a1", "a1.example", "Retail", rep.id],
        ["a2", "a2.example", "Retail", undefined],
        ["a3", "a3.example", "Energy", rep.id],
      ] as const) {
        const company = await auth.api.crmCreateCompany({
          body: { name, domain, industry, ...(owner ? { ownerUserId: owner } : {}) },
          headers,
        });
        ids[name] = company.id;
      }
      await auth.api.crmCreateCompany({
        body: { name: "b1", domain: "a1.example", industry: "Retail" },
        headers: admin.as("tenant-b"),
      });

      const idsOf = (page: { items: { id: string }[] }) => page.items.map((a) => a.id).sort();
      const all = await auth.api.crmListCompanies({ query: {}, headers });
      expect(idsOf(all)).toEqual(Object.values(ids).sort());
      expect(all.items.every((a) => a.scopeId === "tenant-a")).toBe(true);
      const retail = await auth.api.crmListCompanies({ query: { industry: "Retail" }, headers });
      expect(idsOf(retail)).toEqual([ids.a1, ids.a2].sort());
      const owned = await auth.api.crmListCompanies({ query: { ownerUserId: rep.id }, headers });
      expect(idsOf(owned)).toEqual([ids.a1, ids.a3].sort());
      const byDomain = await auth.api.crmListCompanies({
        query: { domain: "A1.EXAMPLE" },
        headers,
      });
      expect(idsOf(byDomain)).toEqual([ids.a1]);
      const tampered = await auth.api.crmListCompanies({
        query: { scopeId: "tenant-b" } as never,
        headers,
      });
      expect(idsOf(tampered)).toEqual(Object.values(ids).sort());

      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await auth.api.crmListCompanies({
          query: { limit: 2, ...(cursor ? { cursor } : {}) },
          headers,
        });
        seen.push(...page.items.map((a) => a.id));
        cursor = page.nextCursor ?? undefined;
        pages++;
      } while (cursor);
      expect(pages).toBe(2);
      expect(seen.sort()).toEqual(Object.values(ids).sort());
    });

    it("works over HTTP and rejects invalid filters and cursors", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      await auth.api.crmCreateCompany({ body: { name: "a" }, headers });
      await auth.api.crmCreateCompany({ body: { name: "b" }, headers });
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/company/list?limit=1", { headers }),
      );
      expect(response.status).toBe(200);
      const page = (await response.json()) as { items: unknown[]; nextCursor: string | null };
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toEqual(expect.any(String));
      for (const query of [{ limit: 101 }, { domain: "not a domain" }, { createdAfter: "x" }]) {
        await expect(
          auth.api.crmListCompanies({ query: query as never, headers }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
      const error = await auth.api
        .crmListCompanies({ query: { cursor: "bm9wZQ" }, headers })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(CRM_ERROR_CODES.INVALID_CURSOR.code);
    });
  });

  describe("authorization", () => {
    it("denies every company action without a policy", async () => {
      const { auth, db, admin } = await setup(null);
      const headers = admin.as("tenant-a");
      const company = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.company,
        data: { scopeId: "tenant-a", name: "Acme" },
      });
      await expect(
        auth.api.crmCreateCompany({ body: { name: "x" }, headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(auth.api.crmListCompanies({ query: {}, headers })).rejects.toMatchObject({
        status: "FORBIDDEN",
      });
      for (const call of [
        () => auth.api.crmGetCompany({ query: { companyId: company.id }, headers }),
        () => auth.api.crmUpdateCompany({ body: { companyId: company.id, name: "x" }, headers }),
        () => auth.api.crmDeleteCompany({ body: { companyId: company.id }, headers }),
      ]) {
        await expect(call()).rejects.toMatchObject({
          status: "NOT_FOUND",
          body: { code: CRM_ERROR_CODES.COMPANY_NOT_FOUND.code },
        });
      }
    });

    it("requires a session", async () => {
      const { auth } = await setup();
      await expect(auth.api.crmCreateCompany({ body: { name: "x" } })).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/company/list"),
      );
      expect(response.status).toBe(401);
    });

    it("applies create/read/update/delete permissions per role", async () => {
      const { auth, admin, member } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const viewer = await member("viewer@a.example", { "tenant-a": "viewer" });
      const others = await auth.api.crmCreateCompany({
        body: { name: "Admin's" },
        headers: admin.as("tenant-a"),
      });
      const mine = await auth.api.crmCreateCompany({
        body: { name: "Rep's" },
        headers: rep.as("tenant-a"),
      });
      // The rep creates without an owner (assigning needs company:assign) …
      expect(mine.ownerUserId ?? null).toBeNull();
      await auth.api.crmUpdateCompany({
        body: { companyId: mine.id, ownerUserId: rep.id },
        headers: admin.as("tenant-a"),
      });
      // … then may update the companies they own, but not others, and never delete.
      await expect(
        auth.api.crmUpdateCompany({
          body: { companyId: mine.id, industry: "Retail" },
          headers: rep.as("tenant-a"),
        }),
      ).resolves.toMatchObject({ industry: "Retail" });
      await expect(
        auth.api.crmUpdateCompany({
          body: { companyId: others.id, industry: "Retail" },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.COMPANY_NOT_FOUND.code } });
      await expect(
        auth.api.crmDeleteCompany({ body: { companyId: mine.id }, headers: rep.as("tenant-a") }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });

      // The viewer reads and lists, nothing else.
      await expect(
        auth.api.crmGetCompany({ query: { companyId: others.id }, headers: viewer.as("tenant-a") }),
      ).resolves.toMatchObject({ id: others.id });
      await expect(
        auth.api.crmListCompanies({ query: {}, headers: viewer.as("tenant-a") }),
      ).resolves.toMatchObject({ items: expect.any(Array) });
      await expect(
        auth.api.crmCreateCompany({ body: { name: "x" }, headers: viewer.as("tenant-a") }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmUpdateCompany({
          body: { companyId: others.id, name: "x" },
          headers: viewer.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
    });

    it("authorizes ownership assignment separately and validates the owner", async () => {
      const { auth, db, admin, member, authorize } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const outsider = await member("out@b.example", { "tenant-b": "admin" });
      const headers = admin.as("tenant-a");

      // A rep cannot assign, neither on create nor on update of an owned company.
      await expect(
        auth.api.crmCreateCompany({
          body: { name: "x", ownerUserId: rep.id },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      const company = await auth.api.crmCreateCompany({
        body: { name: "Acme", ownerUserId: rep.id },
        headers,
      });
      await expect(
        auth.api.crmUpdateCompany({
          body: { companyId: company.id, ownerUserId: null },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });

      // Assignment to a user outside the tenant is refused by the policy;
      // to a missing user, by validation.
      await expect(
        auth.api.crmUpdateCompany({
          body: { companyId: company.id, ownerUserId: outsider.id },
          headers,
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmCreateCompany({ body: { name: "x", ownerUserId: "missing" }, headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });

      const unassigned = await auth.api.crmUpdateCompany({
        body: { companyId: company.id, ownerUserId: null },
        headers,
      });
      expect(unassigned.ownerUserId).toBeNull();
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "company:assign",
          scope: "tenant-a",
          targetUserId: null,
          entity: expect.objectContaining({ type: "company", id: company.id, scopeId: "tenant-a" }),
        }),
      );
      const changes = await db.findMany<{ properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "companyId", value: company.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.companyOwnerChanged },
        ],
      });
      expect(changes.map((a) => a.properties)).toEqual([{ from: rep.id, to: null }]);
    });

    it("rejects owners that are not existing users", async () => {
      const { auth, admin } = await setup(() => true);
      await expect(
        auth.api.crmCreateCompany({
          body: { name: "x", ownerUserId: "missing" },
          headers: admin.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    });
  });

  describe("scope isolation", () => {
    it("conceals and protects companies of other scopes", async () => {
      const { auth, admin, member } = await setup();
      const alice = await member("alice@a.example", { "tenant-a": "admin" });
      const theirs = await auth.api.crmCreateCompany({
        body: { name: "B-corp" },
        headers: admin.as("tenant-b"),
      });
      const headers = alice.as("tenant-a");
      const missing = await rejection(
        auth.api.crmGetCompany({ query: { companyId: "missing" }, headers }),
      );
      expect(missing).toMatchObject({ status: "NOT_FOUND", code: "COMPANY_NOT_FOUND" });
      for (const call of [
        () => auth.api.crmGetCompany({ query: { companyId: theirs.id }, headers }),
        () =>
          auth.api.crmUpdateCompany({ body: { companyId: theirs.id, name: "hacked" }, headers }),
        () => auth.api.crmDeleteCompany({ body: { companyId: theirs.id }, headers }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(missing);
      }
      // Even a member of both tenants only sees the tenant of the request.
      await expect(
        rejection(
          auth.api.crmGetCompany({
            query: { companyId: theirs.id },
            headers: admin.as("tenant-a"),
          }),
        ),
      ).resolves.toEqual(missing);
      await expect(
        auth.api.crmGetCompany({ query: { companyId: theirs.id }, headers: admin.as("tenant-b") }),
      ).resolves.toMatchObject({ name: "B-corp" });
    });

    it("cannot be steered by headers, body or query", async () => {
      const { auth, admin, member } = await setup();
      const alice = await member("alice@a.example", { "tenant-a": "admin" });
      // A tenant the caller is not a member of: not resolved.
      await expect(
        auth.api.crmListCompanies({ query: {}, headers: alice.as("tenant-b") }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
      // No tenant selected: not resolved.
      await expect(
        auth.api.crmCreateCompany({ body: { name: "x" }, headers: alice.headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
      // Body/query scope is ignored.
      const created = await auth.api.crmCreateCompany({
        body: { name: "x", scopeId: "tenant-b" } as never,
        headers: alice.as("tenant-a"),
      });
      expect(created.scopeId).toBe("tenant-a");
      const theirs = await auth.api.crmListCompanies({
        query: { scopeId: "tenant-b" } as never,
        headers: admin.as("tenant-b"),
      });
      expect(theirs.items.map((a) => a.id)).not.toContain(created.id);
    });

    it("works in single-tenant mode without any scope configuration", async () => {
      const { auth, signInWithTestUser } = await createCrmTestInstance(adapter, {
        plugins: [crm({ companies: true, authorize: () => true })],
      });
      const { headers } = await signInWithTestUser();
      const company = await auth.api.crmCreateCompany({
        body: { name: "Acme", scopeId: "other" } as never,
        headers,
      });
      expect(company.scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
      expect(company).not.toHaveProperty("lifecycleStage");
      const page = await auth.api.crmListCompanies({ query: {}, headers });
      expect(page.items.map((a) => a.id)).toEqual([company.id]);
    });
  });

  describe("contact relationship", () => {
    async function withCompanies() {
      const ctx = await setup();
      const headers = ctx.admin.as("tenant-a");
      const acme = await ctx.auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const globex = await ctx.auth.api.crmCreateCompany({ body: { name: "Globex" }, headers });
      const foreign = await ctx.auth.api.crmCreateCompany({
        body: { name: "Foreign" },
        headers: ctx.admin.as("tenant-b"),
      });
      return { ...ctx, headers, acme, globex, foreign };
    }

    it("creates, moves, detaches and lists contacts of a company", async () => {
      const { auth, db, headers, acme, globex } = await withCompanies();
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", companyId: acme.id },
        headers,
      });
      expect(contact.companyId).toBe(acme.id);
      const loner = await auth.api.crmCreateContact({ body: { firstName: "Solo" }, headers });
      expect(loner.companyId ?? null).toBeNull();

      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers }),
      ).resolves.toMatchObject({ companyId: acme.id });
      const ofAcme = await auth.api.crmListContacts({ query: { companyId: acme.id }, headers });
      expect(ofAcme.items.map((c) => c.id)).toEqual([contact.id]);

      const moved = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, companyId: globex.id },
        headers,
      });
      expect(moved.companyId).toBe(globex.id);
      const detached = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, companyId: null },
        headers,
      });
      expect(detached.companyId).toBeNull();

      const changes = await db.findMany<{ properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "contactId", value: contact.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.contactCompanyChanged },
        ],
        sortBy: { field: "occurredAt", direction: "asc" },
      });
      expect(changes.map((a) => a.properties)).toEqual([
        { from: acme.id, to: globex.id },
        { from: globex.id, to: null },
      ]);
    });

    it("keeps the company on unrelated updates and leaves it intact when the contact is deleted", async () => {
      const { auth, headers, acme } = await withCompanies();
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", companyId: acme.id },
        headers,
      });
      const updated = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, jobTitle: "CTO", firstName: "Ada L." },
        headers,
      });
      expect(updated).toMatchObject({ jobTitle: "CTO", companyId: acme.id });
      await auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers });
      await expect(
        auth.api.crmGetCompany({ query: { companyId: acme.id }, headers }),
      ).resolves.toMatchObject({ id: acme.id, name: "Acme" });
    });

    it("lets a contact be detached without read access to its company", async () => {
      const { auth, db, admin } = await setup(({ action }) => action.startsWith("contact:"));
      const headers = admin.as("tenant-a");
      const hidden = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.company,
        data: { scopeId: "tenant-a", name: "Hidden" },
      });
      const contact = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "tenant-a", firstName: "Ada", companyId: hidden.id },
      });
      await expect(
        auth.api.crmUpdateContact({ body: { contactId: contact.id, companyId: null }, headers }),
      ).resolves.toMatchObject({ companyId: null });
    });

    it("rejects missing and cross-scope companies", async () => {
      const { auth, headers, acme, foreign } = await withCompanies();
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", companyId: acme.id },
        headers,
      });
      for (const companyId of [foreign.id, "missing"]) {
        await expect(
          auth.api.crmCreateContact({ body: { firstName: "B", companyId }, headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
        await expect(
          auth.api.crmUpdateContact({ body: { contactId: contact.id, companyId }, headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      }
      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers }),
      ).resolves.toMatchObject({ companyId: acme.id });
      // Filtering by another scope's company cannot reach its contacts.
      const foreignContacts = await auth.api.crmListContacts({
        query: { companyId: foreign.id },
        headers,
      });
      expect(foreignContacts.items).toEqual([]);
    });

    it("requires read access to the company (both sides of the relationship)", async () => {
      // May do everything with contacts, but may not read companies.
      const { auth, db, admin } = await setup(({ action }) => action.startsWith("contact:"));
      const headers = admin.as("tenant-a");
      const hidden = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.company,
        data: { scopeId: "tenant-a", name: "Hidden" },
      });
      await expect(
        auth.api.crmCreateContact({ body: { firstName: "x", companyId: hidden.id }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      const contact = await auth.api.crmCreateContact({ body: { firstName: "x" }, headers });
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, companyId: hidden.id },
          headers,
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    });

    it("keeps contacts and deals when their company is deleted", async () => {
      const { auth, db, headers, acme, globex, admin } = await withCompanies();
      const attached = await auth.api.crmCreateContact({
        body: { firstName: "Ada", companyId: acme.id },
        headers,
      });
      const other = await auth.api.crmCreateContact({
        body: { firstName: "Grace", companyId: globex.id },
        headers,
      });
      const deal = await auth.api.crmCreateDeal({
        body: { name: "Big", companyId: acme.id },
        headers,
      });
      const tag = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.tag,
        data: { scopeId: "tenant-a", name: "VIP", slug: "vip" },
      });
      for (const company of [acme, globex]) {
        await db.create({
          model: CRM_MODELS.note,
          data: { scopeId: "tenant-a", companyId: company.id, content: "note" },
        });
        await db.create({
          model: CRM_MODELS.companyTag,
          data: { companyId: company.id, tagId: tag.id },
        });
      }

      await expect(
        auth.api.crmDeleteCompany({ body: { companyId: acme.id }, headers }),
      ).resolves.toEqual({ success: true });

      // Contacts and deals survive, detached.
      await expect(
        auth.api.crmGetContact({ query: { contactId: attached.id }, headers }),
      ).resolves.toMatchObject({ id: attached.id, companyId: null });
      const storedDeal = await db.findOne<{ companyId?: string | null }>({
        model: CRM_MODELS.deal,
        where: [{ field: "id", value: deal.id }],
      });
      expect(storedDeal?.companyId ?? null).toBeNull();
      // The company's own rows are gone; other companies' rows are untouched.
      for (const model of [CRM_MODELS.activity, CRM_MODELS.note, CRM_MODELS.companyTag]) {
        await expect(
          db.count({ model, where: [{ field: "companyId", value: acme.id }] }),
          model,
        ).resolves.toBe(0);
        await expect(
          db.count({ model, where: [{ field: "companyId", value: globex.id }] }),
          model,
        ).resolves.toBeGreaterThan(0);
      }
      await expect(
        auth.api.crmGetContact({ query: { contactId: other.id }, headers }),
      ).resolves.toMatchObject({ companyId: globex.id });
      for (const [model, id] of [
        [CRM_MODELS.tag, tag.id],
        ["user", admin.id],
      ] as const) {
        await expect(
          db.findOne({ model, where: [{ field: "id", value: id }] }),
          model,
        ).resolves.toBeTruthy();
      }
    });

    it("does not touch other scopes when a company is deleted", async () => {
      const { auth, admin, acme, foreign } = await withCompanies();
      const theirs = await auth.api.crmCreateContact({
        body: { firstName: "Theirs", companyId: foreign.id },
        headers: admin.as("tenant-b"),
      });
      await auth.api.crmDeleteCompany({
        body: { companyId: acme.id },
        headers: admin.as("tenant-a"),
      });
      await expect(
        auth.api.crmGetContact({ query: { contactId: theirs.id }, headers: admin.as("tenant-b") }),
      ).resolves.toMatchObject({ companyId: foreign.id });
      await expect(
        auth.api.crmGetCompany({ query: { companyId: foreign.id }, headers: admin.as("tenant-b") }),
      ).resolves.toMatchObject({ id: foreign.id });
    });
  });
});

describe("companies configuration", () => {
  it("registers no company endpoints unless companies are enabled", async () => {
    const { auth } = await createCrmTestInstance(getDefaultTestAdapter(), { plugins: [crm()] });
    expect("crmCreateCompany" in auth.api).toBe(false);
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/company/list"),
    );
    expect(response.status).toBe(404);
  });

  it("rejects company references on contacts when companies are disabled", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    await expect(
      auth.api.crmCreateContact({ body: { firstName: "A", companyId: "acc_1" }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    const contact = await auth.api.crmCreateContact({ body: { firstName: "A" }, headers });
    expect(contact).not.toHaveProperty("companyId");
    // Clearing a non-existent relation is a no-op; filtering matches nothing.
    await expect(
      auth.api.crmUpdateContact({ body: { contactId: contact.id, companyId: null }, headers }),
    ).resolves.toMatchObject({ id: contact.id });
    await expect(
      auth.api.crmListContacts({ query: { companyId: "acc_1" }, headers }),
    ).resolves.toEqual({ items: [], nextCursor: null });
  });

  it("works with contacts disabled", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ contacts: false, companies: true, authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    expect("crmCreateContact" in auth.api).toBe(false);
    const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
    await expect(
      auth.api.crmDeleteCompany({ body: { companyId: company.id }, headers }),
    ).resolves.toEqual({ success: true });
  });
});

/**
 * The CRM business entity is "company" precisely so it never shadows,
 * collides with or alters Better Auth's own `account` model (a user's
 * sign-in methods). See ADR 0020.
 */
describe("Better Auth account model compatibility", () => {
  const fullConfig = {
    companies: true,
    deals: true,
    activities: true,
    notes: true,
    tags: true,
    lifecycle: {
      models: { company: { stages: ["prospect", "customer"] }, deal: { stages: ["a"] } },
    },
    authorize: () => true,
  } as const;
  const BETTER_AUTH_MODELS = ["user", "session", "account", "verification"];

  it("adds only crm-prefixed models and never references Better Auth's account model", () => {
    const { schema } = crm(fullConfig);
    expect(Object.keys(schema)).toContain("crmCompany");
    expect(Object.keys(schema)).toContain("crmCompanyTag");
    for (const [model, table] of Object.entries(schema)) {
      expect(model.startsWith("crm"), model).toBe(true);
      expect(BETTER_AUTH_MODELS).not.toContain(model);
      for (const [field, attribute] of Object.entries(table.fields)) {
        expect(attribute.references?.model, `${model}.${field}`).not.toBe("account");
      }
    }
  });

  it("leaves Better Auth's resolved account table definition unchanged", () => {
    const shape = (options: Parameters<typeof getAuthTables>[0]) =>
      JSON.stringify(getAuthTables(options).account);
    expect(shape({ plugins: [crm(fullConfig)] })).toBe(shape({}));
  });

  it("adds only crm-prefixed endpoints and keeps Better Auth's account endpoints", async () => {
    const plain = await createCrmTestInstance(getDefaultTestAdapter(), {});
    const withCrm = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm(fullConfig)],
    });
    const plainApi = plain.auth.api as Record<string, { path?: string }>;
    const crmApi = withCrm.auth.api as Record<string, { path?: string }>;
    for (const [key, endpoint] of Object.entries(plainApi)) {
      expect(crmApi[key]?.path, key).toBe(endpoint.path);
    }
    const added = Object.keys(crmApi).filter((key) => !(key in plainApi));
    expect(added.length).toBeGreaterThan(0);
    for (const key of added) {
      expect(key.startsWith("crm"), key).toBe(true);
      const path = crmApi[key]?.path;
      if (path !== undefined) expect(path.startsWith("/crm/"), path).toBe(true);
    }
  });

  it("does not read or write Better Auth accounts during company operations", async () => {
    const { auth, db, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm(fullConfig)],
    });
    const { headers, user } = await signInWithTestUser();
    const before = await db.findMany({
      model: "account",
      where: [{ field: "userId", value: user.id }],
    });
    expect(before.length).toBeGreaterThan(0); // the credential sign-in method

    const company = await auth.api.crmCreateCompany({
      body: { name: "Acme", ownerUserId: user.id },
      headers,
    });
    await auth.api.crmUpdateCompany({ body: { companyId: company.id, name: "Acme 2" }, headers });
    await auth.api.crmCreateContact({ body: { firstName: "Ada", companyId: company.id }, headers });
    await auth.api.crmDeleteCompany({ body: { companyId: company.id }, headers });

    await expect(
      db.findMany({ model: "account", where: [{ field: "userId", value: user.id }] }),
    ).resolves.toEqual(before);
    const accounts = await auth.api.listUserAccounts({ headers });
    expect(accounts.map((a: { providerId: string }) => a.providerId)).toContain("credential");
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/list-accounts", { headers }),
    );
    expect(response.status).toBe(200);
  });
});
