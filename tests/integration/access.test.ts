import { organization } from "better-auth/plugins";
import { describe, expect, it, vi } from "vitest";
import { CRM_ERROR_CODES, CRM_MODELS, crm } from "../../src";
import type { CrmAuthorize } from "../../src/permissions/authorize";
import { crmAccessProbe } from "../helpers/access-probe";
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

const STAFF_EMAIL = "staff@example.com";
const lifecycle = { models: { deal: { stages: ["discovery", "proposal", "won"] } } } as const;

/**
 * Example self-service policy: staff may do everything; organization members
 * may read/list/update their organization's deals; users may read their own
 * contact. Everything else is denied.
 */
const selfServicePolicy: CrmAuthorize = async ({ action, session, subject, entity, ...ctx }) => {
  if (session.user.email === STAFF_EMAIL) return true;
  if (!subject) return false;
  if ("userId" in subject) return action === "contact:read" && subject.userId === session.user.id;
  if (!action.startsWith("deal:") || (entity && entity.type !== "deal")) return false;
  return (await ctx.getOrganizationMember(subject.organizationId)) !== null;
};

function errorCode(error: unknown): unknown {
  return (error as { body?: { code?: unknown } }).body?.code;
}

/**
 * Tenant isolation and authorization through real Better Auth endpoints,
 * sessions, the organization plugin and migrations.
 */
describe.each(getTestAdapters())("CRM access foundation on %s", (adapter) => {
  /** `null` = no policy configured. */
  async function setup(policy: CrmAuthorize | null = selfServicePolicy) {
    const authorize = policy ?? undefined;
    const crmOptions = { contacts: true, accounts: true, deals: true, lifecycle, authorize };
    const instance = await createCrmTestInstance(adapter, {
      plugins: [organization(), crm(crmOptions), crmAccessProbe(crmOptions)],
    });
    const { auth, db } = instance;

    async function user(email: string) {
      await auth.api.signUpEmail({ body: { email, password: "password1234", name: email } });
      const { headers, res } = await instance.signInWithUser(email, "password1234");
      const contact = await db.create<{ userId: string }, { id: string }>({
        model: CRM_MODELS.contact,
        data: { userId: res.user.id },
      });
      return { headers, id: res.user.id, contactId: contact.id };
    }

    // Accounts have no endpoints yet: rows are written through the adapter.
    async function org(owner: { headers: Headers }, slug: string) {
      const created = await auth.api.createOrganization({
        body: { name: slug, slug },
        headers: owner.headers,
      });
      if (!created) throw new Error("organization not created");
      const account = await db.create<{ organizationId: string }, { id: string }>({
        model: CRM_MODELS.account,
        data: { organizationId: created.id },
      });
      return { id: created.id, accountId: account.id };
    }

    async function deal(name: string, accountId?: string, stage?: "proposal") {
      const created = await auth.api.crmCreateDeal({ body: { name, ...(stage ? { stage } : {}) } });
      if (accountId) {
        await db.update({
          model: CRM_MODELS.deal,
          where: [{ field: "id", value: created.id }],
          update: { accountId },
        });
      }
      return created;
    }

    return { ...instance, user, org, deal };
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

    it("denies everything when no policy is configured", async () => {
      const { auth, user, org, deal } = await setup(null);
      const alice = await user("alice@example.com");
      const acme = await org(alice, "acme");
      const d = await deal("ACME", acme.accountId);

      // id-addressed: concealed as not found
      await expect(
        auth.api.probeGetDeal({ query: { dealId: d.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
      // subject-addressed and collection actions: forbidden
      await expect(
        auth.api.probeGetContact({ query: { userId: alice.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.probeListDeals({ query: { organizationId: acme.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.FORBIDDEN.code } });
    });

    it("does not consult the policy for trusted server-only access", async () => {
      const authorize = vi.fn(() => false);
      const { auth, deal } = await setup(authorize);
      const d = await deal("Internal");
      await expect(auth.api.probeTrustedGetDeal({ body: { dealId: d.id } })).resolves.toMatchObject(
        { id: d.id },
      );
      expect(authorize).not.toHaveBeenCalled();
    });
  });

  describe("tenant-scoped lookups", () => {
    it("passes the tenant derived from the stored record to the policy", async () => {
      const authorize = vi.fn(selfServicePolicy);
      const { auth, user, org, deal } = await setup(authorize);
      const alice = await user("alice@example.com");
      const acme = await org(alice, "acme");
      const d = await deal("ACME", acme.accountId);

      await auth.api.probeGetDeal({ query: { dealId: d.id }, headers: alice.headers });
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "deal:read",
          subject: { organizationId: acme.id },
          entity: expect.objectContaining({ type: "deal", id: d.id }),
        }),
      );
    });

    it("isolates records across organizations, indistinguishably from missing ids", async () => {
      const { auth, user, org, deal } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const acme = await org(alice, "acme");
      const globex = await org(bob, "globex");
      const acmeDeal = await deal("ACME", acme.accountId);
      const globexDeal = await deal("Globex", globex.accountId);
      const unscoped = await deal("No account");

      await expect(
        auth.api.probeGetDeal({ query: { dealId: acmeDeal.id }, headers: alice.headers }),
      ).resolves.toMatchObject({ id: acmeDeal.id });

      const errors = await Promise.all(
        [globexDeal.id, unscoped.id, "does-not-exist"].map((dealId) =>
          auth.api.probeGetDeal({ query: { dealId }, headers: alice.headers }).then(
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
      // Same message for all three: no information about existence or owner.
      const messages = errors.map((e) => (e as { body: { message: string } }).body.message);
      expect(new Set(messages).size).toBe(1);
      expect(messages[0]).not.toContain(globexDeal.id);
    });

    it("authorizes subject-addressed lookups before reading", async () => {
      const { auth, db, user } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");

      await expect(
        auth.api.probeGetContact({ query: { userId: alice.id }, headers: alice.headers }),
      ).resolves.toMatchObject({ id: alice.contactId });
      // Another user's subject: forbidden, whether or not a contact exists.
      for (const userId of [bob.id, "unknown-user"]) {
        await expect(
          auth.api.probeGetContact({ query: { userId }, headers: alice.headers }),
        ).rejects.toMatchObject({ status: "FORBIDDEN" });
      }
      // Allowed subject without a CRM row: not found.
      await db.delete({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: alice.contactId }],
      });
      await expect(
        auth.api.probeGetContact({ query: { userId: alice.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
    });

    it("resolves organization membership through the organization plugin", async () => {
      const authorize = vi.fn(selfServicePolicy);
      const { auth, user, org } = await setup(authorize);
      const alice = await user("alice@example.com");
      const acme = await org(alice, "acme");
      await auth.api.probeListDeals({ query: { organizationId: acme.id }, headers: alice.headers });
      const context = authorize.mock.calls[0]?.[0];
      await expect(context?.getOrganizationMember(acme.id)).resolves.toMatchObject({
        organizationId: acme.id,
        userId: alice.id,
        role: "owner",
      });
      await expect(context?.getOrganizationMember("other-org")).resolves.toBeNull();
    });
  });

  describe("relation validation", () => {
    it("requires both records to be accessible and rejects duplicates", async () => {
      const { auth, user, org, deal } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const acme = await org(alice, "acme");
      const globex = await org(bob, "globex");
      const acmeDeal = await deal("ACME", acme.accountId);
      const globexDeal = await deal("Globex", globex.accountId);
      const link = (dealId: string, contactId: string) =>
        auth.api.probeLinkDealContact({ body: { dealId, contactId }, headers: alice.headers });

      await expect(link(acmeDeal.id, alice.contactId)).resolves.toMatchObject({
        dealId: acmeDeal.id,
      });
      await expect(link(acmeDeal.id, alice.contactId)).rejects.toMatchObject({
        status: "CONFLICT",
        body: { code: CRM_ERROR_CODES.DUPLICATE_RELATIONSHIP.code },
      });
      // Related record outside the caller's permitted context, or missing.
      for (const contactId of [bob.contactId, "missing"]) {
        await expect(link(acmeDeal.id, contactId)).rejects.toMatchObject({
          status: "BAD_REQUEST",
          body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code },
        });
      }
      // Primary record outside the permitted context.
      await expect(link(globexDeal.id, alice.contactId)).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code },
      });
    });
  });

  describe("lists", () => {
    it("scopes, filters and paginates", async () => {
      const { auth, user, org, deal } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const staff = await user(STAFF_EMAIL);
      const acme = await org(alice, "acme");
      const globex = await org(bob, "globex");
      for (const name of ["a1", "a2", "a3"]) await deal(name, acme.accountId);
      await deal("a4", acme.accountId, "proposal");
      await deal("g1", globex.accountId);

      const names = (page: { items: unknown[] }) =>
        page.items.map((item) => (item as { name: string }).name);

      // Member: only their organization; an explicit filter narrows further.
      const scoped = await auth.api.probeListDeals({
        query: { organizationId: acme.id },
        headers: alice.headers,
      });
      expect(names(scoped).sort()).toEqual(["a1", "a2", "a3", "a4"]);
      const filtered = await auth.api.probeListDeals({
        query: { organizationId: acme.id, stage: "proposal" },
        headers: alice.headers,
      });
      expect(names(filtered)).toEqual(["a4"]);

      // Another organization's scope, and the unscoped list: forbidden.
      await expect(
        auth.api.probeListDeals({ query: { organizationId: globex.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.probeListDeals({ query: {}, headers: alice.headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });

      // Pagination walks every row exactly once.
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await auth.api.probeListDeals({
          query: { limit: 2, ...(cursor ? { cursor } : {}) },
          headers: staff.headers,
        });
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...names(page));
        cursor = page.nextCursor ?? undefined;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(seen.sort()).toEqual(["a1", "a2", "a3", "a4", "g1"]);
    });

    it("accepts string limits from HTTP query strings", async () => {
      const { auth, user, org, deal } = await setup();
      const alice = await user("alice@example.com");
      const acme = await org(alice, "acme");
      await deal("a1", acme.accountId);
      await deal("a2", acme.accountId);
      const response = await auth.handler(
        new Request(
          `http://localhost:3000/api/auth/probe/deal/list?organizationId=${acme.id}&limit=1`,
          { headers: alice.headers },
        ),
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
      const { auth, user } = await setup();
      const staff = await user(STAFF_EMAIL);
      await expect(
        auth.api.probeListDeals({ query: query as never, headers: staff.headers }),
      ).rejects.toMatchObject({ statusCode: 400 }); // Better Auth schema validation
    });

    it("rejects tampered cursors with INVALID_CURSOR", async () => {
      const { auth, user } = await setup();
      const staff = await user(STAFF_EMAIL);
      for (const cursor of ["not-a-cursor", btoa("o:-1"), btoa('{"o":1}'), "%%%"]) {
        const error = await auth.api
          .probeListDeals({ query: { cursor }, headers: staff.headers })
          .catch((e: unknown) => e);
        expect(errorCode(error)).toBe(CRM_ERROR_CODES.INVALID_CURSOR.code);
      }
    });
  });

  describe("validation", () => {
    it("rejects invalid ids at the endpoint boundary", async () => {
      const { auth, user } = await setup();
      const staff = await user(STAFF_EMAIL);
      for (const dealId of ["", "x".repeat(256)]) {
        await expect(
          auth.api.probeGetDeal({ query: { dealId }, headers: staff.headers }),
        ).rejects.toMatchObject({ statusCode: 400 }); // Better Auth schema validation
      }
    });
  });
});

describe("CRM access without the organization plugin", () => {
  it("reports no organization membership", async () => {
    const authorize = vi.fn<CrmAuthorize>(() => true);
    const crmOptions = { contacts: true, authorize };
    const instance = await createCrmTestInstance("sqlite", {
      plugins: [crm(crmOptions), crmAccessProbe(crmOptions)],
    });
    const { headers, user } = await instance.signInWithTestUser();
    await instance.db.create({ model: CRM_MODELS.contact, data: { userId: user.id } });
    await instance.auth.api.probeGetContact({ query: { userId: user.id }, headers });
    const context = authorize.mock.calls[0]?.[0];
    await expect(context?.getOrganizationMember("any")).resolves.toBeNull();
  });
});
