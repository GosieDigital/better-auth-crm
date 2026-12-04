import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ACTIVITY_TYPES,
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
  getTestKinds,
} from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

const STAFF_EMAIL = "staff@example.com";
const REP_EMAIL = "rep@example.com";
const SCOPE_HEADER = "x-crm-scope";

const lifecycle = {
  models: {
    contact: {
      stages: ["lead", "customer", { id: "churned", final: true }],
      transitions: { lead: ["customer"], customer: ["churned"] },
    },
    deal: { stages: ["open", { id: "won", outcome: "won" }] },
  },
} as const;

/**
 * Scope = a workspace selected with a header and verified server-side
 * against Better Auth organization membership.
 */
const scope: CrmScopeOptions = {
  async resolve({ headers, getOrganizationMember }) {
    const requested = headers?.get(SCOPE_HEADER);
    if (!requested) return null;
    return (await getOrganizationMember(requested)) ? requested : null;
  },
  // Owners and linked users must be members of the workspace's organization.
  async isUserInScope({ userId, scopeId, adapter }) {
    const member = await adapter.findOne({
      model: "member",
      where: [
        { field: "userId", value: userId },
        { field: "organizationId", value: scopeId },
      ],
    });
    return member !== null;
  },
};

/**
 * Example policy (scope membership is already verified by the resolver):
 * - staff: everything;
 * - a sales rep: create contacts and read/update the contacts they own;
 * - any member: read the contact linked to them, and create a contact
 *   linked to *themselves* (self-registration) — but not assign owners,
 *   link other users, delete or list.
 */
const policy: CrmAuthorize = ({ action, session, entity, targetUserId }) => {
  const me = session.user.id;
  if (session.user.email === STAFF_EMAIL) return true;
  if (session.user.email === REP_EMAIL) {
    if (action === "contact:create") return true;
    if (action === "contact:read" || action === "contact:update") {
      return entity?.ownerUserId === me;
    }
  }
  if (action === "contact:read") return entity?.linkedUserId === me;
  if (action === "contact:create") return true;
  // Only on create (no entity): link the new contact to oneself.
  return action === "contact:link" && entity === undefined && targetUserId === me;
};

function codeOf(error: unknown): unknown {
  return (error as { body?: { code?: unknown } }).body?.code;
}

/** Errors for id-probing: missing, out-of-scope and forbidden must look identical. */
async function notFoundError(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status: unknown; body: { code: string; message: string } },
  );
  return { status: error.status, code: error.body.code, message: error.body.message };
}

describe.each(getTestAdapters())("contacts API on %s", (adapter) => {
  async function setup(authorize: CrmAuthorize = policy) {
    const events = {
      "contact.created": vi.fn(),
      "contact.updated": vi.fn(),
      "contact.deleted": vi.fn(),
      "contact.linked": vi.fn(),
      "contact.unlinked": vi.fn(),
      "lifecycle.stageChanged": vi.fn(),
    };
    const instance = await createCrmTestInstance(adapter, {
      plugins: [
        organization(),
        crm({
          deals: true,
          activities: true,
          notes: true,
          tags: true,
          lifecycle,
          authorize,
          events,
          scope,
        }),
      ],
    });
    const { auth } = instance;

    async function user(email: string) {
      await auth.api.signUpEmail({ body: { email, password: "password1234", name: email } });
      const { headers, res } = await instance.signInWithUser(email, "password1234");
      return { headers, id: res.user.id };
    }

    const staff = await user(STAFF_EMAIL);
    /** Creates a workspace owned by staff; `members` join it. Returns per-user headers. */
    async function workspace(slug: string, members: { id: string }[] = []) {
      const org = await auth.api.createOrganization({
        body: { name: slug, slug },
        headers: staff.headers,
      });
      if (!org) throw new Error("organization not created");
      async function join(...users: { id: string }[]) {
        for (const member of users) {
          await auth.api.addMember({
            body: { userId: member.id, role: "member", organizationId: org.id },
          });
        }
      }
      await join(...members);
      return {
        scopeId: org.id,
        /** Adds users as organization members: owners and linked users must be members. */
        join,
        as(caller: { headers: Headers }) {
          const headers = new Headers(caller.headers);
          headers.set(SCOPE_HEADER, org.id);
          return headers;
        },
      };
    }
    const ws = await workspace("acme");
    return { ...instance, events, user, staff, workspace, ws };
  }

  describe("independence from Better Auth identity", () => {
    it("runs the full lifecycle of a contact that has no Better Auth user", async () => {
      const { auth, db, ws, staff } = await setup();
      const usersBefore = await db.count({ model: "user" });
      const headers = ws.as(staff);

      const created = await auth.api.crmCreateContact({
        body: { firstName: "Ada", lastName: "Lovelace", email: "Ada@Example.com" },
        headers,
      });
      expect(created).toMatchObject({
        scopeId: ws.scopeId,
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        lifecycleStage: "lead",
      });
      expect(created.linkedUserId ?? null).toBeNull();
      expect(created.ownerUserId ?? null).toBeNull();

      await expect(
        auth.api.crmGetContact({ query: { contactId: created.id }, headers }),
      ).resolves.toMatchObject({ id: created.id });
      const page = await auth.api.crmListContacts({ query: {}, headers });
      expect(page.items.map((c) => c.id)).toEqual([created.id]);
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: created.id, jobTitle: "Analyst", lifecycleStage: "customer" },
          headers,
        }),
      ).resolves.toMatchObject({ jobTitle: "Analyst", lifecycleStage: "customer" });
      await expect(
        auth.api.crmDeleteContact({ body: { contactId: created.id }, headers }),
      ).resolves.toEqual({ success: true });

      // No Better Auth user was created, required or touched.
      await expect(db.count({ model: "user" })).resolves.toBe(usersBefore);
    });

    it("requires a name or email, on create and after updates", async () => {
      const { auth, ws, staff } = await setup();
      const headers = ws.as(staff);
      await expect(
        auth.api.crmCreateContact({ body: { jobTitle: "CTO" }, headers }),
      ).rejects.toMatchObject({ statusCode: 400 });
      const contact = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      await expect(
        auth.api.crmUpdateContact({ body: { contactId: contact.id, firstName: null }, headers }),
      ).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.CONTACT_NAME_OR_EMAIL_REQUIRED.code },
      });
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, firstName: null, email: "ada@example.com" },
          headers,
        }),
      ).resolves.toMatchObject({ firstName: null, email: "ada@example.com" });
    });

    it("keeps the contact (and clears its references) when a linked or owning user is deleted", async () => {
      const { auth, db, user, ws, staff } = await setup();
      const alice = await user("alice@example.com");
      await ws.join(alice);
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Alice", linkedUserId: alice.id, ownerUserId: alice.id },
        headers: ws.as(staff),
      });
      const ctx = await auth.$context;
      await ctx.internalAdapter.deleteUser(alice.id);

      const stored = await db.findOne<{
        id: string;
        linkedUserId?: string | null;
        ownerUserId?: string | null;
      }>({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      });
      expect(stored).toMatchObject({ id: contact.id });
      expect(stored?.linkedUserId ?? null).toBeNull();
      expect(stored?.ownerUserId ?? null).toBeNull();
    });
  });

  describe("create", () => {
    it("creates a contact with the default stage, activity and events", async () => {
      const { auth, db, events, ws, staff } = await setup();
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", jobTitle: "CTO", phone: "+49 30 1234567" },
        headers: ws.as(staff),
      });
      expect(contact).toMatchObject({
        lifecycleStage: "lead",
        jobTitle: "CTO",
        phone: "+49 30 1234567",
      });

      const activities = await db.findMany<{ type: string; actorUserId: string; scopeId: string }>({
        model: CRM_MODELS.activity,
        where: [{ field: "contactId", value: contact.id }],
      });
      // The actor is the authenticated CRM operator; the contact needs no user.
      expect(activities).toEqual([
        expect.objectContaining({
          type: CRM_ACTIVITY_TYPES.contactCreated,
          actorUserId: staff.id,
          scopeId: ws.scopeId,
        }),
      ]);
      expect(events["contact.created"]).toHaveBeenCalledWith(
        {
          contact: expect.objectContaining({ id: contact.id }),
        },
        expect.objectContaining({ event: "contact.created" }),
      );
      expect(events["contact.linked"]).not.toHaveBeenCalled();
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "contact", recordId: contact.id, from: null, to: "lead" }),
        expect.objectContaining({ event: "lifecycle.stageChanged" }),
      );
    });

    it("accepts an explicit configured initial stage and rejects unknown stages", async () => {
      const { auth, ws, staff } = await setup();
      await expect(
        auth.api.crmCreateContact({
          body: { firstName: "A", lifecycleStage: "customer" },
          headers: ws.as(staff),
        }),
      ).resolves.toMatchObject({ lifecycleStage: "customer" });
      await expect(
        auth.api.crmCreateContact({
          // @ts-expect-error runtime validation of an unknown stage
          body: { firstName: "B", lifecycleStage: "vip" },
          headers: ws.as(staff),
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("ignores server-owned fields in the input, including the scope", async () => {
      const { auth, workspace, ws, staff } = await setup();
      const other = await workspace("other");
      const body = {
        firstName: "A",
        id: "chosen-id",
        scopeId: other.scopeId,
        createdAt: new Date(0),
      };
      const contact = await auth.api.crmCreateContact({ body, headers: ws.as(staff) });
      expect(contact.id).not.toBe("chosen-id");
      expect(contact.scopeId).toBe(ws.scopeId);
      expect(new Date(contact.createdAt).getTime()).toBeGreaterThan(0);
    });

    it.each([
      ["no name or email", { phone: "+1 555 0100" }],
      ["invalid email", { email: "not-an-email" }],
      ["invalid phone", { firstName: "A", phone: "call me" }],
      ["oversized job title", { firstName: "A", jobTitle: "x".repeat(201) }],
      ["empty owner", { firstName: "A", ownerUserId: "" }],
    ])("rejects invalid input: %s", async (_label, body) => {
      const { auth, ws, staff } = await setup();
      await expect(
        auth.api.crmCreateContact({ body, headers: ws.as(staff) }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("requires a session and a resolvable scope", async () => {
      const { auth, user, ws, staff } = await setup();
      const outsider = await user("outsider@example.com");
      await expect(auth.api.crmCreateContact({ body: { firstName: "A" } })).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });
      for (const headers of [staff.headers, ws.as(outsider)]) {
        await expect(
          auth.api.crmCreateContact({ body: { firstName: "A" }, headers }),
        ).rejects.toMatchObject({
          status: "FORBIDDEN",
          body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code },
        });
      }
    });
  });

  describe("ownership", () => {
    it("keeps owner and linked user distinct; assigning does not link", async () => {
      const { auth, user, workspace, staff } = await setup();
      const rep = await user(REP_EMAIL);
      const ws = await workspace("sales", [rep]);
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada", ownerUserId: rep.id },
        headers: ws.as(staff),
      });
      expect(contact.ownerUserId).toBe(rep.id);
      expect(contact.linkedUserId ?? null).toBeNull();
      // The owner may work with the contact (policy uses entity.ownerUserId) …
      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers: ws.as(rep) }),
      ).resolves.toMatchObject({ id: contact.id });
      // … but is not the contact: no contact is linked to the rep.
      await expect(
        auth.api.crmGetContact({ query: { linkedUserId: rep.id }, headers: ws.as(staff) }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
    });

    it("allows unassigned contacts and requires contact:assign to (re)assign", async () => {
      const { auth, db, user, workspace, staff } = await setup();
      const rep = await user(REP_EMAIL);
      const ws = await workspace("sales", [rep]);
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Ada" },
        headers: ws.as(rep),
      });
      expect(contact.ownerUserId ?? null).toBeNull();

      // The rep may create but not assign.
      await expect(
        auth.api.crmCreateContact({
          body: { firstName: "B", ownerUserId: rep.id },
          headers: ws.as(rep),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, ownerUserId: "missing" },
          headers: ws.as(staff),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      const assigned = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, ownerUserId: rep.id },
        headers: ws.as(staff),
      });
      expect(assigned).toMatchObject({ ownerUserId: rep.id });
      expect(assigned.linkedUserId ?? null).toBeNull();
      // The new owner may now update it.
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, description: "Met at conference" },
          headers: ws.as(rep),
        }),
      ).resolves.toMatchObject({ description: "Met at conference" });
      // Unassign.
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, ownerUserId: null },
          headers: ws.as(staff),
        }),
      ).resolves.toMatchObject({ ownerUserId: null });

      const ownerChanges = await db.findMany<{ properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "contactId", value: contact.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.contactOwnerChanged },
        ],
        sortBy: { field: "occurredAt", direction: "asc" },
      });
      expect(ownerChanges.map((a) => a.properties)).toEqual([
        { from: null, to: rep.id },
        { from: rep.id, to: null },
      ]);
    });

    it("passes the assignee to the policy", async () => {
      const authorize = vi.fn<CrmAuthorize>(() => true);
      const { auth, user, ws, staff } = await setup(authorize);
      const rep = await user(REP_EMAIL);
      await ws.join(rep);
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "A" },
        headers: ws.as(staff),
      });
      await auth.api.crmUpdateContact({
        body: { contactId: contact.id, ownerUserId: rep.id },
        headers: ws.as(staff),
      });
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "contact:assign",
          scope: ws.scopeId,
          targetUserId: rep.id,
          entity: expect.objectContaining({ type: "contact", id: contact.id }),
        }),
      );
    });
  });

  describe("identity linking", () => {
    it("links and unlinks an existing user without touching the user's data", async () => {
      const { auth, db, events, user, ws, staff } = await setup();
      const alice = await user("alice@example.com");
      await ws.join(alice);
      const userBefore = await db.findOne({
        model: "user",
        where: [{ field: "id", value: alice.id }],
      });
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Alice", email: "alice.work@example.com" },
        headers: ws.as(staff),
      });

      const linked = await auth.api.crmLinkContactUser({
        body: { contactId: contact.id, userId: alice.id },
        headers: ws.as(staff),
      });
      expect(linked.linkedUserId).toBe(alice.id);
      // The contact keeps its own CRM email; nothing is copied from the user.
      expect(linked.email).toBe("alice.work@example.com");
      expect(events["contact.linked"]).toHaveBeenCalledWith(
        {
          contact: expect.objectContaining({ id: contact.id }),
          userId: alice.id,
        },
        expect.objectContaining({ event: "contact.linked" }),
      );
      await expect(
        auth.api.crmGetContact({ query: { linkedUserId: alice.id }, headers: ws.as(staff) }),
      ).resolves.toMatchObject({ id: contact.id });
      // Idempotent.
      await expect(
        auth.api.crmLinkContactUser({
          body: { contactId: contact.id, userId: alice.id },
          headers: ws.as(staff),
        }),
      ).resolves.toMatchObject({ linkedUserId: alice.id });

      const unlinked = await auth.api.crmUnlinkContactUser({
        body: { contactId: contact.id },
        headers: ws.as(staff),
      });
      expect(unlinked.linkedUserId).toBeNull();
      expect(events["contact.unlinked"]).toHaveBeenCalledWith(
        {
          contact: expect.objectContaining({ id: contact.id }),
          userId: alice.id,
        },
        expect.objectContaining({ event: "contact.unlinked" }),
      );
      await expect(
        auth.api.crmUnlinkContactUser({ body: { contactId: contact.id }, headers: ws.as(staff) }),
      ).resolves.toMatchObject({ linkedUserId: null });

      // The Better Auth user is byte-for-byte unchanged and still exists.
      await expect(
        db.findOne({ model: "user", where: [{ field: "id", value: alice.id }] }),
      ).resolves.toEqual(userBefore);
      const types = (
        await db.findMany<{ type: string; properties: unknown }>({
          model: CRM_MODELS.activity,
          where: [{ field: "contactId", value: contact.id }],
          sortBy: { field: "occurredAt", direction: "asc" },
        })
      ).map((a) => a.type);
      expect(types).toEqual([
        CRM_ACTIVITY_TYPES.contactCreated,
        CRM_ACTIVITY_TYPES.contactLinked,
        CRM_ACTIVITY_TYPES.contactUnlinked,
      ]);
    });

    it("allows one linked contact per user per scope", async () => {
      const { auth, user, workspace, ws, staff } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      await ws.join(alice, bob);
      const other = await workspace("other", [alice]);
      const first = await auth.api.crmCreateContact({
        body: { firstName: "Alice", linkedUserId: alice.id },
        headers: ws.as(staff),
      });
      const second = await auth.api.crmCreateContact({
        body: { firstName: "Alice 2" },
        headers: ws.as(staff),
      });
      await expect(
        auth.api.crmLinkContactUser({
          body: { contactId: second.id, userId: alice.id },
          headers: ws.as(staff),
        }),
      ).rejects.toMatchObject({
        status: "CONFLICT",
        body: { code: CRM_ERROR_CODES.USER_ALREADY_LINKED.code },
      });
      await expect(
        auth.api.crmCreateContact({
          body: { firstName: "Alice 3", linkedUserId: alice.id },
          headers: ws.as(staff),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.USER_ALREADY_LINKED.code } });
      // Re-linking a linked contact to someone else requires unlinking first.
      await expect(
        auth.api.crmLinkContactUser({
          body: { contactId: first.id, userId: bob.id },
          headers: ws.as(staff),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_ALREADY_LINKED.code } });
      // The same user may be a contact in another scope.
      await expect(
        auth.api.crmCreateContact({
          body: { firstName: "Alice", linkedUserId: alice.id },
          headers: other.as(staff),
        }),
      ).resolves.toMatchObject({ linkedUserId: alice.id, scopeId: other.scopeId });
    });

    it("prevents unauthorized linking and unlinking", async () => {
      const { auth, user, workspace, staff } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const ws = await workspace("members", [alice, bob]);
      const target = await auth.api.crmCreateContact({
        body: { firstName: "Target" },
        headers: ws.as(staff),
      });
      const alices = await auth.api.crmCreateContact({
        body: { firstName: "Alice", linkedUserId: alice.id },
        headers: ws.as(alice), // self-registration: allowed by the policy
      });
      expect(alices.linkedUserId).toBe(alice.id);

      // Alice cannot claim another contact (it is concealed from her) …
      await expect(
        auth.api.crmLinkContactUser({
          body: { contactId: target.id, userId: alice.id },
          headers: ws.as(alice),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
      // … nor create a contact linked to someone else, nor unlink herself.
      await expect(
        auth.api.crmCreateContact({
          body: { firstName: "Bob", linkedUserId: bob.id },
          headers: ws.as(alice),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmUnlinkContactUser({ body: { contactId: alices.id }, headers: ws.as(alice) }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
      await expect(
        auth.api.crmGetContact({ query: { contactId: target.id }, headers: ws.as(staff) }),
      ).resolves.toMatchObject({ linkedUserId: null });
    });

    it("cannot set the link through update (mass assignment)", async () => {
      const { auth, user, ws, staff } = await setup();
      const alice = await user("alice@example.com");
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "A" },
        headers: ws.as(staff),
      });
      const body = { contactId: contact.id, linkedUserId: alice.id, jobTitle: "x" };
      const updated = await auth.api.crmUpdateContact({ body, headers: ws.as(staff) });
      expect(updated.linkedUserId ?? null).toBeNull();
    });
  });

  describe("get", () => {
    it("lets a member read the contact linked to them, by id or by user", async () => {
      const { auth, user, workspace, staff } = await setup();
      const alice = await user("alice@example.com");
      const ws = await workspace("members", [alice]);
      const created = await auth.api.crmCreateContact({
        body: { firstName: "Alice", linkedUserId: alice.id },
        headers: ws.as(staff),
      });
      await expect(
        auth.api.crmGetContact({ query: { contactId: created.id }, headers: ws.as(alice) }),
      ).resolves.toMatchObject({ id: created.id });
      await expect(
        auth.api.crmGetContact({ query: { linkedUserId: alice.id }, headers: ws.as(alice) }),
      ).resolves.toMatchObject({ id: created.id });
    });

    it("does not reveal whether an inaccessible or out-of-scope contact exists", async () => {
      const { auth, user, workspace, ws, staff } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const members = await workspace("members", [alice, bob]);
      const bobs = await auth.api.crmCreateContact({
        body: { firstName: "Bob", linkedUserId: bob.id },
        headers: members.as(staff),
      });
      const elsewhere = await auth.api.crmCreateContact({
        body: { firstName: "Elsewhere" },
        headers: ws.as(staff),
      });

      const missing = await notFoundError(
        auth.api.crmGetContact({ query: { contactId: "missing" }, headers: members.as(alice) }),
      );
      expect(missing).toMatchObject({ status: "NOT_FOUND", code: "CONTACT_NOT_FOUND" });
      for (const query of [
        { contactId: bobs.id },
        { linkedUserId: bob.id },
        { linkedUserId: "unknown-user" },
      ]) {
        await expect(
          notFoundError(auth.api.crmGetContact({ query, headers: members.as(alice) })),
        ).resolves.toEqual(missing);
      }
      // Staff, too, only sees the scope of the request.
      await expect(
        notFoundError(
          auth.api.crmGetContact({
            query: { contactId: elsewhere.id },
            headers: members.as(staff),
          }),
        ),
      ).resolves.toEqual(missing);
    });

    it("requires exactly one of contactId or linkedUserId", async () => {
      const { auth, ws, staff } = await setup();
      for (const query of [{}, { contactId: "c", linkedUserId: "u" }]) {
        await expect(
          auth.api.crmGetContact({ query: query as never, headers: ws.as(staff) }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });
  });

  describe("list", () => {
    async function seeded() {
      const ctx = await setup();
      const { auth, user, workspace, staff } = ctx;
      const rep = await user(REP_EMAIL);
      const linked = await user("linked@example.com");
      const sales = await workspace("sales", [rep, linked]);
      const ids: Record<string, string> = {};
      for (const [name, stage, owner] of [
        ["c1", "lead", rep.id],
        ["c2", "lead", undefined],
        ["c3", "customer", rep.id],
        ["c4", "customer", undefined],
        ["c5", "lead", undefined],
      ] as const) {
        const contact = await auth.api.crmCreateContact({
          body: {
            firstName: name,
            email: `${name}@example.com`,
            lifecycleStage: stage,
            ...(owner ? { ownerUserId: owner } : {}),
            ...(name === "c5" ? { linkedUserId: linked.id } : {}),
          },
          headers: sales.as(staff),
        });
        ids[name] = contact.id;
      }
      // Another scope's contacts must never appear.
      await ctx.ws.join(rep);
      await auth.api.crmCreateContact({
        body: { firstName: "other", ownerUserId: rep.id, lifecycleStage: "lead" },
        headers: ctx.ws.as(staff),
      });
      return { ...ctx, rep, linked, sales, ids };
    }

    const idsOf = (page: { items: { id: string }[] }) => page.items.map((c) => c.id).sort();

    it("is authorized separately from read", async () => {
      const { auth, rep, sales } = await seeded();
      for (const query of [{}, { ownerUserId: rep.id }]) {
        await expect(
          auth.api.crmListContacts({ query, headers: sales.as(rep) }),
        ).rejects.toMatchObject({ status: "FORBIDDEN" });
      }
    });

    it("is isolated to the request's scope; filters only narrow it", async () => {
      const { auth, staff, rep, linked, sales, ids } = await seeded();
      const all = await auth.api.crmListContacts({ query: {}, headers: sales.as(staff) });
      expect(idsOf(all)).toEqual(Object.values(ids).sort());
      expect(all.items.every((c) => c.scopeId === sales.scopeId)).toBe(true);

      const leads = await auth.api.crmListContacts({
        query: { lifecycleStage: "lead" },
        headers: sales.as(staff),
      });
      expect(idsOf(leads)).toEqual([ids.c1, ids.c2, ids.c5].sort());
      const owned = await auth.api.crmListContacts({
        query: { ownerUserId: rep.id, lifecycleStage: "customer" },
        headers: sales.as(staff),
      });
      expect(idsOf(owned)).toEqual([ids.c3]);
      const byLink = await auth.api.crmListContacts({
        query: { linkedUserId: linked.id },
        headers: sales.as(staff),
      });
      expect(idsOf(byLink)).toEqual([ids.c5]);
      const byEmail = await auth.api.crmListContacts({
        query: { email: "C2@Example.com" },
        headers: sales.as(staff),
      });
      expect(idsOf(byEmail)).toEqual([ids.c2]);

      // A scope "filter" from the client is dropped, never applied.
      const tampered = await auth.api.crmListContacts({
        query: { scopeId: "other" } as never,
        headers: sales.as(staff),
      });
      expect(idsOf(tampered)).toEqual(Object.values(ids).sort());
    });

    it("filters by creation date", async () => {
      const { auth, staff, sales } = await seeded();
      const future = new Date(Date.now() + 60_000).toISOString();
      const past = new Date(Date.now() - 60_000).toISOString();
      const none = await auth.api.crmListContacts({
        query: { createdAfter: future },
        headers: sales.as(staff),
      });
      expect(none.items).toEqual([]);
      const all = await auth.api.crmListContacts({
        query: { createdAfter: past, createdBefore: future },
        headers: sales.as(staff),
      });
      expect(all.items).toHaveLength(5);
    });

    it("works over HTTP with string query values", async () => {
      const { auth, staff, sales } = await seeded();
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/contact/list?limit=2&lifecycleStage=lead", {
          headers: sales.as(staff),
        }),
      );
      expect(response.status).toBe(200);
      const page = (await response.json()) as { items: unknown[]; nextCursor: string | null };
      expect(page.items).toHaveLength(2);
      expect(page.nextCursor).toEqual(expect.any(String));

      const anonymous = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/contact/list"),
      );
      expect(anonymous.status).toBe(401);
      const unscoped = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/contact/list", { headers: staff.headers }),
      );
      expect(unscoped.status).toBe(403);
    });

    it.each([
      ["limit above maximum", { limit: 101 }],
      ["unknown stage", { lifecycleStage: "vip" }],
      ["invalid date", { createdAfter: "yesterday" }],
      ["empty owner", { ownerUserId: "" }],
      ["invalid email", { email: "nope" }],
    ])("rejects invalid filters: %s", async (_label, query) => {
      const { auth, ws, staff } = await setup();
      await expect(
        auth.api.crmListContacts({ query: query as never, headers: ws.as(staff) }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects tampered cursors", async () => {
      const { auth, ws, staff } = await setup();
      const error = await auth.api
        .crmListContacts({ query: { cursor: "bm9wZQ" }, headers: ws.as(staff) })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(CRM_ERROR_CODES.INVALID_CURSOR.code);
    });
  });

  describe("update", () => {
    async function withContact() {
      const ctx = await setup();
      const contact = await ctx.auth.api.crmCreateContact({
        body: { firstName: "Ada" },
        headers: ctx.ws.as(ctx.staff),
      });
      return { ...ctx, headers: ctx.ws.as(ctx.staff), contact };
    }

    it("updates explicit fields, clears with null, and records names not values", async () => {
      const { auth, db, events, headers, contact } = await withContact();
      const updated = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, jobTitle: "CEO", phone: "+1 555 0100" },
        headers,
      });
      expect(updated).toMatchObject({ jobTitle: "CEO", phone: "+1 555 0100" });
      expect(events["contact.updated"]).toHaveBeenLastCalledWith(
        {
          contact: expect.objectContaining({ id: contact.id }),
          changes: ["phone", "jobTitle"],
        },
        expect.objectContaining({ event: "contact.updated" }),
      );

      const cleared = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, phone: null, email: "secret.person@example.com" },
        headers,
      });
      expect(cleared.phone).toBeNull();
      expect(cleared.jobTitle).toBe("CEO");

      const activities = await db.findMany<{ type: string; properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "contactId", value: contact.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.contactUpdated },
        ],
      });
      expect(activities).toHaveLength(2);
      // Field names only: values are not copied into the timeline. Only the
      // properties are inspected: ids and timestamps can contain any digits.
      const serialized = JSON.stringify(activities.map((a) => a.properties));
      expect(serialized).not.toContain("555");
      expect(serialized).not.toContain("secret.person");
    });

    it("is a no-op when nothing changes", async () => {
      const { auth, events, headers, contact } = await withContact();
      const same = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, lifecycleStage: "lead", firstName: "Ada" },
        headers,
      });
      expect(same.updatedAt).toEqual(contact.updatedAt);
      expect(events["contact.updated"]).not.toHaveBeenCalled();
    });

    it("cannot change the scope or reach another scope's contact", async () => {
      const { auth, workspace, staff, headers, contact } = await withContact();
      const other = await workspace("other");
      const foreign = await auth.api.crmCreateContact({
        body: { firstName: "Foreign" },
        headers: other.as(staff),
      });

      const body = { contactId: contact.id, scopeId: other.scopeId, jobTitle: "x" };
      const updated = await auth.api.crmUpdateContact({ body, headers });
      expect(updated.scopeId).toBe(contact.scopeId);

      const denied = await notFoundError(
        auth.api.crmUpdateContact({ body: { contactId: foreign.id, jobTitle: "hacked" }, headers }),
      );
      expect(denied.code).toBe(CRM_ERROR_CODES.CONTACT_NOT_FOUND.code);
      const reloaded = await auth.api.crmGetContact({
        query: { contactId: foreign.id },
        headers: other.as(staff),
      });
      expect(reloaded.jobTitle ?? null).toBeNull();
    });

    it("enforces configured lifecycle transitions", async () => {
      const { auth, db, events, headers, contact } = await withContact();
      const move = (lifecycleStage: "lead" | "customer" | "churned") =>
        auth.api.crmUpdateContact({ body: { contactId: contact.id, lifecycleStage }, headers });

      await expect(move("churned")).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code },
      });
      await expect(move("customer")).resolves.toMatchObject({ lifecycleStage: "customer" });
      await expect(move("churned")).resolves.toMatchObject({ lifecycleStage: "churned" });
      // Final stage: no way back.
      await expect(move("customer")).rejects.toMatchObject({
        body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code },
      });
      await expect(
        auth.api.crmUpdateContact({
          // @ts-expect-error runtime validation of an unknown stage
          body: { contactId: contact.id, lifecycleStage: "vip" },
          headers,
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "contact", from: "lead", to: "customer" }),
        expect.objectContaining({ event: "lifecycle.stageChanged" }),
      );
      const transitions = await db.findMany<{ properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [
          { field: "contactId", value: contact.id },
          { field: "type", value: CRM_ACTIVITY_TYPES.lifecycleStageChanged },
        ],
      });
      expect(transitions).toHaveLength(2);
    });
  });

  describe("delete", () => {
    it("is denied (and concealed) without contact:delete", async () => {
      const { auth, user, workspace, staff } = await setup();
      const alice = await user("alice@example.com");
      const ws = await workspace("members", [alice]);
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Alice", linkedUserId: alice.id },
        headers: ws.as(staff),
      });
      const denied = await notFoundError(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: ws.as(alice) }),
      );
      const missing = await notFoundError(
        auth.api.crmDeleteContact({ body: { contactId: "missing" }, headers: ws.as(alice) }),
      );
      expect(denied).toEqual(missing);
      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers: ws.as(alice) }),
      ).resolves.toMatchObject({ id: contact.id });
    });

    it("deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes", async () => {
      const { auth, db, events, user, workspace, ws, staff } = await setup();
      const alice = await user("alice@example.com");
      await ws.join(alice);
      const other = await workspace("other");
      const contact = await auth.api.crmCreateContact({
        body: { firstName: "Alice", linkedUserId: alice.id, ownerUserId: staff.id },
        headers: ws.as(staff),
      });
      const kept = await auth.api.crmCreateContact({
        body: { firstName: "Kept" },
        headers: ws.as(staff),
      });
      const foreign = await auth.api.crmCreateContact({
        body: { firstName: "Foreign" },
        headers: other.as(staff),
      });
      const deal = await auth.api.crmCreateDeal({ body: { name: "ACME" }, headers: ws.as(staff) });
      const tag = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.tag,
        data: { scopeId: ws.scopeId, name: "VIP", slug: "vip" },
      });
      for (const c of [contact, kept, foreign]) {
        await db.create({
          model: CRM_MODELS.note,
          data: { scopeId: c.scopeId, contactId: c.id, content: "note" },
        });
        await db.create({ model: CRM_MODELS.contactTag, data: { contactId: c.id, tagId: tag.id } });
        await db.create({
          model: CRM_MODELS.dealContact,
          data: { contactId: c.id, dealId: deal.id },
        });
      }

      // Deleting from another scope is impossible (concealed).
      await expect(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: other.as(staff) }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });

      await expect(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: ws.as(staff) }),
      ).resolves.toEqual({ success: true });
      expect(events["contact.deleted"]).toHaveBeenCalledWith(
        {
          contactId: contact.id,
          scopeId: ws.scopeId,
        },
        expect.objectContaining({ event: "contact.deleted" }),
      );

      for (const model of [
        CRM_MODELS.contact,
        CRM_MODELS.activity,
        CRM_MODELS.note,
        CRM_MODELS.contactTag,
        CRM_MODELS.dealContact,
      ]) {
        const field = model === CRM_MODELS.contact ? "id" : "contactId";
        await expect(
          db.count({ model, where: [{ field, value: contact.id }] }),
          model,
        ).resolves.toBe(0);
        for (const survivor of [kept, foreign]) {
          await expect(
            db.count({ model, where: [{ field, value: survivor.id }] }),
            model,
          ).resolves.toBeGreaterThan(0);
        }
      }
      for (const [model, id] of [
        ["user", alice.id],
        ["user", staff.id],
        [CRM_MODELS.deal, deal.id],
        [CRM_MODELS.tag, tag.id],
        ["organization", ws.scopeId],
      ] as const) {
        await expect(
          db.findOne({ model, where: [{ field: "id", value: id }] }),
          model,
        ).resolves.toBeTruthy();
      }
      await expect(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: ws.as(staff) }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
    });
  });
});

describe("contacts API configuration", () => {
  it("is not registered when contacts are disabled", async () => {
    const { auth } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [
        crm({
          contacts: false,
          deals: true,
          lifecycle: { models: { deal: { stages: ["a", "b"] } } },
        }),
      ],
    });
    expect("crmCreateContact" in auth.api).toBe(false);
    expect("crmLinkContactUser" in auth.api).toBe(false);
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/list"),
    );
    expect(response.status).toBe(404);
  });

  it("works in single-scope mode without a contact lifecycle", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    const contact = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    expect(contact).not.toHaveProperty("lifecycleStage");
    expect(contact.scopeId).toBe("default");
    const updated = await auth.api.crmUpdateContact({
      body: { contactId: contact.id, jobTitle: "Founder" },
      headers,
    });
    expect(updated.jobTitle).toBe("Founder");
  });

  it("denies every contact action without a policy", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm()],
    });
    const { headers, user } = await signInWithTestUser();
    await expect(
      auth.api.crmCreateContact({ body: { firstName: "A", linkedUserId: user.id }, headers }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    await expect(auth.api.crmListContacts({ query: {}, headers })).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
    await expect(
      auth.api.crmGetContact({ query: { linkedUserId: user.id }, headers }),
    ).rejects.toMatchObject({ status: "NOT_FOUND" });
  });
});

/**
 * Regression: linking and unlinking wrote `linkedUserId` unconditionally, so
 * a request decided on a stale read silently overwrote a concurrent link (or
 * cleared a link to a user it was never authorized against). Both are now
 * compare-and-set. Deterministic interleaving: the competing write runs inside
 * the policy call, after the contact was loaded and before the write.
 */
describe.each(getTestKinds())("contact link compare-and-set on %s", (kind) => {
  async function racing() {
    const race: { during?: (() => Promise<unknown>) | undefined } = {};
    const authorize: CrmAuthorize = async ({ action }) => {
      if (action === "contact:link" && race.during) {
        const during = race.during;
        race.during = undefined;
        await during();
      }
      return true;
    };
    const events = { "contact.linked": vi.fn(), "contact.unlinked": vi.fn() };
    // The memory adapter has no foreign keys and (on Better Auth 1.6.0)
    // matches `eq null` strictly: the guard must hold there too.
    const typed = () => betterAuth({ plugins: [crm({ activities: true })] }); // type carrier
    const instance = await createCrmWorld<ReturnType<typeof typed>>(
      kind,
      crm({ activities: true, authorize, events }),
    );
    const { db } = instance;
    const { headers, id: me } = await instance.signUp("ops@example.com");
    const { id: other } = await instance.signUp("other@example.com");
    const contact = await instance.auth.api.crmCreateContact({
      body: { firstName: "Raced" },
      headers,
    });
    const setLink = (userId: string | null) => () =>
      db.update({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
        update: { linkedUserId: userId },
      });
    const stored = async () =>
      (
        await db.findOne<{ linkedUserId: string | null }>({
          model: CRM_MODELS.contact,
          where: [{ field: "id", value: contact.id }],
        })
      )?.linkedUserId ?? null;
    const timeline = (type: string) =>
      db.count({ model: CRM_MODELS.activity, where: [{ field: "type", value: type }] });
    return {
      ...instance,
      db,
      headers,
      me,
      other,
      contact,
      race,
      events,
      setLink,
      stored,
      timeline,
    };
  }

  it("does not overwrite a link made after the contact was read", async () => {
    const t = await racing();
    t.race.during = t.setLink(t.other);
    await expect(
      t.auth.api.crmLinkContactUser({
        body: { contactId: t.contact.id, userId: t.me },
        headers: t.headers,
      }),
    ).rejects.toMatchObject({
      status: "CONFLICT",
      body: { code: CRM_ERROR_CODES.LINK_CONFLICT.code },
    });
    await expect(t.stored()).resolves.toBe(t.other);
    await expect(t.timeline(CRM_ACTIVITY_TYPES.contactLinked)).resolves.toBe(0);
    expect(t.events["contact.linked"]).not.toHaveBeenCalled();
  });

  it("does not clear a link that changed after the contact was read", async () => {
    const t = await racing();
    await t.auth.api.crmLinkContactUser({
      body: { contactId: t.contact.id, userId: t.me },
      headers: t.headers,
    });
    t.race.during = t.setLink(t.other); // re-linked to another user meanwhile
    await expect(
      t.auth.api.crmUnlinkContactUser({ body: { contactId: t.contact.id }, headers: t.headers }),
    ).rejects.toMatchObject({
      status: "CONFLICT",
      body: { code: CRM_ERROR_CODES.LINK_CONFLICT.code },
    });
    await expect(t.stored()).resolves.toBe(t.other);
    await expect(t.timeline(CRM_ACTIVITY_TYPES.contactUnlinked)).resolves.toBe(0);
    expect(t.events["contact.unlinked"]).not.toHaveBeenCalled();
  });

  it("answers 404 when the contact was deleted before the write", async () => {
    const t = await racing();
    t.race.during = () =>
      t.db.delete({ model: CRM_MODELS.contact, where: [{ field: "id", value: t.contact.id }] });
    await expect(
      t.auth.api.crmLinkContactUser({
        body: { contactId: t.contact.id, userId: t.me },
        headers: t.headers,
      }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
  });
});

/**
 * Regression (roadmap P-15): "one linked contact per user per scope" was
 * check-then-insert, with the check outside the write's transaction. Two
 * concurrent requests both passed it and both committed, linking one user to
 * two contacts on every adapter (reproduced on SQLite, the memory adapter,
 * PostgreSQL 16 and MySQL 8.4). The check is now repeated inside the
 * transaction and settled after commit: a request that finds another contact
 * holding the link undoes its own write and answers 409.
 *
 * Deterministic interleaving: both requests wait in the `contact:link`
 * policy call until both have arrived, so both pass every check made before
 * the write before either writes.
 */
describe.each(getTestKinds())("one linked contact per user under concurrency on %s", (kind) => {
  async function racing() {
    let arrived = 0;
    let release: () => void = () => {};
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const race = { armed: false };
    const authorize: CrmAuthorize = async ({ action }) => {
      if (race.armed && action === "contact:link") {
        arrived += 1;
        if (arrived === 2) release();
        await barrier;
      }
      return true;
    };
    const events = {
      "contact.created": vi.fn(),
      "contact.linked": vi.fn(),
    };
    const typed = () => betterAuth({ plugins: [crm({ activities: true })] }); // type carrier
    const world = await createCrmWorld<ReturnType<typeof typed>>(
      kind,
      crm({ activities: true, authorize, events }),
    );
    const { headers, id: user } = await world.signUp("ops@example.com");
    const linkedTo = async () =>
      (
        await world.db.findMany<{ id: string }>({
          model: CRM_MODELS.contact,
          where: [{ field: "linkedUserId", value: user }],
        })
      ).map((contact) => contact.id);
    const timeline = () =>
      world.db.count({
        model: CRM_MODELS.activity,
        where: [{ field: "type", value: CRM_ACTIVITY_TYPES.contactLinked }],
      });
    return { ...world, headers, user, race, events, linkedTo, timeline };
  }

  /** Every rejection is `409 USER_ALREADY_LINKED`; returns the fulfilled values. */
  function settle<T>(results: PromiseSettledResult<T>[]): T[] {
    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({
          status: "CONFLICT",
          body: { code: CRM_ERROR_CODES.USER_ALREADY_LINKED.code },
        });
      }
    }
    return results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  }

  it("links one user to at most one contact when two links race", async () => {
    const t = await racing();
    const one = await t.auth.api.crmCreateContact({
      body: { firstName: "One" },
      headers: t.headers,
    });
    const two = await t.auth.api.crmCreateContact({
      body: { firstName: "Two" },
      headers: t.headers,
    });
    t.race.armed = true;
    const linked = settle(
      await Promise.allSettled(
        [one, two].map((contact) =>
          t.auth.api.crmLinkContactUser({
            body: { contactId: contact.id, userId: t.user },
            headers: t.headers,
          }),
        ),
      ),
    );

    const holders = await t.linkedTo();
    expect(holders.length).toBeLessThanOrEqual(1);
    // Whatever succeeded is exactly what is stored, recorded and announced.
    expect(linked.map((contact) => contact.id)).toEqual(holders);
    await expect(t.timeline()).resolves.toBe(holders.length);
    expect(t.events["contact.linked"]).toHaveBeenCalledTimes(holders.length);
    // The losing contact is left unlinked, not deleted.
    await expect(
      t.db.count({ model: CRM_MODELS.contact, where: [{ field: "linkedUserId", value: null }] }),
    ).resolves.toBe(2 - holders.length);
  });

  it("creates at most one contact linked to the user when a create races a link", async () => {
    const t = await racing();
    const existing = await t.auth.api.crmCreateContact({
      body: { firstName: "Existing" },
      headers: t.headers,
    });
    t.race.armed = true;
    const [created, linked] = await Promise.allSettled([
      t.auth.api.crmCreateContact({
        body: { firstName: "New", linkedUserId: t.user },
        headers: t.headers,
      }),
      t.auth.api.crmLinkContactUser({
        body: { contactId: existing.id, userId: t.user },
        headers: t.headers,
      }),
    ]);
    const succeeded = settle([created, linked] as PromiseSettledResult<{ id: string }>[]);

    const holders = await t.linkedTo();
    expect(holders.length).toBeLessThanOrEqual(1);
    expect(succeeded.map((contact) => contact.id)).toEqual(holders);
    await expect(t.timeline()).resolves.toBe(holders.length);
    expect(t.events["contact.linked"]).toHaveBeenCalledTimes(holders.length);
    // A rejected create leaves no contact behind and announces none.
    const contacts = await t.db.count({ model: CRM_MODELS.contact });
    expect(contacts).toBe(created.status === "fulfilled" ? 2 : 1);
    expect(t.events["contact.created"]).toHaveBeenCalledTimes(
      created.status === "fulfilled" ? 2 : 1,
    );
  });
});
