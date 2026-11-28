import { organization } from "better-auth/plugins";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_DEFAULT_SCOPE_ID,
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmAuthorize,
  CrmConfigurationError,
  type CrmScopeOptions,
  crm,
  crmOrganizationScope,
} from "../../src";
import { crmAccessProbe } from "../helpers/access-probe";
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

/**
 * The three supported operating models (docs/architecture/multi-tenancy.md):
 * single-tenant (no `scope`), multi-tenant with an application-defined
 * resolver (no Better Auth organizations), and the optional organization
 * integration.
 */

const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;

function headersWith(base: Headers, extra: Record<string, string>): Headers {
  const headers = new Headers(base);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return headers;
}

describe.each(getTestAdapters())("single-tenant CRM on %s", (adapter) => {
  const EMPLOYEES = new Set(["ceo@corp.example", "rep@corp.example", "rep2@corp.example"]);
  /** Internal CRM: employees only; reps see their own contacts, the CEO sees all. */
  const policy: CrmAuthorize = ({ action, session, entity }) => {
    const email = session.user.email;
    if (!EMPLOYEES.has(email)) return false;
    if (email === "ceo@corp.example") return true;
    if (action === "contact:create" || action === "contact:list") return true;
    if (action === "contact:read" || action === "contact:update") {
      return entity?.ownerUserId === session.user.id;
    }
    return false;
  };

  async function setup(authorize: CrmAuthorize | null = policy) {
    // No organization plugin, no scope option, no tenant system.
    const options = { deals: true, lifecycle, ...(authorize ? { authorize } : {}) } as const; // null → no policy
    const instance = await createCrmTestInstance(adapter, {
      plugins: [crm(options), crmAccessProbe(options)],
    });
    const { auth } = instance;
    async function user(email: string) {
      await auth.api.signUpEmail({ body: { email, password: "password1234", name: email } });
      const { headers, res } = await instance.signInWithUser(email, "password1234");
      return { headers, id: res.user.id };
    }
    return { ...instance, user };
  }

  it("runs without the organization plugin; all employees share one CRM", async () => {
    const { auth, user } = await setup();
    expect((await auth.$context).hasPlugin("organization")).toBe(false);
    const ceo = await user("ceo@corp.example");
    const rep = await user("rep@corp.example");

    const created = await auth.api.crmCreateContact({
      body: { firstName: "Ada", ownerUserId: rep.id },
      headers: ceo.headers,
    });
    expect(created.scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
    // Same data context for every employee.
    await expect(
      auth.api.crmGetContact({ query: { contactId: created.id }, headers: rep.headers }),
    ).resolves.toMatchObject({ id: created.id });
    const page = await auth.api.crmListContacts({ query: {}, headers: rep.headers });
    expect(page.items.map((c) => c.id)).toEqual([created.id]);
  });

  it("controls visibility through the policy and ownership, not through scope", async () => {
    const { auth, user } = await setup();
    const ceo = await user("ceo@corp.example");
    const rep = await user("rep@corp.example");
    const rep2 = await user("rep2@corp.example");
    const outsider = await user("someone@else.example");
    const owned = await auth.api.crmCreateContact({
      body: { firstName: "Owned", ownerUserId: rep.id },
      headers: ceo.headers,
    });

    await expect(
      auth.api.crmGetContact({ query: { contactId: owned.id }, headers: rep2.headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
    // An authenticated non-employee is in the same (default) scope but gets nothing.
    await expect(
      auth.api.crmGetContact({ query: { contactId: owned.id }, headers: outsider.headers }),
    ).rejects.toMatchObject({ status: "NOT_FOUND" });
    await expect(
      auth.api.crmListContacts({ query: {}, headers: outsider.headers }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    await expect(
      auth.api.crmCreateContact({ body: { firstName: "x" }, headers: outsider.headers }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
  });

  it("denies everything without a policy, and everything without a session", async () => {
    const { auth, user } = await setup(null);
    const employee = await user("ceo@corp.example");
    await expect(
      auth.api.crmCreateContact({ body: { firstName: "A" }, headers: employee.headers }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    await expect(
      auth.api.crmListContacts({ query: {}, headers: employee.headers }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    const anonymous = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/list"),
    );
    expect(anonymous.status).toBe(401);
  });

  it("cannot be steered into another scope by headers, body or query", async () => {
    const { auth, db, user } = await setup();
    const ceo = await user("ceo@corp.example");
    const headers = headersWith(ceo.headers, { "x-crm-scope": "other", "x-tenant-id": "other" });
    const created = await auth.api.crmCreateContact({
      body: { firstName: "A", scopeId: "other" } as never,
      headers,
    });
    expect(created.scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
    // A row planted in another scope stays invisible to the single-tenant CRM.
    const planted = await db.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.contact,
      data: { scopeId: "other", firstName: "Planted" },
    });
    await expect(
      auth.api.crmGetContact({ query: { contactId: planted.id }, headers }),
    ).rejects.toMatchObject({ status: "NOT_FOUND" });
    const page = await auth.api.crmListContacts({
      query: { scopeId: "other" } as never,
      headers,
    });
    expect(page.items.map((c) => c.id)).toEqual([created.id]);
    // Deals ignore a client-supplied scope the same way.
    await expect(
      auth.api.crmCreateDeal({ body: { name: "x", scopeId: "other" } as never, headers }),
    ).resolves.toMatchObject({ scopeId: CRM_DEFAULT_SCOPE_ID });
  });
});

describe.each(getTestAdapters())(
  "multi-tenant CRM with an application-defined resolver on %s",
  (adapter) => {
    /**
     * Stand-in for the application's own tenancy: a trusted, server-side
     * user → tenant membership (e.g. a `tenant_member` table). No Better Auth
     * organization plugin is installed.
     */
    function appTenancy() {
      const membership = new Map<string, string>();
      const scope: CrmScopeOptions = {
        // Trusted server-side context only: the session's user. Headers are ignored.
        resolve: ({ session }) => membership.get(session.user.id) ?? null,
        isUserInScope: ({ userId, scopeId }) => membership.get(userId) === scopeId,
      };
      /** Tenant staff may do everything in their tenant, but only with users of that tenant. */
      const authorize: CrmAuthorize = ({ scope: tenant, targetUserId }) =>
        targetUserId == null || membership.get(targetUserId) === tenant;
      return { membership, scope, authorize };
    }

    async function setup() {
      const tenancy = appTenancy();
      const authorize = vi.fn(tenancy.authorize);
      const options = { deals: true, lifecycle, scope: tenancy.scope, authorize } as const;
      const instance = await createCrmTestInstance(adapter, {
        plugins: [crm(options), crmAccessProbe(options)],
      });
      const { auth } = instance;
      async function member(email: string, tenant: string | null) {
        await auth.api.signUpEmail({ body: { email, password: "password1234", name: email } });
        const { headers, res } = await instance.signInWithUser(email, "password1234");
        if (tenant) tenancy.membership.set(res.user.id, tenant);
        return { headers, id: res.user.id };
      }
      return { ...instance, authorize, member, membership: tenancy.membership };
    }

    it("works without the organization plugin", async () => {
      const { auth, member } = await setup();
      expect((await auth.$context).hasPlugin("organization")).toBe(false);
      const alice = await member("alice@a.example", "tenant-a");
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada" },
        headers: alice.headers,
      });
      expect(contact.scopeId).toBe("tenant-a");
    });

    it("denies users without a tenant and ignores client-claimed tenants", async () => {
      const { auth, member } = await setup();
      const nobody = await member("nobody@x.example", null);
      const claimed = headersWith(nobody.headers, { "x-tenant-id": "tenant-a" });
      for (const headers of [nobody.headers, claimed]) {
        await expect(auth.api.crmListContacts({ query: {}, headers })).rejects.toMatchObject({
          status: "FORBIDDEN",
          body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code },
        });
      }
    });

    it("isolates every contact operation across tenants", async () => {
      const { auth, member } = await setup();
      const alice = await member("alice@a.example", "tenant-a");
      const bob = await member("bob@b.example", "tenant-b");
      const aliceContact = await auth.api.crmCreateContact({
        body: { firstName: "A-contact", ownerUserId: alice.id },
        headers: alice.headers,
      });
      const bobContact = await auth.api.crmCreateContact({
        body: { firstName: "B-contact", ownerUserId: bob.id },
        headers: headersWith(bob.headers, { "x-tenant-id": "tenant-a" }), // ignored
      });
      expect(bobContact.scopeId).toBe("tenant-b");

      const asAlice = alice.headers;
      const concealed = {
        status: "NOT_FOUND",
        body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code },
      };
      await expect(
        auth.api.crmGetContact({ query: { contactId: bobContact.id }, headers: asAlice }),
      ).rejects.toMatchObject(concealed);
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: bobContact.id, jobTitle: "hacked" },
          headers: asAlice,
        }),
      ).rejects.toMatchObject(concealed);
      await expect(
        auth.api.crmLinkContactUser({
          body: { contactId: bobContact.id, userId: alice.id },
          headers: asAlice,
        }),
      ).rejects.toMatchObject(concealed);
      await expect(
        auth.api.crmUnlinkContactUser({ body: { contactId: bobContact.id }, headers: asAlice }),
      ).rejects.toMatchObject(concealed);
      await expect(
        auth.api.crmDeleteContact({ body: { contactId: bobContact.id }, headers: asAlice }),
      ).rejects.toMatchObject(concealed);

      // Lists and filters stay inside the tenant.
      const page = await auth.api.crmListContacts({ query: {}, headers: asAlice });
      expect(page.items.map((c) => c.id)).toEqual([aliceContact.id]);
      const byForeignOwner = await auth.api.crmListContacts({
        query: { ownerUserId: bob.id },
        headers: asAlice,
      });
      expect(byForeignOwner.items).toEqual([]);
      const tampered = await auth.api.crmListContacts({
        query: { scopeId: "tenant-b" } as never,
        headers: asAlice,
      });
      expect(tampered.items.map((c) => c.id)).toEqual([aliceContact.id]);

      // The scope of a record cannot be changed by its own tenant either.
      const updated = await auth.api.crmUpdateContact({
        body: { contactId: aliceContact.id, scopeId: "tenant-b", jobTitle: "x" } as never,
        headers: asAlice,
      });
      expect(updated.scopeId).toBe("tenant-a");
      const bobsView = await auth.api.crmGetContact({
        query: { contactId: bobContact.id },
        headers: bob.headers,
      });
      expect(bobsView).toMatchObject({ jobTitle: null, linkedUserId: null });
    });

    it("lets the policy keep assignment and linking inside the tenant", async () => {
      const { auth, authorize, member } = await setup();
      const alice = await member("alice@a.example", "tenant-a");
      const alice2 = await member("alice2@a.example", "tenant-a");
      const bob = await member("bob@b.example", "tenant-b");
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "A" },
        headers: alice.headers,
      });
      for (const call of [
        () =>
          auth.api.crmUpdateContact({
            body: { contactId: contact.id, ownerUserId: bob.id },
            headers: alice.headers,
          }),
        () =>
          auth.api.crmLinkContactUser({
            body: { contactId: contact.id, userId: bob.id },
            headers: alice.headers,
          }),
        () =>
          auth.api.crmCreateContact({
            body: { firstName: "B", linkedUserId: bob.id },
            headers: alice.headers,
          }),
      ]) {
        await expect(call()).rejects.toMatchObject({ status: "FORBIDDEN" });
      }
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, ownerUserId: alice2.id },
          headers: alice.headers,
        }),
      ).resolves.toMatchObject({ ownerUserId: alice2.id });
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "contact:assign",
          scope: "tenant-a",
          targetUserId: alice2.id,
        }),
      );
    });

    it("validates relationships within the tenant and scopes trusted calls", async () => {
      const { auth, member } = await setup();
      const alice = await member("alice@a.example", "tenant-a");
      const bob = await member("bob@b.example", "tenant-b");
      const aliceContact = await auth.api.crmCreateContact({
        body: { firstName: "A" },
        headers: alice.headers,
      });
      const bobContact = await auth.api.crmCreateContact({
        body: { firstName: "B" },
        headers: bob.headers,
      });
      // A tenant-less user cannot create deals; each member creates in their own tenant.
      const nobody = await member("nobody@example.com", null);
      await expect(
        auth.api.crmCreateDeal({ body: { name: "x" }, headers: nobody.headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      const aDeal = await auth.api.crmCreateDeal({ body: { name: "A" }, headers: alice.headers });
      const bDeal = await auth.api.crmCreateDeal({ body: { name: "B" }, headers: bob.headers });
      expect([aDeal.scopeId, bDeal.scopeId]).toEqual(["tenant-a", "tenant-b"]);

      const link = (dealId: string, contactId: string) =>
        auth.api.probeLinkDealContact({ body: { dealId, contactId }, headers: alice.headers });
      await expect(link(aDeal.id, aliceContact.id)).resolves.toMatchObject({ dealId: aDeal.id });
      await expect(link(aDeal.id, bobContact.id)).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code },
      });
      await expect(link(bDeal.id, aliceContact.id)).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code },
      });
      const deals = await auth.api.probeListDeals({ query: {}, headers: alice.headers });
      expect(deals.items.map((d) => (d as { id: string }).id)).toEqual([aDeal.id]);
    });

    it("re-resolves the tenant on every request", async () => {
      const { auth, member, membership } = await setup();
      const alice = await member("alice@a.example", "tenant-a");
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "A" },
        headers: alice.headers,
      });
      // The application moves Alice to another tenant: the old tenant's data
      // is no longer reachable with the same session.
      membership.set(alice.id, "tenant-b");
      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
      membership.delete(alice.id);
      await expect(
        auth.api.crmListContacts({ query: {}, headers: alice.headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
    });
  },
);

describe.each(getTestAdapters())("Better Auth organization scope on %s", (adapter) => {
  const policy: CrmAuthorize = () => true;

  it("is optional: the schema does not depend on it", () => {
    const plain = crm({ companies: true, deals: true, lifecycle });
    const orgScoped = crm({
      companies: true,
      deals: true,
      lifecycle,
      scope: crmOrganizationScope(),
    });
    // Same tables, fields and indexes (functions such as defaults are compared by shape).
    expect(JSON.stringify(orgScoped.schema)).toBe(JSON.stringify(plain.schema));
    for (const table of Object.values(plain.schema)) {
      for (const field of Object.values(table.fields)) {
        expect(field.references?.model).not.toBe("organization");
      }
    }
  });

  it("fails at initialization when the organization plugin is missing", async () => {
    await expect(
      createCrmTestInstance(adapter, {
        plugins: [crm({ authorize: policy, scope: crmOrganizationScope() })],
      }),
    ).rejects.toBeInstanceOf(CrmConfigurationError);
  });

  it("uses the active organization and re-checks membership on every request", async () => {
    const instance = await createCrmTestInstance(adapter, {
      plugins: [organization(), crm({ authorize: policy, scope: crmOrganizationScope() })],
    });
    const { auth, db } = instance;
    await auth.api.signUpEmail({
      body: { email: "alice@a.example", password: "password1234", name: "Alice" },
    });
    const { headers, res } = await instance.signInWithUser("alice@a.example", "password1234");

    // No active organization yet → denied.
    await expect(auth.api.crmListContacts({ query: {}, headers })).rejects.toMatchObject({
      body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code },
    });
    const org = await auth.api.createOrganization({ body: { name: "A", slug: "a" }, headers });
    if (!org) throw new Error("organization not created");
    const contact = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    expect(contact.scopeId).toBe(org.id);

    // Membership removed behind the session's back → denied, data intact.
    await db.deleteMany({ model: "member", where: [{ field: "userId", value: res.user.id }] });
    await expect(auth.api.crmListContacts({ query: {}, headers })).rejects.toMatchObject({
      body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code },
    });
    await expect(
      db.count({ model: CRM_MODELS.contact, where: [{ field: "id", value: contact.id }] }),
    ).resolves.toBe(1);
  });

  it("does not interfere with a custom resolver when the plugin is installed", async () => {
    const instance = await createCrmTestInstance(adapter, {
      plugins: [
        organization(),
        crm({ authorize: policy, scope: { resolve: () => "workspace-1" } }),
      ],
    });
    const { auth } = instance;
    const { headers } = await instance.signInWithTestUser();
    const org = await auth.api.createOrganization({ body: { name: "A", slug: "a" }, headers });
    expect(org).toBeTruthy();
    const contact = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    expect(contact.scopeId).toBe("workspace-1");
  });
});
