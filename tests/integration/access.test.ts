import { organization } from "better-auth/plugins";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmScopeOptions,
  crm,
  crmOrganizationScope,
} from "../../src";
import type { CrmAuthorize } from "../../src/permissions/authorize";
import { crmAccessProbe } from "../helpers/access-probe";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestAdapters,
} from "../helpers/test-instance";

const STAFF_EMAIL = "staff@example.com";
const SCOPE_HEADER = "x-crm-scope";
const lifecycle = { models: { deal: { stages: ["discovery", "proposal", "won"] } } } as const;

/**
 * Application-defined scope: the client *selects* a workspace with a header,
 * and the resolver verifies membership server-side (here: membership of the
 * Better Auth organization with that id). A client-supplied scope that the
 * caller may not use resolves to `null` → denied.
 */
const headerScope: CrmScopeOptions = {
  async resolve({ headers, getOrganizationMember }) {
    const requested = headers?.get(SCOPE_HEADER);
    if (!requested) return null;
    return (await getOrganizationMember(requested)) ? requested : null;
  },
};

/**
 * Example policy (the resolver already guarantees scope membership):
 * staff may do everything in their scope; members may work with deals;
 * anyone may read the contact linked to them. Everything else is denied.
 */
const policy: CrmAuthorize = ({ action, session, entity }) => {
  if (session.user.email === STAFF_EMAIL) return true;
  if (action.startsWith("deal:")) return true;
  return action === "contact:read" && entity?.linkedUserId === session.user.id;
};

function errorCode(error: unknown): unknown {
  return (error as { body?: { code?: unknown } }).body?.code;
}

/**
 * Scope isolation and authorization through real Better Auth endpoints,
 * sessions, the organization plugin and migrations.
 */
describe.each(getTestAdapters())("CRM access foundation on %s", (adapter) => {
  /** `null` = no policy configured. */
  async function setup(authorizePolicy: CrmAuthorize | null = policy, scope = headerScope) {
    const authorize = authorizePolicy ?? undefined;
    const crmOptions = {
      contacts: true,
      companies: true,
      deals: true,
      lifecycle,
      authorize,
      scope,
    };
    const instance = await createCrmTestInstance(adapter, {
      plugins: [organization(), crm(crmOptions), crmAccessProbe(crmOptions)],
    });
    const { auth, db } = instance;

    async function user(email: string) {
      await auth.api.signUpEmail({ body: { email, password: "password1234", name: email } });
      const { headers, res } = await instance.signInWithUser(email, "password1234");
      return { headers, id: res.user.id };
    }

    /** A workspace = a Better Auth organization used as CRM scope source. */
    async function workspace(owner: { headers: Headers }, slug: string, members: string[] = []) {
      const created = await auth.api.createOrganization({
        body: { name: slug, slug },
        headers: owner.headers,
      });
      if (!created) throw new Error("organization not created");
      for (const userId of members) {
        await auth.api.addMember({ body: { userId, role: "member", organizationId: created.id } });
      }
      const scopeId = created.id;
      const as = (caller: { headers: Headers }) => {
        const headers = new Headers(caller.headers);
        headers.set(SCOPE_HEADER, scopeId);
        return headers;
      };
      return { scopeId, as };
    }

    // Contacts and companies are written through the adapter / trusted API.
    async function contact(scopeId: string, data: Record<string, unknown> = {}) {
      return db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId, firstName: "Test", ...data },
      });
    }

    async function company(scopeId: string, name: string) {
      return db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.company,
        data: { scopeId, name },
      });
    }

    async function deal(scopeId: string, name: string, companyId?: string, stage?: "proposal") {
      // Fixture rows are written directly: these tests probe the access
      // helpers, not the deals API (tests/integration/deals.test.ts).
      return db.create<Record<string, unknown>, { id: string; scopeId: string }>({
        model: CRM_MODELS.deal,
        data: {
          scopeId,
          name,
          pipeline: "deal",
          stage: stage ?? "discovery",
          status: "open",
          ...(companyId ? { companyId } : {}),
        },
      });
    }

    return { ...instance, user, workspace, contact, company, deal };
  }

  describe("authorization defaults", () => {
    it("rejects requests without a session", async () => {
      const { auth } = await setup();
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/probe/deal/get?dealId=x"),
      );
      expect(response.status).toBe(401);
    });

    it("refuses session access when an endpoint forgets sessionMiddleware", async () => {
      const { auth } = await setup();
      await expect(auth.api.probeNoSessionMiddleware({})).rejects.toMatchObject({
        status: "UNAUTHORIZED",
        body: { code: CRM_ERROR_CODES.UNAUTHORIZED.code },
      });
    });

    it("denies everything when no policy is configured, even with a session and scope", async () => {
      const { auth, user, workspace, deal } = await setup(null);
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme");
      const d = await deal(acme.scopeId, "ACME");
      const headers = acme.as(alice);

      // id-addressed: concealed as not found
      await expect(
        auth.api.probeGetDeal({ query: { dealId: d.id }, headers }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
      // collection actions: forbidden
      await expect(auth.api.probeListDeals({ query: {}, headers })).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.FORBIDDEN.code },
      });
    });

    it("does not consult the policy for trusted server-only access, but stays scoped", async () => {
      const authorize = vi.fn(() => false);
      const { auth, user, workspace, deal } = await setup(authorize);
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme");
      const globex = await workspace(alice, "globex");
      const d = await deal(acme.scopeId, "Internal");
      await expect(
        auth.api.probeTrustedGetDeal({ body: { dealId: d.id, scopeId: acme.scopeId } }),
      ).resolves.toMatchObject({ id: d.id });
      await expect(
        auth.api.probeTrustedGetDeal({ body: { dealId: d.id, scopeId: globex.scopeId } }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
      // A resolver is configured: trusted calls must name the scope.
      await expect(auth.api.probeTrustedGetDeal({ body: { dealId: d.id } })).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.INVALID_SCOPE.code },
      });
      expect(authorize).not.toHaveBeenCalled();
    });
  });

  describe("scope resolution", () => {
    it("denies requests whose scope cannot be resolved", async () => {
      const authorize = vi.fn(policy);
      const { auth, user, workspace, deal } = await setup(authorize);
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const acme = await workspace(alice, "acme");
      await deal(acme.scopeId, "ACME");

      // No scope selected.
      await expect(
        auth.api.probeListDeals({ query: {}, headers: alice.headers }),
      ).rejects.toMatchObject({
        status: "FORBIDDEN",
        body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code },
      });
      // A client-supplied scope the caller is not a member of cannot bypass authorization.
      await expect(
        auth.api.probeListDeals({ query: {}, headers: acme.as(bob) }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
      expect(authorize).not.toHaveBeenCalled();
    });

    it("passes the resolved scope and the stored record to the policy", async () => {
      const authorize = vi.fn(policy);
      const { auth, user, workspace, deal } = await setup(authorize);
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme");
      const d = await deal(acme.scopeId, "ACME");

      await auth.api.probeGetDeal({ query: { dealId: d.id }, headers: acme.as(alice) });
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "deal:read",
          scope: acme.scopeId,
          entity: expect.objectContaining({ type: "deal", id: d.id, scopeId: acme.scopeId }),
        }),
      );
    });

    it("supports the active Better Auth organization as scope source", async () => {
      const { auth, user, workspace, deal } = await setup(policy, crmOrganizationScope());
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme"); // becomes alice's active organization
      await deal(acme.scopeId, "ACME");
      const page = await auth.api.probeListDeals({ query: {}, headers: alice.headers });
      expect(page.items).toHaveLength(1);
    });
  });

  describe("scope-isolated lookups", () => {
    it("isolates records across scopes, indistinguishably from missing ids", async () => {
      const { auth, user, workspace, deal } = await setup();
      const staff = await user(STAFF_EMAIL);
      const alice = await user("alice@example.com");
      // Staff is a member of both workspaces: isolation must still hold per request.
      const acme = await workspace(alice, "acme", [staff.id]);
      const globex = await workspace(alice, "globex", [staff.id]);
      const acmeDeal = await deal(acme.scopeId, "ACME");
      const globexDeal = await deal(globex.scopeId, "Globex");

      await expect(
        auth.api.probeGetDeal({ query: { dealId: acmeDeal.id }, headers: acme.as(staff) }),
      ).resolves.toMatchObject({ id: acmeDeal.id });

      const errors = await Promise.all(
        [globexDeal.id, "does-not-exist"].map((dealId) =>
          auth.api.probeGetDeal({ query: { dealId }, headers: acme.as(staff) }).then(
            () => null,
            (error: unknown) => error,
          ),
        ),
      );
      for (const error of errors) {
        expect(error).toMatchObject({
          status: "NOT_FOUND",
          body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code },
        });
      }
      const messages = errors.map((e) => (e as { body: { message: string } }).body.message);
      expect(new Set(messages).size).toBe(1);
      expect(messages[0]).not.toContain(globexDeal.id);
    });

    it("lets self-service policies key off the contact's linked user", async () => {
      const { auth, user, workspace, contact } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const acme = await workspace(alice, "acme", [bob.id]);
      const alices = await contact(acme.scopeId, { linkedUserId: alice.id });
      const standalone = await contact(acme.scopeId);

      await expect(
        auth.api.probeGetContact({ query: { contactId: alices.id }, headers: acme.as(alice) }),
      ).resolves.toMatchObject({ id: alices.id });
      for (const contactId of [alices.id, standalone.id]) {
        await expect(
          auth.api.probeGetContact({ query: { contactId }, headers: acme.as(bob) }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
      }
    });

    it("resolves organization membership through the organization plugin", async () => {
      const authorize = vi.fn(policy);
      const { auth, user, workspace } = await setup(authorize);
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme");
      await auth.api.probeListDeals({ query: {}, headers: acme.as(alice) });
      const context = authorize.mock.calls[0]?.[0];
      await expect(context?.getOrganizationMember(acme.scopeId)).resolves.toMatchObject({
        organizationId: acme.scopeId,
        userId: alice.id,
        role: "owner",
      });
      await expect(context?.getOrganizationMember("other-org")).resolves.toBeNull();
    });
  });

  describe("relation validation", () => {
    it("requires both records in the same scope and rejects duplicates", async () => {
      const { auth, user, workspace, deal, contact } = await setup();
      const staff = await user(STAFF_EMAIL);
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme", [staff.id]);
      const globex = await workspace(alice, "globex", [staff.id]);
      const acmeDeal = await deal(acme.scopeId, "ACME");
      const globexDeal = await deal(globex.scopeId, "Globex");
      const acmeContact = await contact(acme.scopeId);
      const globexContact = await contact(globex.scopeId);
      const link = (dealId: string, contactId: string) =>
        auth.api.probeLinkDealContact({ body: { dealId, contactId }, headers: acme.as(staff) });

      await expect(link(acmeDeal.id, acmeContact.id)).resolves.toMatchObject({
        dealId: acmeDeal.id,
      });
      await expect(link(acmeDeal.id, acmeContact.id)).rejects.toMatchObject({
        status: "CONFLICT",
        body: { code: CRM_ERROR_CODES.DUPLICATE_RELATIONSHIP.code },
      });
      // Related record in another scope, or missing: same error.
      for (const contactId of [globexContact.id, "missing"]) {
        await expect(link(acmeDeal.id, contactId)).rejects.toMatchObject({
          status: "BAD_REQUEST",
          body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code },
        });
      }
      // Primary record in another scope.
      await expect(link(globexDeal.id, acmeContact.id)).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code },
      });
    });
  });

  describe("lists", () => {
    it("are confined to the scope; filters narrow it, pagination walks it once", async () => {
      const { auth, user, workspace, deal, company } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const acme = await workspace(alice, "acme");
      const globex = await workspace(bob, "globex");
      const acmeCorp = await company(acme.scopeId, "Acme Corp");
      const globexCorp = await company(globex.scopeId, "Globex Corp");
      for (const name of ["a1", "a2", "a3"]) await deal(acme.scopeId, name);
      await deal(acme.scopeId, "a4", acmeCorp.id, "proposal");
      await deal(globex.scopeId, "g1", globexCorp.id);

      const names = (page: { items: unknown[] }) =>
        page.items.map((item) => (item as { name: string }).name);

      const scoped = await auth.api.probeListDeals({ query: {}, headers: acme.as(alice) });
      expect(names(scoped).sort()).toEqual(["a1", "a2", "a3", "a4"]);
      const filtered = await auth.api.probeListDeals({
        query: { stage: "proposal" },
        headers: acme.as(alice),
      });
      expect(names(filtered)).toEqual(["a4"]);
      // Filtering by another scope's record yields nothing; it cannot widen the scope.
      const foreign = await auth.api.probeListDeals({
        query: { companyId: globexCorp.id },
        headers: acme.as(alice),
      });
      expect(foreign.items).toEqual([]);

      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await auth.api.probeListDeals({
          query: { limit: 2, ...(cursor ? { cursor } : {}) },
          headers: acme.as(alice),
        });
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...names(page));
        cursor = page.nextCursor ?? undefined;
        pages++;
      } while (cursor);
      expect(pages).toBe(2);
      expect(seen.sort()).toEqual(["a1", "a2", "a3", "a4"]);
    });

    it("accepts string limits from HTTP query strings", async () => {
      const { auth, user, workspace, deal } = await setup();
      const alice = await user("alice@example.com");
      const acme = await workspace(alice, "acme");
      await deal(acme.scopeId, "a1");
      await deal(acme.scopeId, "a2");
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/probe/deal/list?limit=1", {
          headers: acme.as(alice),
        }),
      );
      expect(response.status).toBe(200);
      const page = (await response.json()) as { items: unknown[]; nextCursor: string | null };
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toEqual(expect.any(String));
    });

    it.each([
      ["limit above maximum", { limit: 101 }],
      ["zero limit", { limit: 0 }],
      ["non-integer limit", { limit: 1.5 }],
      ["non-numeric limit", { limit: "ten" }],
      ["empty cursor", { cursor: "" }],
    ])("rejects invalid pagination input: %s", async (_label, query) => {
      const { auth, user, workspace } = await setup();
      const staff = await user(STAFF_EMAIL);
      const acme = await workspace(staff, "acme");
      await expect(
        auth.api.probeListDeals({ query: query as never, headers: acme.as(staff) }),
      ).rejects.toMatchObject({ statusCode: 400 }); // Better Auth schema validation
    });

    it("rejects tampered cursors with INVALID_CURSOR", async () => {
      const { auth, user, workspace } = await setup();
      const staff = await user(STAFF_EMAIL);
      const acme = await workspace(staff, "acme");
      for (const cursor of ["not-a-cursor", btoa("o:-1"), btoa('{"o":1}'), "%%%"]) {
        const error = await auth.api
          .probeListDeals({ query: { cursor }, headers: acme.as(staff) })
          .catch((e: unknown) => e);
        expect(errorCode(error)).toBe(CRM_ERROR_CODES.INVALID_CURSOR.code);
      }
    });
  });

  describe("validation", () => {
    it("rejects invalid ids at the endpoint boundary", async () => {
      const { auth, user, workspace } = await setup();
      const staff = await user(STAFF_EMAIL);
      const acme = await workspace(staff, "acme");
      for (const dealId of ["", "x".repeat(256)]) {
        await expect(
          auth.api.probeGetDeal({ query: { dealId }, headers: acme.as(staff) }),
        ).rejects.toMatchObject({ statusCode: 400 }); // Better Auth schema validation
      }
    });
  });
});

describe("CRM access without the organization plugin", () => {
  it("works in single-scope mode and reports no organization membership", async () => {
    const authorize = vi.fn<CrmAuthorize>(() => true);
    const crmOptions = { contacts: true, authorize };
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm(crmOptions), crmAccessProbe(crmOptions)],
    });
    const { headers } = await instance.signInWithTestUser();
    const contact = await instance.db.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.contact,
      data: { scopeId: "default", firstName: "Standalone" },
    });
    await instance.auth.api.probeGetContact({ query: { contactId: contact.id }, headers });
    const context = authorize.mock.calls[0]?.[0];
    expect(context?.scope).toBe("default");
    await expect(context?.getOrganizationMember("any")).resolves.toBeNull();
  });
});
