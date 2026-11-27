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
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

const TENANT_HEADER = "x-tenant-id";

const lifecycle = {
  models: {
    account: {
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
  };
  const roleOf = (userId: string, tenant: string) => members.get(userId)?.get(tenant);
  /**
   * admin: everything; rep: create accounts and work on the accounts they own;
   * viewer: read/list accounts. Assignment only to members of the tenant.
   */
  const authorize: CrmAuthorize = ({ action, session, scope: tenant, entity, targetUserId }) => {
    const role = roleOf(session.user.id, tenant);
    if (!role) return false;
    if (targetUserId != null && !roleOf(targetUserId, tenant)) return false;
    if (role === "admin") return true;
    if (action === "account:read" || action === "account:list") return true;
    if (role !== "rep") return false;
    if (action === "account:create" || action === "contact:create") return true;
    if (action === "account:update") return entity?.ownerUserId === session.user.id;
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

describe.each(getTestAdapters())("accounts API on %s", (adapter) => {
  async function setup(authorizeOverride?: CrmAuthorize | null) {
    const tenancy = appTenancy();
    const authorize =
      authorizeOverride === null ? undefined : vi.fn(authorizeOverride ?? tenancy.authorize);
    const events = {
      "account.created": vi.fn(),
      "account.updated": vi.fn(),
      "account.deleted": vi.fn(),
      "lifecycle.stageChanged": vi.fn(),
    };
    const options = {
      accounts: true,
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
    it("creates, reads, lists, updates and deletes an account", async () => {
      const { auth, db, admin, events } = await setup();
      const headers = admin.as("tenant-a");
      const created = await auth.api.crmCreateAccount({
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
      expect(events["account.created"]).toHaveBeenCalledWith({
        account: expect.objectContaining({ id: created.id }),
      });
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "account", recordId: created.id, from: null }),
      );

      await expect(
        auth.api.crmGetAccount({ query: { accountId: created.id }, headers }),
      ).resolves.toMatchObject({ id: created.id, name: "Acme Corp" });
      const page = await auth.api.crmListAccounts({ query: {}, headers });
      expect(page.items.map((a) => a.id)).toEqual([created.id]);

      const updated = await auth.api.crmUpdateAccount({
        body: { accountId: created.id, industry: "Space", phone: null, lifecycleStage: "customer" },
        headers,
      });
      expect(updated).toMatchObject({ industry: "Space", phone: null, lifecycleStage: "customer" });
      expect(events["account.updated"]).toHaveBeenLastCalledWith({
        account: expect.objectContaining({ id: created.id }),
        changes: ["industry", "phone", "lifecycleStage"],
      });

      await expect(
        auth.api.crmDeleteAccount({ body: { accountId: created.id }, headers }),
      ).resolves.toEqual({ success: true });
      expect(events["account.deleted"]).toHaveBeenCalledWith({
        accountId: created.id,
        scopeId: "tenant-a",
      });
      await expect(
        db.count({ model: CRM_MODELS.account, where: [{ field: "id", value: created.id }] }),
      ).resolves.toBe(0);
    });

    it("records activities with field names only", async () => {
      const { auth, db, admin } = await setup();
      const headers = admin.as("tenant-a");
      const account = await auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
      await auth.api.crmUpdateAccount({
        body: { accountId: account.id, phone: "+49 30 1234567", description: "secret plans" },
        headers,
      });
      const activities = await db.findMany<{ type: string; scopeId: string; actorUserId: string }>({
        model: CRM_MODELS.activity,
        where: [{ field: "accountId", value: account.id }],
        sortBy: { field: "occurredAt", direction: "asc" },
      });
      expect(activities.map((a) => a.type)).toEqual([
        CRM_ACTIVITY_TYPES.accountCreated,
        CRM_ACTIVITY_TYPES.accountUpdated,
      ]);
      expect(activities.every((a) => a.scopeId === "tenant-a" && a.actorUserId === admin.id)).toBe(
        true,
      );
      const serialized = JSON.stringify(activities);
      expect(serialized).not.toContain("1234567");
      expect(serialized).not.toContain("secret plans");
    });

    it("is a no-op when nothing changes", async () => {
      const { auth, admin, events } = await setup();
      const headers = admin.as("tenant-a");
      const account = await auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
      const same = await auth.api.crmUpdateAccount({
        body: { accountId: account.id, name: "Acme", lifecycleStage: "prospect" },
        headers,
      });
      expect(same.updatedAt).toEqual(account.updatedAt);
      expect(events["account.updated"]).not.toHaveBeenCalled();
    });

    it("enforces configured lifecycle transitions", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      const account = await auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
      const move = (lifecycleStage: "prospect" | "customer" | "churned") =>
        auth.api.crmUpdateAccount({ body: { accountId: account.id, lifecycleStage }, headers });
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
        auth.api.crmCreateAccount({ body: body as never, headers: admin.as("tenant-a") }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects invalid updates and cannot clear the name", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      const account = await auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
      for (const body of [
        { accountId: account.id, name: null },
        { accountId: account.id, name: "" },
        { accountId: account.id, website: "not a url" },
        { accountId: "" },
      ]) {
        await expect(
          auth.api.crmUpdateAccount({ body: body as never, headers }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });

    it("strips protected fields on create and update (mass assignment)", async () => {
      const { auth, admin } = await setup();
      const headers = admin.as("tenant-a");
      const account = await auth.api.crmCreateAccount({
        body: {
          name: "Acme",
          id: "chosen",
          scopeId: "tenant-b",
          createdAt: new Date(0),
        } as never,
        headers,
      });
      expect(account.id).not.toBe("chosen");
      expect(account.scopeId).toBe("tenant-a");
      expect(new Date(account.createdAt).getTime()).toBeGreaterThan(0);
      const updated = await auth.api.crmUpdateAccount({
        body: { accountId: account.id, scopeId: "tenant-b", name: "Acme 2" } as never,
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
        const account = await auth.api.crmCreateAccount({
          body: { name, domain, industry, ...(owner ? { ownerUserId: owner } : {}) },
          headers,
        });
        ids[name] = account.id;
      }
      await auth.api.crmCreateAccount({
        body: { name: "b1", domain: "a1.example", industry: "Retail" },
        headers: admin.as("tenant-b"),
      });

      const idsOf = (page: { items: { id: string }[] }) => page.items.map((a) => a.id).sort();
      const all = await auth.api.crmListAccounts({ query: {}, headers });
      expect(idsOf(all)).toEqual(Object.values(ids).sort());
      expect(all.items.every((a) => a.scopeId === "tenant-a")).toBe(true);
      const retail = await auth.api.crmListAccounts({ query: { industry: "Retail" }, headers });
      expect(idsOf(retail)).toEqual([ids.a1, ids.a2].sort());
      const owned = await auth.api.crmListAccounts({ query: { ownerUserId: rep.id }, headers });
      expect(idsOf(owned)).toEqual([ids.a1, ids.a3].sort());
      const byDomain = await auth.api.crmListAccounts({
        query: { domain: "A1.EXAMPLE" },
        headers,
      });
      expect(idsOf(byDomain)).toEqual([ids.a1]);
      const tampered = await auth.api.crmListAccounts({
        query: { scopeId: "tenant-b" } as never,
        headers,
      });
      expect(idsOf(tampered)).toEqual(Object.values(ids).sort());

      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await auth.api.crmListAccounts({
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
      await auth.api.crmCreateAccount({ body: { name: "a" }, headers });
      await auth.api.crmCreateAccount({ body: { name: "b" }, headers });
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/account/list?limit=1", { headers }),
      );
      expect(response.status).toBe(200);
      const page = (await response.json()) as { items: unknown[]; nextCursor: string | null };
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toEqual(expect.any(String));
      for (const query of [{ limit: 101 }, { domain: "not a domain" }, { createdAfter: "x" }]) {
        await expect(
          auth.api.crmListAccounts({ query: query as never, headers }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
      const error = await auth.api
        .crmListAccounts({ query: { cursor: "bm9wZQ" }, headers })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(CRM_ERROR_CODES.INVALID_CURSOR.code);
    });
  });

  describe("authorization", () => {
    it("denies every account action without a policy", async () => {
      const { auth, db, admin } = await setup(null);
      const headers = admin.as("tenant-a");
      const account = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.account,
        data: { scopeId: "tenant-a", name: "Acme" },
      });
      await expect(
        auth.api.crmCreateAccount({ body: { name: "x" }, headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(auth.api.crmListAccounts({ query: {}, headers })).rejects.toMatchObject({
        status: "FORBIDDEN",
      });
      for (const call of [
        () => auth.api.crmGetAccount({ query: { accountId: account.id }, headers }),
        () => auth.api.crmUpdateAccount({ body: { accountId: account.id, name: "x" }, headers }),
        () => auth.api.crmDeleteAccount({ body: { accountId: account.id }, headers }),
      ]) {
        await expect(call()).rejects.toMatchObject({
          status: "NOT_FOUND",
          body: { code: CRM_ERROR_CODES.ACCOUNT_NOT_FOUND.code },
        });
      }
    });

    it("requires a session", async () => {
      const { auth } = await setup();
      await expect(auth.api.crmCreateAccount({ body: { name: "x" } })).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/account/list"),
      );
      expect(response.status).toBe(401);
    });

    it("applies create/read/update/delete permissions per role", async () => {
      const { auth, admin, member } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const viewer = await member("viewer@a.example", { "tenant-a": "viewer" });
      const others = await auth.api.crmCreateAccount({
        body: { name: "Admin's" },
        headers: admin.as("tenant-a"),
      });
      const mine = await auth.api.crmCreateAccount({
        body: { name: "Rep's" },
        headers: rep.as("tenant-a"),
      });
      // The rep creates without an owner (assigning needs account:assign) …
      expect(mine.ownerUserId ?? null).toBeNull();
      await auth.api.crmUpdateAccount({
        body: { accountId: mine.id, ownerUserId: rep.id },
        headers: admin.as("tenant-a"),
      });
      // … then may update the accounts they own, but not others, and never delete.
      await expect(
        auth.api.crmUpdateAccount({
          body: { accountId: mine.id, industry: "Retail" },
          headers: rep.as("tenant-a"),
        }),
      ).resolves.toMatchObject({ industry: "Retail" });
      await expect(
        auth.api.crmUpdateAccount({
          body: { accountId: others.id, industry: "Retail" },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.ACCOUNT_NOT_FOUND.code } });
      await expect(
        auth.api.crmDeleteAccount({ body: { accountId: mine.id }, headers: rep.as("tenant-a") }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });

      // The viewer reads and lists, nothing else.
      await expect(
        auth.api.crmGetAccount({ query: { accountId: others.id }, headers: viewer.as("tenant-a") }),
      ).resolves.toMatchObject({ id: others.id });
      await expect(
        auth.api.crmListAccounts({ query: {}, headers: viewer.as("tenant-a") }),
      ).resolves.toMatchObject({ items: expect.any(Array) });
      await expect(
        auth.api.crmCreateAccount({ body: { name: "x" }, headers: viewer.as("tenant-a") }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmUpdateAccount({
          body: { accountId: others.id, name: "x" },
          headers: viewer.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
    });

    it("authorizes ownership assignment separately and validates the owner", async () => {
      const { auth, db, admin, member, authorize } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const outsider = await member("out@b.example", { "tenant-b": "admin" });
      const headers = admin.as("tenant-a");

      // A rep cannot assign, neither on create nor on update of an owned account.
      await expect(
        auth.api.crmCreateAccount({
          body: { name: "x", ownerUserId: rep.id },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      const account = await auth.api.crmCreateAccount({
        body: { name: "Acme", ownerUserId: rep.id },
        headers,
      });
      await expect(
        auth.api.crmUpdateAccount({
          body: { accountId: account.id, ownerUserId: null },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });

      // Assignment to a user outside the tenant is refused by the policy;
      // to a missing user, by validation.
      await expect(
        auth.api.crmUpdateAccount({
          body: { accountId: account.id, ownerUserId: outsider.id },
          headers,
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmCreateAccount({ body: { name: "x", ownerUserId: "missing" }, headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });

      const unassigned = await auth.api.crmUpdateAccount({
        body: { accountId: account.id, ownerUserId: null },
        headers,
      });
      expect(unassigned.ownerUserId).toBeNull();
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "account:assign",
          scope: "tenant-a",
          targetUserId: null,
          entity: expect.objectContaining({ type: "account", id: account.id, scopeId: "tenant-a" }),
        }),
      );
      const changes = await db.findMany<{ properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "accountId", value: account.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.accountOwnerChanged },
        ],
      });
      expect(changes.map((a) => a.properties)).toEqual([{ from: rep.id, to: null }]);
    });

    it("rejects owners that are not existing users", async () => {
      const { auth, admin } = await setup(() => true);
      await expect(
        auth.api.crmCreateAccount({
          body: { name: "x", ownerUserId: "missing" },
          headers: admin.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    });
  });

  describe("scope isolation", () => {
    it("conceals and protects accounts of other scopes", async () => {
      const { auth, admin, member } = await setup();
      const alice = await member("alice@a.example", { "tenant-a": "admin" });
      const theirs = await auth.api.crmCreateAccount({
        body: { name: "B-corp" },
        headers: admin.as("tenant-b"),
      });
      const headers = alice.as("tenant-a");
      const missing = await rejection(
        auth.api.crmGetAccount({ query: { accountId: "missing" }, headers }),
      );
      expect(missing).toMatchObject({ status: "NOT_FOUND", code: "ACCOUNT_NOT_FOUND" });
      for (const call of [
        () => auth.api.crmGetAccount({ query: { accountId: theirs.id }, headers }),
        () =>
          auth.api.crmUpdateAccount({ body: { accountId: theirs.id, name: "hacked" }, headers }),
        () => auth.api.crmDeleteAccount({ body: { accountId: theirs.id }, headers }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(missing);
      }
      // Even a member of both tenants only sees the tenant of the request.
      await expect(
        rejection(
          auth.api.crmGetAccount({
            query: { accountId: theirs.id },
            headers: admin.as("tenant-a"),
          }),
        ),
      ).resolves.toEqual(missing);
      await expect(
        auth.api.crmGetAccount({ query: { accountId: theirs.id }, headers: admin.as("tenant-b") }),
      ).resolves.toMatchObject({ name: "B-corp" });
    });

    it("cannot be steered by headers, body or query", async () => {
      const { auth, admin, member } = await setup();
      const alice = await member("alice@a.example", { "tenant-a": "admin" });
      // A tenant the caller is not a member of: not resolved.
      await expect(
        auth.api.crmListAccounts({ query: {}, headers: alice.as("tenant-b") }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
      // No tenant selected: not resolved.
      await expect(
        auth.api.crmCreateAccount({ body: { name: "x" }, headers: alice.headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
      // Body/query scope is ignored.
      const created = await auth.api.crmCreateAccount({
        body: { name: "x", scopeId: "tenant-b" } as never,
        headers: alice.as("tenant-a"),
      });
      expect(created.scopeId).toBe("tenant-a");
      const theirs = await auth.api.crmListAccounts({
        query: { scopeId: "tenant-b" } as never,
        headers: admin.as("tenant-b"),
      });
      expect(theirs.items.map((a) => a.id)).not.toContain(created.id);
    });

    it("works in single-tenant mode without any scope configuration", async () => {
      const { auth, signInWithTestUser } = await createCrmTestInstance(adapter, {
        plugins: [crm({ accounts: true, authorize: () => true })],
      });
      const { headers } = await signInWithTestUser();
      const account = await auth.api.crmCreateAccount({
        body: { name: "Acme", scopeId: "other" } as never,
        headers,
      });
      expect(account.scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
      expect(account).not.toHaveProperty("lifecycleStage");
      const page = await auth.api.crmListAccounts({ query: {}, headers });
      expect(page.items.map((a) => a.id)).toEqual([account.id]);
    });
  });

  describe("contact relationship", () => {
    async function withAccounts() {
      const ctx = await setup();
      const headers = ctx.admin.as("tenant-a");
      const acme = await ctx.auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
      const globex = await ctx.auth.api.crmCreateAccount({ body: { name: "Globex" }, headers });
      const foreign = await ctx.auth.api.crmCreateAccount({
        body: { name: "Foreign" },
        headers: ctx.admin.as("tenant-b"),
      });
      return { ...ctx, headers, acme, globex, foreign };
    }

    it("creates, moves, detaches and lists contacts of an account", async () => {
      const { auth, db, headers, acme, globex } = await withAccounts();
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", accountId: acme.id },
        headers,
      });
      expect(contact.accountId).toBe(acme.id);
      const loner = await auth.api.crmCreateContact({ body: { firstName: "Solo" }, headers });
      expect(loner.accountId ?? null).toBeNull();

      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers }),
      ).resolves.toMatchObject({ accountId: acme.id });
      const ofAcme = await auth.api.crmListContacts({ query: { accountId: acme.id }, headers });
      expect(ofAcme.items.map((c) => c.id)).toEqual([contact.id]);

      const moved = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, accountId: globex.id },
        headers,
      });
      expect(moved.accountId).toBe(globex.id);
      const detached = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, accountId: null },
        headers,
      });
      expect(detached.accountId).toBeNull();

      const changes = await db.findMany<{ properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "contactId", value: contact.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.contactAccountChanged },
        ],
        sortBy: { field: "occurredAt", direction: "asc" },
      });
      expect(changes.map((a) => a.properties)).toEqual([
        { from: acme.id, to: globex.id },
        { from: globex.id, to: null },
      ]);
    });

    it("rejects missing and cross-scope accounts", async () => {
      const { auth, headers, acme, foreign } = await withAccounts();
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", accountId: acme.id },
        headers,
      });
      for (const accountId of [foreign.id, "missing"]) {
        await expect(
          auth.api.crmCreateContact({ body: { firstName: "B", accountId }, headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
        await expect(
          auth.api.crmUpdateContact({ body: { contactId: contact.id, accountId }, headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      }
      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers }),
      ).resolves.toMatchObject({ accountId: acme.id });
      // Filtering by another scope's account cannot reach its contacts.
      const foreignContacts = await auth.api.crmListContacts({
        query: { accountId: foreign.id },
        headers,
      });
      expect(foreignContacts.items).toEqual([]);
    });

    it("requires read access to the account (both sides of the relationship)", async () => {
      // May do everything with contacts, but may not read accounts.
      const { auth, db, admin } = await setup(({ action }) => action.startsWith("contact:"));
      const headers = admin.as("tenant-a");
      const hidden = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.account,
        data: { scopeId: "tenant-a", name: "Hidden" },
      });
      await expect(
        auth.api.crmCreateContact({ body: { firstName: "x", accountId: hidden.id }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      const contact = await auth.api.crmCreateContact({ body: { firstName: "x" }, headers });
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, accountId: hidden.id },
          headers,
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    });

    it("keeps contacts and deals when their account is deleted", async () => {
      const { auth, db, headers, acme, globex, admin } = await withAccounts();
      const attached = await auth.api.crmCreateContact({
        body: { firstName: "Ada", accountId: acme.id },
        headers,
      });
      const other = await auth.api.crmCreateContact({
        body: { firstName: "Grace", accountId: globex.id },
        headers,
      });
      const deal = await auth.api.crmCreateDeal({ body: { name: "Big", scopeId: "tenant-a" } });
      await db.update({
        model: CRM_MODELS.deal,
        where: [{ field: "id", value: deal.id }],
        update: { accountId: acme.id },
      });
      const tag = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.tag,
        data: { scopeId: "tenant-a", name: "VIP", slug: "vip" },
      });
      for (const account of [acme, globex]) {
        await db.create({
          model: CRM_MODELS.note,
          data: { scopeId: "tenant-a", accountId: account.id, content: "note" },
        });
        await db.create({
          model: CRM_MODELS.accountTag,
          data: { accountId: account.id, tagId: tag.id },
        });
      }

      await expect(
        auth.api.crmDeleteAccount({ body: { accountId: acme.id }, headers }),
      ).resolves.toEqual({ success: true });

      // Contacts and deals survive, detached.
      await expect(
        auth.api.crmGetContact({ query: { contactId: attached.id }, headers }),
      ).resolves.toMatchObject({ id: attached.id, accountId: null });
      const storedDeal = await db.findOne<{ accountId?: string | null }>({
        model: CRM_MODELS.deal,
        where: [{ field: "id", value: deal.id }],
      });
      expect(storedDeal?.accountId ?? null).toBeNull();
      // The account's own rows are gone; other accounts' rows are untouched.
      for (const model of [CRM_MODELS.activity, CRM_MODELS.note, CRM_MODELS.accountTag]) {
        await expect(
          db.count({ model, where: [{ field: "accountId", value: acme.id }] }),
          model,
        ).resolves.toBe(0);
        await expect(
          db.count({ model, where: [{ field: "accountId", value: globex.id }] }),
          model,
        ).resolves.toBeGreaterThan(0);
      }
      await expect(
        auth.api.crmGetContact({ query: { contactId: other.id }, headers }),
      ).resolves.toMatchObject({ accountId: globex.id });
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

    it("does not touch other scopes when an account is deleted", async () => {
      const { auth, admin, acme, foreign } = await withAccounts();
      const theirs = await auth.api.crmCreateContact({
        body: { firstName: "Theirs", accountId: foreign.id },
        headers: admin.as("tenant-b"),
      });
      await auth.api.crmDeleteAccount({
        body: { accountId: acme.id },
        headers: admin.as("tenant-a"),
      });
      await expect(
        auth.api.crmGetContact({ query: { contactId: theirs.id }, headers: admin.as("tenant-b") }),
      ).resolves.toMatchObject({ accountId: foreign.id });
      await expect(
        auth.api.crmGetAccount({ query: { accountId: foreign.id }, headers: admin.as("tenant-b") }),
      ).resolves.toMatchObject({ id: foreign.id });
    });
  });
});

describe("accounts configuration", () => {
  it("registers no account endpoints unless accounts are enabled", async () => {
    const { auth } = await createCrmTestInstance("sqlite", { plugins: [crm()] });
    expect("crmCreateAccount" in auth.api).toBe(false);
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/account/list"),
    );
    expect(response.status).toBe(404);
  });

  it("rejects account references on contacts when accounts are disabled", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance("sqlite", {
      plugins: [crm({ authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    await expect(
      auth.api.crmCreateContact({ body: { firstName: "A", accountId: "acc_1" }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    const contact = await auth.api.crmCreateContact({ body: { firstName: "A" }, headers });
    expect(contact).not.toHaveProperty("accountId");
    // Clearing a non-existent relation is a no-op; filtering matches nothing.
    await expect(
      auth.api.crmUpdateContact({ body: { contactId: contact.id, accountId: null }, headers }),
    ).resolves.toMatchObject({ id: contact.id });
    await expect(
      auth.api.crmListContacts({ query: { accountId: "acc_1" }, headers }),
    ).resolves.toEqual({ items: [], nextCursor: null });
  });

  it("works with contacts disabled", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance("sqlite", {
      plugins: [crm({ contacts: false, accounts: true, authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    expect("crmCreateContact" in auth.api).toBe(false);
    const account = await auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
    await expect(
      auth.api.crmDeleteAccount({ body: { accountId: account.id }, headers }),
    ).resolves.toEqual({ success: true });
  });
});
