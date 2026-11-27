import { describe, expect, it, vi } from "vitest";
import { CRM_ACTIVITY_TYPES, CRM_ERROR_CODES, CRM_MODELS, type CrmAuthorize, crm } from "../../src";
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

const STAFF_EMAIL = "staff@example.com";
const REP_EMAIL = "rep@example.com";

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
 * Example policy:
 * - staff: everything;
 * - a sales rep: read/update contacts they own (`entity.ownerUserId`);
 * - any user: create, read and update their **own** contact, but not assign
 *   an owner, delete, or list.
 */
const policy: CrmAuthorize = ({ action, session, subject, entity }) => {
  const email = session.user.email;
  if (email === STAFF_EMAIL) return true;
  if (
    email === REP_EMAIL &&
    entity?.ownerUserId === session.user.id &&
    (action === "contact:read" || action === "contact:update")
  ) {
    return true;
  }
  const own = subject !== undefined && "userId" in subject && subject.userId === session.user.id;
  return own && ["contact:create", "contact:read", "contact:update"].includes(action);
};

function codeOf(error: unknown): unknown {
  return (error as { body?: { code?: unknown } }).body?.code;
}

/** Errors for id-probing: missing and forbidden must look identical. */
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
      "lifecycle.stageChanged": vi.fn(),
    };
    const instance = await createCrmTestInstance(adapter, {
      plugins: [
        crm({
          deals: true,
          activities: true,
          notes: true,
          tags: true,
          lifecycle,
          authorize,
          events,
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
    return { ...instance, events, user, staff };
  }

  describe("create", () => {
    it("creates a contact with the default stage, activity and events", async () => {
      const { auth, db, events, user, staff } = await setup();
      const alice = await user("alice@example.com");
      const contact = await auth.api.crmCreateContact({
        body: { userId: alice.id, jobTitle: "CTO", phone: "+49 30 1234567" },
        headers: staff.headers,
      });
      expect(contact).toMatchObject({
        userId: alice.id,
        lifecycleStage: "lead",
        jobTitle: "CTO",
        phone: "+49 30 1234567",
      });

      const activities = await db.findMany<{ type: string; actorUserId: string }>({
        model: CRM_MODELS.activity,
        where: [{ field: "contactId", value: contact.id }],
      });
      expect(activities).toEqual([
        expect.objectContaining({ type: CRM_ACTIVITY_TYPES.contactCreated, actorUserId: staff.id }),
      ]);
      expect(events["contact.created"]).toHaveBeenCalledWith({
        contact: expect.objectContaining({ id: contact.id }),
      });
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "contact", recordId: contact.id, from: null, to: "lead" }),
      );
    });

    it("accepts an explicit configured initial stage and rejects unknown stages", async () => {
      const { auth, user, staff } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      await expect(
        auth.api.crmCreateContact({
          body: { userId: alice.id, lifecycleStage: "customer" },
          headers: staff.headers,
        }),
      ).resolves.toMatchObject({ lifecycleStage: "customer" });
      await expect(
        auth.api.crmCreateContact({
          // @ts-expect-error runtime validation of an unknown stage
          body: { userId: bob.id, lifecycleStage: "vip" },
          headers: staff.headers,
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("lets users create only their own contact, without choosing an owner", async () => {
      const { auth, user } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");

      await expect(
        auth.api.crmCreateContact({ body: { userId: bob.id }, headers: alice.headers }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmCreateContact({
          body: { userId: alice.id, ownerUserId: alice.id },
          headers: alice.headers,
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmCreateContact({ body: { userId: alice.id }, headers: alice.headers }),
      ).resolves.toMatchObject({ userId: alice.id, ownerUserId: null });
    });

    it("ignores server-owned fields in the input", async () => {
      const { auth, user, staff } = await setup();
      const alice = await user("alice@example.com");
      const body = { userId: alice.id, id: "chosen-id", createdAt: new Date(0) };
      const contact = await auth.api.crmCreateContact({ body, headers: staff.headers });
      expect(contact.id).not.toBe("chosen-id");
      expect(new Date(contact.createdAt).getTime()).toBeGreaterThan(0);
    });

    it("validates referenced users and rejects duplicates", async () => {
      const { auth, user, staff } = await setup();
      const alice = await user("alice@example.com");
      for (const body of [
        { userId: "missing-user" },
        { userId: alice.id, ownerUserId: "missing" },
      ]) {
        await expect(
          auth.api.crmCreateContact({ body, headers: staff.headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      }
      await auth.api.crmCreateContact({ body: { userId: alice.id }, headers: staff.headers });
      await expect(
        auth.api.crmCreateContact({ body: { userId: alice.id }, headers: staff.headers }),
      ).rejects.toMatchObject({
        status: "CONFLICT",
        body: { code: CRM_ERROR_CODES.CONTACT_ALREADY_EXISTS.code },
      });
    });

    it.each([
      ["empty userId", { userId: "" }],
      ["invalid phone", { userId: "u", phone: "call me" }],
      ["oversized job title", { userId: "u", jobTitle: "x".repeat(201) }],
    ])("rejects invalid input: %s", async (_label, body) => {
      const { auth, staff } = await setup();
      await expect(
        auth.api.crmCreateContact({ body, headers: staff.headers }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("requires a session", async () => {
      const { auth } = await setup();
      await expect(auth.api.crmCreateContact({ body: { userId: "u" } })).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });
    });
  });

  describe("get", () => {
    it("returns the caller's own contact by id or by user", async () => {
      const { auth, user } = await setup();
      const alice = await user("alice@example.com");
      const created = await auth.api.crmCreateContact({
        body: { userId: alice.id },
        headers: alice.headers,
      });
      await expect(
        auth.api.crmGetContact({ query: { contactId: created.id }, headers: alice.headers }),
      ).resolves.toMatchObject({ id: created.id });
      await expect(
        auth.api.crmGetContact({ query: { userId: alice.id }, headers: alice.headers }),
      ).resolves.toMatchObject({ id: created.id });
    });

    it("does not reveal whether another tenant's contact exists", async () => {
      const { auth, user, staff } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const bobs = await auth.api.crmCreateContact({
        body: { userId: bob.id },
        headers: staff.headers,
      });

      const denied = await notFoundError(
        auth.api.crmGetContact({ query: { contactId: bobs.id }, headers: alice.headers }),
      );
      const missing = await notFoundError(
        auth.api.crmGetContact({ query: { contactId: "missing" }, headers: alice.headers }),
      );
      expect(denied).toEqual(missing);
      expect(denied).toMatchObject({ status: "NOT_FOUND", code: "CONTACT_NOT_FOUND" });

      // By user: authorized before any read, so existence is not revealed either.
      for (const userId of [bob.id, "missing-user"]) {
        await expect(
          auth.api.crmGetContact({ query: { userId }, headers: alice.headers }),
        ).rejects.toMatchObject({ status: "FORBIDDEN" });
      }
    });

    it("lets owners read the contacts they own", async () => {
      const { auth, user, staff } = await setup();
      const rep = await user(REP_EMAIL);
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const owned = await auth.api.crmCreateContact({
        body: { userId: alice.id, ownerUserId: rep.id },
        headers: staff.headers,
      });
      const other = await auth.api.crmCreateContact({
        body: { userId: bob.id },
        headers: staff.headers,
      });
      await expect(
        auth.api.crmGetContact({ query: { contactId: owned.id }, headers: rep.headers }),
      ).resolves.toMatchObject({ id: owned.id });
      await expect(
        auth.api.crmGetContact({ query: { contactId: other.id }, headers: rep.headers }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
    });

    it("requires exactly one of contactId or userId", async () => {
      const { auth, staff } = await setup();
      for (const query of [{}, { contactId: "c", userId: "u" }]) {
        await expect(
          auth.api.crmGetContact({ query, headers: staff.headers }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });
  });

  describe("list", () => {
    async function seeded() {
      const ctx = await setup();
      const { auth, user, staff } = ctx;
      const rep = await user(REP_EMAIL);
      const ids: Record<string, string> = {};
      for (const [name, stage, owner] of [
        ["u1", "lead", rep.id],
        ["u2", "lead", undefined],
        ["u3", "customer", rep.id],
        ["u4", "customer", undefined],
        ["u5", "lead", undefined],
      ] as const) {
        const u = await user(`${name}@example.com`);
        const contact = await auth.api.crmCreateContact({
          body: { userId: u.id, lifecycleStage: stage, ...(owner ? { ownerUserId: owner } : {}) },
          headers: staff.headers,
        });
        ids[name] = contact.id;
      }
      return { ...ctx, rep, ids };
    }

    it("is authorized separately from read", async () => {
      const { auth, user, rep } = await seeded();
      const alice = await user("alice@example.com");
      await auth.api.crmCreateContact({ body: { userId: alice.id }, headers: alice.headers });
      for (const headers of [alice.headers, rep.headers]) {
        await expect(auth.api.crmListContacts({ query: {}, headers })).rejects.toMatchObject({
          status: "FORBIDDEN",
        });
        // Filters do not change the authorization decision.
        await expect(
          auth.api.crmListContacts({ query: { ownerUserId: rep.id }, headers }),
        ).rejects.toMatchObject({ status: "FORBIDDEN" });
      }
    });

    it("filters by stage, owner and creation date", async () => {
      const { auth, staff, rep, ids } = await seeded();
      const idsOf = (page: { items: { id: string }[] }) => page.items.map((c) => c.id).sort();

      const leads = await auth.api.crmListContacts({
        query: { lifecycleStage: "lead" },
        headers: staff.headers,
      });
      expect(idsOf(leads)).toEqual([ids.u1, ids.u2, ids.u5].sort());

      const owned = await auth.api.crmListContacts({
        query: { ownerUserId: rep.id, lifecycleStage: "customer" },
        headers: staff.headers,
      });
      expect(idsOf(owned)).toEqual([ids.u3]);

      const future = new Date(Date.now() + 60_000).toISOString();
      const past = new Date(Date.now() - 60_000).toISOString();
      const none = await auth.api.crmListContacts({
        query: { createdAfter: future },
        headers: staff.headers,
      });
      expect(none.items).toEqual([]);
      const all = await auth.api.crmListContacts({
        query: { createdAfter: past, createdBefore: future },
        headers: staff.headers,
      });
      expect(all.items).toHaveLength(5);
    });

    it("paginates newest first, visiting every contact once", async () => {
      const { auth, staff, ids } = await seeded();
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await auth.api.crmListContacts({
          query: { limit: 2, ...(cursor ? { cursor } : {}) },
          headers: staff.headers,
        });
        seen.push(...page.items.map((c) => c.id));
        cursor = page.nextCursor ?? undefined;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect([...seen].sort()).toEqual(Object.values(ids).sort());
    });

    it("works over HTTP with string query values", async () => {
      const { auth, staff } = await seeded();
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/contact/list?limit=2&lifecycleStage=lead", {
          headers: staff.headers,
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
    });

    it.each([
      ["limit above maximum", { limit: 101 }],
      ["unknown stage", { lifecycleStage: "vip" }],
      ["invalid date", { createdAfter: "yesterday" }],
      ["empty owner", { ownerUserId: "" }],
    ])("rejects invalid filters: %s", async (_label, query) => {
      const { auth, staff } = await setup();
      await expect(
        auth.api.crmListContacts({ query: query as never, headers: staff.headers }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("rejects tampered cursors", async () => {
      const { auth, staff } = await setup();
      const error = await auth.api
        .crmListContacts({ query: { cursor: "bm9wZQ" }, headers: staff.headers })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(CRM_ERROR_CODES.INVALID_CURSOR.code);
    });
  });

  describe("update", () => {
    async function withAlice() {
      const ctx = await setup();
      const alice = await ctx.user("alice@example.com");
      const contact = await ctx.auth.api.crmCreateContact({
        body: { userId: alice.id },
        headers: alice.headers,
      });
      return { ...ctx, alice, contact };
    }

    it("updates explicit fields, clears with null, and emits changes", async () => {
      const { auth, db, events, alice, contact } = await withAlice();
      const updated = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, jobTitle: "CEO", phone: "+1 555 0100" },
        headers: alice.headers,
      });
      expect(updated).toMatchObject({ jobTitle: "CEO", phone: "+1 555 0100" });
      expect(events["contact.updated"]).toHaveBeenLastCalledWith({
        contact: expect.objectContaining({ id: contact.id }),
        changes: ["jobTitle", "phone"],
      });

      const cleared = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, phone: null },
        headers: alice.headers,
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
      // Field names only: values are not copied into the timeline.
      expect(JSON.stringify(activities)).not.toContain("555");
    });

    it("is a no-op when nothing changes", async () => {
      const { auth, events, alice, contact } = await withAlice();
      const same = await auth.api.crmUpdateContact({
        body: { contactId: contact.id, lifecycleStage: "lead" },
        headers: alice.headers,
      });
      expect(same.updatedAt).toEqual(contact.updatedAt);
      expect(events["contact.updated"]).not.toHaveBeenCalled();
    });

    it("cannot change the tenant or another tenant's contact", async () => {
      const { auth, user, staff, alice, contact } = await withAlice();
      const bob = await user("bob@example.com");
      const bobs = await auth.api.crmCreateContact({
        body: { userId: bob.id },
        headers: staff.headers,
      });

      // `userId` is not part of the update schema and is stripped.
      const body = { contactId: contact.id, userId: bob.id, jobTitle: "x" };
      const updated = await auth.api.crmUpdateContact({ body, headers: alice.headers });
      expect(updated.userId).toBe(alice.id);

      const denied = await notFoundError(
        auth.api.crmUpdateContact({
          body: { contactId: bobs.id, jobTitle: "hacked" },
          headers: alice.headers,
        }),
      );
      expect(denied.code).toBe(CRM_ERROR_CODES.CONTACT_NOT_FOUND.code);
      const reloaded = await auth.api.crmGetContact({
        query: { contactId: bobs.id },
        headers: staff.headers,
      });
      expect(reloaded.jobTitle).toBeNull();
    });

    it("requires contact:assign to change the owner and validates the owner", async () => {
      const { auth, user, staff, alice, contact } = await withAlice();
      const rep = await user(REP_EMAIL);
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, ownerUserId: alice.id },
          headers: alice.headers,
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, ownerUserId: "missing" },
          headers: staff.headers,
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, ownerUserId: rep.id },
          headers: staff.headers,
        }),
      ).resolves.toMatchObject({ ownerUserId: rep.id });
      // The new owner may now update it (policy uses entity.ownerUserId).
      await expect(
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, description: "Met at conference" },
          headers: rep.headers,
        }),
      ).resolves.toMatchObject({ description: "Met at conference" });
    });

    it("enforces configured lifecycle transitions", async () => {
      const { auth, db, events, alice, contact } = await withAlice();
      const move = (lifecycleStage: "lead" | "customer" | "churned") =>
        auth.api.crmUpdateContact({
          body: { contactId: contact.id, lifecycleStage },
          headers: alice.headers,
        });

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
          headers: alice.headers,
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "contact", from: "lead", to: "customer" }),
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
      const { auth, user } = await setup();
      const alice = await user("alice@example.com");
      const contact = await auth.api.crmCreateContact({
        body: { userId: alice.id },
        headers: alice.headers,
      });
      const denied = await notFoundError(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: alice.headers }),
      );
      const missing = await notFoundError(
        auth.api.crmDeleteContact({ body: { contactId: "missing" }, headers: alice.headers }),
      );
      expect(denied).toEqual(missing);
      await expect(
        auth.api.crmGetContact({ query: { contactId: contact.id }, headers: alice.headers }),
      ).resolves.toMatchObject({ id: contact.id });
    });

    it("deletes the contact and its dependent rows, keeping the user", async () => {
      const { auth, db, events, user, staff } = await setup();
      const alice = await user("alice@example.com");
      const bob = await user("bob@example.com");
      const contact = await auth.api.crmCreateContact({
        body: { userId: alice.id },
        headers: staff.headers,
      });
      const kept = await auth.api.crmCreateContact({
        body: { userId: bob.id },
        headers: staff.headers,
      });
      const deal = await auth.api.crmCreateDeal({ body: { name: "ACME" } });
      const tag = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.tag,
        data: { name: "VIP", slug: "vip" },
      });
      for (const contactId of [contact.id, kept.id]) {
        await db.create({ model: CRM_MODELS.note, data: { contactId, content: "note" } });
        await db.create({ model: CRM_MODELS.contactTag, data: { contactId, tagId: tag.id } });
        await db.create({ model: CRM_MODELS.dealContact, data: { contactId, dealId: deal.id } });
      }

      await expect(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: staff.headers }),
      ).resolves.toEqual({ success: true });
      expect(events["contact.deleted"]).toHaveBeenCalledWith({
        contactId: contact.id,
        userId: alice.id,
      });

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
        // The other contact's rows are untouched.
        await expect(
          db.count({ model, where: [{ field, value: kept.id }] }),
          model,
        ).resolves.toBeGreaterThan(0);
      }
      await expect(
        db.findOne({ model: "user", where: [{ field: "id", value: alice.id }] }),
      ).resolves.toBeTruthy();
      await expect(
        auth.api.crmDeleteContact({ body: { contactId: contact.id }, headers: staff.headers }),
      ).rejects.toMatchObject({ status: "NOT_FOUND" });
    });
  });
});

describe("contacts API configuration", () => {
  it("is not registered when contacts are disabled", async () => {
    const { auth } = await createCrmTestInstance("sqlite", {
      plugins: [
        crm({
          contacts: false,
          deals: true,
          lifecycle: { models: { deal: { stages: ["a", "b"] } } },
        }),
      ],
    });
    expect("crmCreateContact" in auth.api).toBe(false);
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/list"),
    );
    expect(response.status).toBe(404);
  });

  it("works without a contact lifecycle", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance("sqlite", {
      plugins: [crm({ authorize: () => true })],
    });
    const { headers, user } = await signInWithTestUser();
    const contact = await auth.api.crmCreateContact({ body: { userId: user.id }, headers });
    expect(contact).not.toHaveProperty("lifecycleStage");
    const updated = await auth.api.crmUpdateContact({
      body: { contactId: contact.id, jobTitle: "Founder" },
      headers,
    });
    expect(updated.jobTitle).toBe("Founder");
  });

  it("denies every contact action without a policy", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance("sqlite", {
      plugins: [crm()],
    });
    const { headers, user } = await signInWithTestUser();
    await expect(
      auth.api.crmCreateContact({ body: { userId: user.id }, headers }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    await expect(auth.api.crmListContacts({ query: {}, headers })).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
  });
});
