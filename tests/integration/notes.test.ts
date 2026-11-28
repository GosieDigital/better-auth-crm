import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmAction,
  type CrmAuthorize,
  type CrmAuthorizeContext,
  type CrmEventMap,
  type CrmNote,
  type CrmOptions,
  type CrmScopeOptions,
  crm,
  NOTE_MAX_LENGTH,
} from "../../src";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestKinds,
  type TestKind,
} from "../helpers/test-instance";

/**
 * Notes API (ADR 0030): `crmCreateNote`, `crmGetNote`, `crmListNotes`,
 * `crmUpdateNote`, `crmDeleteNote`. Runs on every configured database and on
 * Better Auth's memory adapter (no foreign keys, no transactions). Writes go
 * through the public endpoints; persisted state is checked in the `crmNote`
 * table directly, so a test cannot pass on the response alone.
 */

const TENANT_HEADER = "x-tenant-id";
const PASSWORD = "password1234";
const lifecycle = {
  models: { deal: { stages: ["open", { id: "won", outcome: "won", final: true }] } },
} as const;

type Role = "admin" | "author" | "subject-reader" | "note-lister" | "own-notes";

/**
 * Header-based tenancy with roles, as an application would configure it.
 * - admin: everything in the tenant;
 * - author: may read contacts, companies and deals; create and list notes;
 *   read, update and delete only the notes it wrote (and lists only those,
 *   through a list constraint);
 * - subject-reader: may read contacts, companies and deals; nothing on notes;
 * - note-lister: every note action (create, list, read, update, delete);
 *   may read no record;
 * - own-notes: like author, but lists without a constraint (a policy bug the
 *   list must fail closed on).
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
  const subjectReads: CrmAction[] = ["contact:read", "company:read", "deal:read"];
  const authorize: CrmAuthorize = (context) => {
    calls.push(context);
    const { action, session, scope: tenant, entity } = context;
    const role = members.get(session.user.id)?.get(tenant);
    const me = session.user.id;
    const ownNote = entity?.type === "note" && entity.authorUserId === me;
    switch (role) {
      case "admin":
        return true;
      case "subject-reader":
        return subjectReads.includes(action);
      case "note-lister":
        return ["note:create", "note:list", "note:read", "note:update", "note:delete"].includes(
          action,
        );
      case "author":
      case "own-notes":
        if (subjectReads.includes(action) || action === "note:create") return true;
        if (action === "note:list") {
          return role === "author" ? { where: { authorUserId: me } } : true;
        }
        if (action === "note:read" || action === "note:update" || action === "note:delete") {
          return ownNote;
        }
        return false;
      default:
        return false;
    }
  };
  return { members, scope, authorize, calls };
}

const baseOptions = {
  companies: true,
  deals: true,
  activities: true,
  notes: true,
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
    const ctx = await instance.auth.$context;
    return {
      auth,
      db: instance.db as unknown as DBAdapter,
      deleteUser: (id: string) => ctx.internalAdapter.deleteUser(id),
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
    deleteUser: (id: string) => ctx.internalAdapter.deleteUser(id),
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

const noteNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.NOTE_NOT_FOUND.code };
const contactNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code };
const dealNotFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code };
const invalidReference = {
  status: "BAD_REQUEST",
  code: CRM_ERROR_CODES.INVALID_REFERENCE.code,
};
const forbidden = { status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code };

type Subject = "contactId" | "companyId" | "dealId";

describe.each(getTestKinds())("notes API on %s", (kind) => {
  async function setup(opts: { noPolicy?: boolean } = {}) {
    const tenancy = appTenancy();
    const events: { [E in keyof CrmEventMap]?: CrmEventMap[E][] } = {};
    const record =
      <E extends keyof CrmEventMap>(event: E) =>
      (payload: CrmEventMap[E]) => {
        const list = (events[event] ?? []) as CrmEventMap[E][];
        list.push(payload);
        (events as Record<string, unknown[]>)[event] = list;
      };
    const world = await makeWorld(kind, {
      ...baseOptions,
      scope: tenancy.scope,
      ...(opts.noPolicy ? {} : { authorize: tenancy.authorize }),
      events: {
        "note.created": record("note.created"),
        "note.updated": record("note.updated"),
        "note.deleted": record("note.deleted"),
      },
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

    /** The stored row, read from the table (not through the API). */
    const stored = (id: string) =>
      world.db.findOne<CrmNote>({ model: CRM_MODELS.note, where: [{ field: "id", value: id }] });
    const countNotes = (where: { field: string; value: string }[] = []) =>
      world.db.count({ model: CRM_MODELS.note, where });

    /** One contact, company and deal in scope "a". */
    async function subjects(h: Headers = headers) {
      const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers: h });
      const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers: h });
      const deal = await api.crmCreateDeal({ body: { name: "Big deal" }, headers: h });
      return { contact, company, deal };
    }

    /** Inserts notes directly, with a controlled `createdAt`. */
    async function seed(
      subject: { [K in Subject]?: string },
      entries: { createdAt: Date; content?: string; authorUserId?: string | null }[],
      scopeId = "a",
    ) {
      const ids: string[] = [];
      for (const entry of entries) {
        const row = await world.db.create<Record<string, unknown>, { id: string }>({
          model: CRM_MODELS.note,
          data: {
            scopeId,
            contactId: null,
            companyId: null,
            dealId: null,
            ...subject,
            authorUserId: entry.authorUserId ?? null,
            content: entry.content ?? "seeded",
            createdAt: entry.createdAt,
            updatedAt: entry.createdAt,
          },
        });
        ids.push(row.id);
      }
      return ids;
    }

    /** Reads every page of a subject's notes with `limit`. */
    async function walk(query: { [K in Subject]?: string }, limit: number, h: Headers = headers) {
      const pages: CrmNote[][] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 1000; i++) {
        const page = await api.crmListNotes({
          query: { ...query, limit, ...(cursor ? { cursor } : {}) } as { contactId: string },
          headers: h,
        });
        pages.push(page.items);
        if (page.nextCursor === null) return pages;
        cursor = page.nextCursor;
      }
      throw new Error("pagination did not terminate");
    }

    return {
      ...world,
      api,
      tenancy,
      events,
      member,
      admin,
      headers,
      stored,
      countNotes,
      subjects,
      seed,
      walk,
    };
  }

  describe("create", () => {
    it("adds a note to a contact, a company and a deal, and persists it", async () => {
      const { api, headers, admin, stored, subjects, events } = await setup();
      const { contact, company, deal } = await subjects();
      const cases = [
        { subject: { contactId: contact.id }, field: "contactId" },
        { subject: { companyId: company.id }, field: "companyId" },
        { subject: { dealId: deal.id }, field: "dealId" },
      ] as const;
      for (const { subject, field } of cases) {
        const note = await api.crmCreateNote({
          body: { ...subject, content: `  About ${field}  ` } as {
            contactId: string;
            content: string;
          },
          headers,
        });
        const row = await stored(note.id);
        expect(row).toMatchObject({
          id: note.id,
          scopeId: "a",
          authorUserId: admin.id,
          content: `About ${field}`,
          contactId: field === "contactId" ? contact.id : null,
          companyId: field === "companyId" ? company.id : null,
          dealId: field === "dealId" ? deal.id : null,
        });
        expect(new Date(row?.createdAt ?? 0).getTime()).not.toBeNaN();
        expect(new Date(row?.updatedAt ?? 0).getTime()).not.toBeNaN();
        expect(note).toMatchObject({
          ...subject,
          content: `About ${field}`,
          authorUserId: admin.id,
        });
      }
      expect(events["note.created"]?.map((e) => e.note.content)).toEqual([
        "About contactId",
        "About companyId",
        "About dealId",
      ]);
      expect(events["note.created"]?.[0]?.note).toMatchObject({ contactId: contact.id });
    });

    it("never takes the author, scope, id or timestamps from input", async () => {
      const { api, headers, admin, member, stored, subjects } = await setup();
      const other = await member("other@example.com", { a: "admin" });
      const { contact } = await subjects();
      const past = new Date("2000-01-01T00:00:00Z");
      const note = await api.crmCreateNote({
        body: {
          contactId: contact.id,
          content: "Spoof attempt",
          authorUserId: other.id,
          scopeId: "b",
          id: "forged-id",
          createdAt: past,
          updatedAt: past,
        } as unknown as { contactId: string; content: string },
        headers,
      });
      expect(note.id).not.toBe("forged-id");
      const row = await stored(note.id);
      expect(row).toMatchObject({ scopeId: "a", authorUserId: admin.id });
      expect(new Date(row?.createdAt ?? 0).getTime()).toBeGreaterThan(past.getTime());
      await expect(stored("forged-id")).resolves.toBeNull();
    });

    it("rejects missing, other-scope and wrong-type subjects without writing", async () => {
      const { api, headers, admin, countNotes, subjects, events } = await setup();
      const { contact } = await subjects();
      const foreign = await api.crmCreateContact({
        body: { firstName: "Foreign" },
        headers: admin.as("b"),
      });
      const attempts = [
        { contactId: "missing" },
        { companyId: "missing" },
        { dealId: "missing" },
        { contactId: foreign.id },
        // A contact id is not a company or deal id.
        { companyId: contact.id },
        { dealId: contact.id },
      ];
      for (const subject of attempts) {
        await expect(
          rejection(
            api.crmCreateNote({
              body: { ...subject, content: "x" } as { contactId: string; content: string },
              headers,
            }),
          ),
          JSON.stringify(subject),
        ).resolves.toEqual(invalidReference);
      }
      await expect(countNotes()).resolves.toBe(0);
      expect(events["note.created"]).toBeUndefined();
    });

    it("validates content and the subject", async () => {
      const { api, headers, countNotes, subjects } = await setup();
      const { contact, company } = await subjects();
      const invalid = [
        { contactId: contact.id },
        { contactId: contact.id, content: "" },
        { contactId: contact.id, content: "   \n\t " },
        { contactId: contact.id, content: "x".repeat(NOTE_MAX_LENGTH + 1) },
        { contactId: contact.id, content: 42 },
        { content: "no subject" },
        { contactId: contact.id, companyId: company.id, content: "two subjects" },
        { contactId: "", content: "empty id" },
      ];
      for (const body of invalid) {
        await expect(
          rejection(
            api.crmCreateNote({ body: body as { contactId: string; content: string }, headers }),
          ),
          JSON.stringify(body).slice(0, 80),
        ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      }
      await expect(countNotes()).resolves.toBe(0);
      // The bound itself is accepted.
      const longest = await api.crmCreateNote({
        body: { contactId: contact.id, content: "y".repeat(NOTE_MAX_LENGTH) },
        headers,
      });
      expect(longest.content).toHaveLength(NOTE_MAX_LENGTH);
      await expect(countNotes()).resolves.toBe(1);
    });

    it("adds no timeline entries (roadmap D9)", async () => {
      const { api, headers, db, subjects } = await setup();
      const { contact } = await subjects();
      const timeline = () =>
        db.count({
          model: CRM_MODELS.activity,
          where: [{ field: "contactId", value: contact.id }],
        });
      const before = await timeline();
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Quiet" },
        headers,
      });
      await api.crmUpdateNote({ body: { noteId: note.id, content: "Still quiet" }, headers });
      await api.crmDeleteNote({ body: { noteId: note.id }, headers });
      await expect(timeline()).resolves.toBe(before);
    });
  });

  describe("get, update and delete", () => {
    it("gets a note by id", async () => {
      const { api, headers, subjects } = await setup();
      const { deal } = await subjects();
      const note = await api.crmCreateNote({ body: { dealId: deal.id, content: "Hi" }, headers });
      await expect(api.crmGetNote({ query: { noteId: note.id }, headers })).resolves.toMatchObject({
        id: note.id,
        dealId: deal.id,
        content: "Hi",
      });
      await expect(
        rejection(api.crmGetNote({ query: { noteId: "missing" }, headers })),
      ).resolves.toEqual(noteNotFound);
    });

    it("updates only the content; subject, author and scope never change", async () => {
      const { api, headers, admin, member, stored, subjects, events } = await setup();
      const second = await member("second@example.com", { a: "admin" });
      const { contact, company } = await subjects();
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Draft" },
        headers,
      });
      const before = await stored(note.id);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const updated = await api.crmUpdateNote({
        body: {
          noteId: note.id,
          content: "  Final  ",
          // Not part of the update schema: stripped.
          contactId: null,
          companyId: company.id,
          authorUserId: second.id,
          scopeId: "b",
        } as unknown as { noteId: string; content: string },
        headers: second.as("a"),
      });
      expect(updated.content).toBe("Final");
      const row = await stored(note.id);
      expect(row).toMatchObject({
        content: "Final",
        contactId: contact.id,
        companyId: null,
        authorUserId: admin.id,
        scopeId: "a",
      });
      expect(new Date(row?.updatedAt ?? 0).getTime()).toBeGreaterThan(
        new Date(before?.updatedAt ?? 0).getTime(),
      );
      expect(events["note.updated"]).toEqual([
        { note: expect.objectContaining({ id: note.id, content: "Final" }), changes: ["content"] },
      ]);
    });

    it("treats an unchanged content as a no-op (no write, no event)", async () => {
      const { api, headers, stored, subjects, events } = await setup();
      const { contact } = await subjects();
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Same" },
        headers,
      });
      const before = await stored(note.id);
      const result = await api.crmUpdateNote({
        body: { noteId: note.id, content: " Same " },
        headers,
      });
      expect(result.content).toBe("Same");
      const after = await stored(note.id);
      expect(new Date(after?.updatedAt ?? 0).getTime()).toBe(
        new Date(before?.updatedAt ?? 0).getTime(),
      );
      expect(events["note.updated"]).toBeUndefined();
    });

    it("validates update and delete input", async () => {
      const { api, headers, subjects, stored } = await setup();
      const { contact } = await subjects();
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Keep" },
        headers,
      });
      for (const body of [
        { noteId: note.id },
        { noteId: note.id, content: "" },
        { noteId: note.id, content: "z".repeat(NOTE_MAX_LENGTH + 1) },
        { content: "no id" },
        { noteId: "", content: "x" },
      ]) {
        await expect(
          rejection(
            api.crmUpdateNote({ body: body as { noteId: string; content: string }, headers }),
          ),
        ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      }
      await expect(
        rejection(api.crmDeleteNote({ body: {} as { noteId: string }, headers })),
      ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      await expect(stored(note.id)).resolves.toMatchObject({ content: "Keep" });
      await expect(
        rejection(api.crmUpdateNote({ body: { noteId: "missing", content: "x" }, headers })),
      ).resolves.toEqual(noteNotFound);
    });

    it("deletes a note and nothing else", async () => {
      const { api, headers, stored, countNotes, subjects, events, db } = await setup();
      const { contact } = await subjects();
      const gone = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Gone" },
        headers,
      });
      const kept = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Kept" },
        headers,
      });
      await expect(api.crmDeleteNote({ body: { noteId: gone.id }, headers })).resolves.toEqual({
        success: true,
      });
      await expect(stored(gone.id)).resolves.toBeNull();
      await expect(stored(kept.id)).resolves.toMatchObject({ content: "Kept" });
      await expect(countNotes()).resolves.toBe(1);
      await expect(
        db.count({ model: CRM_MODELS.contact, where: [{ field: "id", value: contact.id }] }),
      ).resolves.toBe(1);
      expect(events["note.deleted"]).toEqual([{ noteId: gone.id, scopeId: "a" }]);
      // Deleted notes are gone for every endpoint.
      for (const attempt of [
        () => api.crmGetNote({ query: { noteId: gone.id }, headers }),
        () => api.crmUpdateNote({ body: { noteId: gone.id, content: "x" }, headers }),
        () => api.crmDeleteNote({ body: { noteId: gone.id }, headers }),
      ]) {
        await expect(rejection(attempt())).resolves.toEqual(noteNotFound);
      }
      expect(events["note.deleted"]).toHaveLength(1);
    });
  });

  describe("list", () => {
    it("lists one record's notes, newest first, and nothing else", async () => {
      const { api, headers, admin, subjects, seed } = await setup();
      const { contact, company, deal } = await subjects();
      const other = await api.crmCreateContact({ body: { firstName: "Other" }, headers });
      const at = (day: number) => new Date(Date.UTC(2024, 0, day));
      const [d2, d1, d3] = await seed(
        { contactId: contact.id },
        [2, 1, 3].map((day) => ({ createdAt: at(day), content: `day ${day}` })),
      );
      await seed({ contactId: other.id }, [{ createdAt: at(4) }]);
      await seed({ companyId: company.id }, [{ createdAt: at(5) }]);
      await seed({ dealId: deal.id }, [{ createdAt: at(6) }]);
      // Same contact id in another scope (a forged row): never listed in "a".
      await seed({ contactId: contact.id }, [{ createdAt: at(7) }], "b");
      const fresh = await api.crmCreateNote({
        body: { contactId: contact.id, content: "now" },
        headers,
      });

      const page = await api.crmListNotes({ query: { contactId: contact.id }, headers });
      expect(page.items.map((n) => n.id)).toEqual([fresh.id, d3, d2, d1]);
      expect(page.nextCursor).toBeNull();
      expect(page.items.every((n) => n.contactId === contact.id && n.scopeId === "a")).toBe(true);
      expect(
        (await api.crmListNotes({ query: { companyId: company.id }, headers })).items,
      ).toHaveLength(1);
      expect((await api.crmListNotes({ query: { dealId: deal.id }, headers })).items).toHaveLength(
        1,
      );
      // The other scope sees only its own row, through its own contact... which
      // does not exist there, so the subject itself is hidden.
      await expect(
        rejection(api.crmListNotes({ query: { contactId: contact.id }, headers: admin.as("b") })),
      ).resolves.toEqual(contactNotFound);
    });

    it("pages through every note exactly once, including identical createdAt", async () => {
      const { subjects, seed, walk } = await setup();
      const { contact } = await subjects();
      const same = new Date("2025-03-01T10:00:00.000Z");
      const seeded = await seed(
        { contactId: contact.id },
        Array.from({ length: 23 }, (_, i) => ({
          createdAt: i < 15 ? same : new Date(Date.UTC(2025, 0, 1, 0, i)),
        })),
      );
      const sequences: string[][] = [];
      for (const limit of [1, 4, 7, 23, 100]) {
        const pages = await walk({ contactId: contact.id }, limit);
        const ids = pages.flat().map((n) => n.id);
        expect(ids).toHaveLength(23);
        expect(new Set(ids)).toEqual(new Set(seeded));
        for (const page of pages.slice(0, -1)) expect(page).toHaveLength(limit);
        sequences.push(ids);
      }
      for (const sequence of sequences) expect(sequence).toEqual(sequences[0]);
      // Newest first: the 15 tied notes (2025-03-01) precede the others.
      expect(new Set(sequences[0]?.slice(0, 15))).toEqual(new Set(seeded.slice(0, 15)));
    });

    it("validates the query", async () => {
      const { api, headers, subjects } = await setup();
      const { contact, deal } = await subjects();
      for (const query of [
        {},
        { contactId: contact.id, dealId: deal.id },
        { contactId: "" },
        { contactId: contact.id, limit: 0 },
        { contactId: contact.id, limit: 101 },
      ]) {
        await expect(
          rejection(api.crmListNotes({ query: query as { contactId: string }, headers })),
          JSON.stringify(query),
        ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      }
      await expect(
        rejection(api.crmListNotes({ query: { contactId: contact.id, cursor: "nope" }, headers })),
      ).resolves.toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_CURSOR.code });
      await expect(
        rejection(api.crmListNotes({ query: { dealId: "missing" }, headers })),
      ).resolves.toEqual(dealNotFound);
    });
  });

  describe("authorization", () => {
    it("requires a session and a resolvable scope", async () => {
      const { api, admin } = await setup();
      const anonymous = new Headers();
      await expect(
        rejection(
          api.crmCreateNote({ body: { contactId: "x", content: "x" }, headers: anonymous }),
        ),
      ).resolves.toMatchObject({ status: "UNAUTHORIZED" });
      await expect(
        rejection(api.crmListNotes({ query: { contactId: "x" }, headers: anonymous })),
      ).resolves.toMatchObject({ status: "UNAUTHORIZED" });
      const noTenant = new Headers(admin.as("a"));
      noTenant.delete(TENANT_HEADER);
      await expect(
        rejection(api.crmGetNote({ query: { noteId: "x" }, headers: noTenant })),
      ).resolves.toEqual({ status: "FORBIDDEN", code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code });
    });

    it("denies everything without a policy (default-deny)", async () => {
      const { api, headers, db, seed, countNotes } = await setup({ noPolicy: true });
      const contact = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "a", firstName: "Seeded" },
      });
      const [noteId = ""] = await seed({ contactId: contact.id }, [{ createdAt: new Date() }]);
      await expect(
        rejection(api.crmCreateNote({ body: { contactId: contact.id, content: "x" }, headers })),
      ).resolves.toEqual(forbidden);
      await expect(
        rejection(api.crmListNotes({ query: { contactId: contact.id }, headers })),
      ).resolves.toEqual(forbidden);
      for (const attempt of [
        () => api.crmGetNote({ query: { noteId }, headers }),
        () => api.crmUpdateNote({ body: { noteId, content: "x" }, headers }),
        () => api.crmDeleteNote({ body: { noteId }, headers }),
      ]) {
        await expect(rejection(attempt())).resolves.toEqual(noteNotFound);
      }
      await expect(countNotes()).resolves.toBe(1);
    });

    it("needs note:create and <entity>:read on the subject to add a note", async () => {
      const { api, headers, member, subjects, countNotes, tenancy } = await setup();
      const reader = await member("reader@example.com", { a: "subject-reader" });
      const lister = await member("lister@example.com", { a: "note-lister" });
      const { contact } = await subjects();
      // Readable subject, but no note:create → FORBIDDEN before any read.
      tenancy.calls.length = 0;
      await expect(
        rejection(
          api.crmCreateNote({
            body: { contactId: contact.id, content: "x" },
            headers: reader.as("a"),
          }),
        ),
      ).resolves.toEqual(forbidden);
      expect(tenancy.calls.map((call) => call.action)).toEqual(["note:create"]);
      // note:create, but the subject is not readable → like a missing subject.
      await expect(
        rejection(
          api.crmCreateNote({
            body: { contactId: contact.id, content: "x" },
            headers: lister.as("a"),
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(countNotes()).resolves.toBe(0);
      await expect(
        api.crmCreateNote({ body: { contactId: contact.id, content: "ok" }, headers }),
      ).resolves.toMatchObject({ content: "ok" });
    });

    it("lets a policy restrict notes to their author (entity.authorUserId)", async () => {
      const { api, headers, member, stored, subjects, tenancy } = await setup();
      const alice = await member("alice@example.com", { a: "author" });
      const bob = await member("bob@example.com", { a: "author" });
      const { contact } = await subjects();
      const mine = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Alice's" },
        headers: alice.as("a"),
      });
      const theirs = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Bob's" },
        headers: bob.as("a"),
      });
      expect(mine.authorUserId).toBe(alice.id);

      tenancy.calls.length = 0;
      await expect(
        api.crmGetNote({ query: { noteId: mine.id }, headers: alice.as("a") }),
      ).resolves.toMatchObject({ id: mine.id });
      // The note action on the stored note, then read access to its record.
      expect(tenancy.calls.map((call) => [call.action, call.entity])).toEqual([
        ["note:read", { type: "note", id: mine.id, scopeId: "a", authorUserId: alice.id }],
        ["contact:read", expect.objectContaining({ type: "contact", id: contact.id })],
      ]);

      // Another author's note looks missing, for every operation.
      for (const attempt of [
        () => api.crmGetNote({ query: { noteId: theirs.id }, headers: alice.as("a") }),
        () =>
          api.crmUpdateNote({
            body: { noteId: theirs.id, content: "hijack" },
            headers: alice.as("a"),
          }),
        () => api.crmDeleteNote({ body: { noteId: theirs.id }, headers: alice.as("a") }),
      ]) {
        await expect(rejection(attempt())).resolves.toEqual(noteNotFound);
      }
      await expect(stored(theirs.id)).resolves.toMatchObject({ content: "Bob's" });

      await api.crmUpdateNote({
        body: { noteId: mine.id, content: "Alice's, edited" },
        headers: alice.as("a"),
      });
      await expect(stored(mine.id)).resolves.toMatchObject({ content: "Alice's, edited" });

      // The list constraint narrows the list to her own notes.
      tenancy.calls.length = 0;
      const page = await api.crmListNotes({
        query: { contactId: contact.id },
        headers: alice.as("a"),
      });
      expect(page.items.map((n) => n.id)).toEqual([mine.id]);
      expect(tenancy.calls.map((call) => call.action)).toEqual([
        "note:list",
        "contact:read",
        "note:read",
      ]);
      // The admin sees both.
      const all = await api.crmListNotes({ query: { contactId: contact.id }, headers });
      expect(all.items.map((n) => n.id).sort()).toEqual([mine.id, theirs.id].sort());

      await api.crmDeleteNote({ body: { noteId: mine.id }, headers: alice.as("a") });
      await expect(stored(mine.id)).resolves.toBeNull();
    });

    it("fails closed when a list would contain an unreadable note (ADR 0025)", async () => {
      const { api, member, subjects } = await setup();
      const alice = await member("alice@example.com", { a: "own-notes" });
      const bob = await member("bob@example.com", { a: "own-notes" });
      const { contact } = await subjects();
      await api.crmCreateNote({
        body: { contactId: contact.id, content: "Bob's" },
        headers: bob.as("a"),
      });
      await expect(
        rejection(api.crmListNotes({ query: { contactId: contact.id }, headers: alice.as("a") })),
      ).resolves.toEqual(forbidden);
    });

    it("hides notes on a record the caller cannot read, even with every note action", async () => {
      const { api, headers, member, stored, subjects, events } = await setup();
      const lister = await member("lister@example.com", { a: "note-lister" });
      const { contact, deal } = await subjects();
      const onContact = await api.crmCreateNote({
        body: { contactId: contact.id, content: "About Ada" },
        headers,
      });
      const onDeal = await api.crmCreateNote({
        body: { dealId: deal.id, content: "About the deal" },
        headers,
      });
      for (const note of [onContact, onDeal]) {
        for (const attempt of [
          () => api.crmGetNote({ query: { noteId: note.id }, headers: lister.as("a") }),
          () =>
            api.crmUpdateNote({
              body: { noteId: note.id, content: "overwritten" },
              headers: lister.as("a"),
            }),
          () => api.crmDeleteNote({ body: { noteId: note.id }, headers: lister.as("a") }),
        ]) {
          await expect(rejection(attempt())).resolves.toEqual(noteNotFound);
        }
        await expect(stored(note.id)).resolves.toMatchObject({ content: note.content });
      }
      expect(events["note.updated"]).toBeUndefined();
      expect(events["note.deleted"]).toBeUndefined();
    });

    it("needs note:list and <entity>:read on the subject to list", async () => {
      const { api, member, subjects } = await setup();
      const reader = await member("reader@example.com", { a: "subject-reader" });
      const lister = await member("lister@example.com", { a: "note-lister" });
      const { contact } = await subjects();
      // No note:list → FORBIDDEN, before the subject is even looked at.
      await expect(
        rejection(api.crmListNotes({ query: { contactId: "missing" }, headers: reader.as("a") })),
      ).resolves.toEqual(forbidden);
      // note:list but no contact:read → the subject is hidden.
      await expect(
        rejection(api.crmListNotes({ query: { contactId: contact.id }, headers: lister.as("a") })),
      ).resolves.toEqual(contactNotFound);
    });
  });

  describe("scope isolation", () => {
    it("never reads, changes or deletes a note of another scope", async () => {
      const { api, headers, admin, stored, subjects, member } = await setup();
      const outsider = await member("outsider@example.com", { b: "admin" });
      const { contact } = await subjects(admin.as("b"));
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Scope b" },
        headers: admin.as("b"),
      });
      expect(note.scopeId).toBe("b");
      // From scope "a" (even with full rights there), and for a user of "b"
      // asking for "a" (no scope resolves).
      for (const attempt of [
        () => api.crmGetNote({ query: { noteId: note.id }, headers }),
        () => api.crmUpdateNote({ body: { noteId: note.id, content: "x" }, headers }),
        () => api.crmDeleteNote({ body: { noteId: note.id }, headers }),
      ]) {
        await expect(rejection(attempt())).resolves.toEqual(noteNotFound);
      }
      await expect(
        rejection(api.crmGetNote({ query: { noteId: note.id }, headers: outsider.as("a") })),
      ).resolves.toMatchObject({ status: "FORBIDDEN" });
      await expect(stored(note.id)).resolves.toMatchObject({ content: "Scope b", scopeId: "b" });
      await expect(
        api.crmGetNote({ query: { noteId: note.id }, headers: outsider.as("b") }),
      ).resolves.toMatchObject({ id: note.id });
    });
  });

  describe("lifecycle", () => {
    it("removes a record's notes with the record, and only those", async () => {
      const { api, headers, countNotes, subjects } = await setup();
      const target = await subjects();
      const control = await subjects();
      for (const set of [target, control]) {
        await api.crmCreateNote({ body: { contactId: set.contact.id, content: "c" }, headers });
        await api.crmCreateNote({ body: { companyId: set.company.id, content: "co" }, headers });
        await api.crmCreateNote({ body: { dealId: set.deal.id, content: "d" }, headers });
      }
      const count = (field: Subject, value: string) => countNotes([{ field, value }]);
      await api.crmDeleteContact({ body: { contactId: target.contact.id }, headers });
      await expect(count("contactId", target.contact.id)).resolves.toBe(0);
      await api.crmDeleteCompany({ body: { companyId: target.company.id }, headers });
      await expect(count("companyId", target.company.id)).resolves.toBe(0);
      await api.crmDeleteDeal({ body: { dealId: target.deal.id }, headers });
      await expect(count("dealId", target.deal.id)).resolves.toBe(0);
      await expect(countNotes()).resolves.toBe(3);
      await expect(count("contactId", control.contact.id)).resolves.toBe(1);
      await expect(count("companyId", control.company.id)).resolves.toBe(1);
      await expect(count("dealId", control.deal.id)).resolves.toBe(1);
    });

    it("clears authorUserId when the author's user is deleted, and keeps the note", async () => {
      const { api, member, stored, subjects, deleteUser, headers } = await setup();
      const author = await member("author@example.com", { a: "author" });
      const { contact } = await subjects();
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Written by a leaver" },
        headers: author.as("a"),
      });
      await deleteUser(author.id);
      await expect(stored(note.id)).resolves.toMatchObject({
        content: "Written by a leaver",
        authorUserId: null,
      });
      await expect(api.crmGetNote({ query: { noteId: note.id }, headers })).resolves.toMatchObject({
        authorUserId: null,
      });
    });
  });

  describe("HTTP", () => {
    it("is reachable over HTTP with a session", async () => {
      const { auth, headers, stored, subjects } = await setup();
      const { contact } = await subjects();
      const base = "http://localhost:3000/api/auth/crm/note";
      const post = (path: string, body: unknown, h: Headers = headers) =>
        auth.handler(
          new Request(`${base}/${path}`, {
            method: "POST",
            headers: (() => {
              const merged = new Headers(h);
              merged.set("content-type", "application/json");
              return merged;
            })(),
            body: JSON.stringify(body),
          }),
        );

      const anonymous = await post(
        "create",
        { contactId: contact.id, content: "x" },
        new Headers(),
      );
      expect(anonymous.status).toBe(401);

      const created = await post("create", { contactId: contact.id, content: "Over HTTP" });
      expect(created.status).toBe(200);
      const note = (await created.json()) as { id: string; createdAt: string };
      expect(typeof note.createdAt).toBe("string");
      await expect(stored(note.id)).resolves.toMatchObject({ content: "Over HTTP" });

      const listed = await auth.handler(
        new Request(`${base}/list?contactId=${contact.id}&limit=1`, { headers }),
      );
      expect(listed.status).toBe(200);
      const page = (await listed.json()) as { items: { id: string }[] };
      expect(page.items.map((n) => n.id)).toEqual([note.id]);

      const got = await auth.handler(new Request(`${base}/get?noteId=${note.id}`, { headers }));
      expect(((await got.json()) as { content: string }).content).toBe("Over HTTP");

      expect((await post("update", { noteId: note.id, content: "Edited" })).status).toBe(200);
      await expect(stored(note.id)).resolves.toMatchObject({ content: "Edited" });

      const invalid = await post("create", { contactId: contact.id, content: "" });
      expect(invalid.status).toBe(400);
      expect(((await invalid.json()) as { code: string }).code).toBe("VALIDATION_ERROR");

      expect((await post("delete", { noteId: note.id })).status).toBe(200);
      await expect(stored(note.id)).resolves.toBeNull();
      const missing = await auth.handler(new Request(`${base}/get?noteId=${note.id}`, { headers }));
      expect(missing.status).toBe(404);
      expect(((await missing.json()) as { code: string }).code).toBe(
        CRM_ERROR_CODES.NOTE_NOT_FOUND.code,
      );
    });
  });
});

describe("notes with some modules disabled", () => {
  it("treats a subject of a disabled module like a missing record", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ notes: true, authorize: () => true })],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    const note = await api.crmCreateNote({
      body: { contactId: contact.id, content: "Contacts only" },
      headers,
    });
    // Only the enabled subject column exists.
    const ctx = await instance.auth.$context;
    const row = await ctx.adapter.findOne<Record<string, unknown>>({
      model: CRM_MODELS.note,
      where: [{ field: "id", value: note.id }],
    });
    expect(row).toMatchObject({ contactId: contact.id });
    expect(row && "dealId" in row ? row.dealId : null).toBeNull();
    await expect(
      rejection(api.crmCreateNote({ body: { dealId: contact.id, content: "x" }, headers })),
    ).resolves.toEqual(invalidReference);
    await expect(
      rejection(api.crmCreateNote({ body: { companyId: contact.id, content: "x" }, headers })),
    ).resolves.toEqual(invalidReference);
    await expect(
      rejection(api.crmListNotes({ query: { dealId: contact.id }, headers })),
    ).resolves.toEqual(dealNotFound);
    await expect(
      api.crmListNotes({ query: { contactId: contact.id }, headers }),
    ).resolves.toMatchObject({ items: [expect.objectContaining({ id: note.id })] });
  });

  it("works for deals without contacts", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [
        crm({ contacts: false, deals: true, notes: true, lifecycle, authorize: () => true }),
      ],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    const deal = await api.crmCreateDeal({ body: { name: "Solo" }, headers });
    const note = await api.crmCreateNote({ body: { dealId: deal.id, content: "x" }, headers });
    await expect(api.crmListNotes({ query: { dealId: deal.id }, headers })).resolves.toMatchObject({
      items: [expect.objectContaining({ id: note.id })],
    });
    await expect(
      rejection(api.crmCreateNote({ body: { contactId: deal.id, content: "x" }, headers })),
    ).resolves.toEqual(invalidReference);
  });

  it("does not exist without the notes module", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ activities: true, authorize: () => true })],
    });
    const { headers } = await instance.signInWithTestUser();
    for (const key of [
      "crmCreateNote",
      "crmGetNote",
      "crmListNotes",
      "crmUpdateNote",
      "crmDeleteNote",
    ]) {
      expect(key in instance.auth.api, key).toBe(false);
    }
    const listed = await instance.auth.handler(
      new Request("http://localhost:3000/api/auth/crm/note/list?contactId=x", { headers }),
    );
    expect(listed.status).toBe(404);
    const created = await instance.auth.handler(
      new Request("http://localhost:3000/api/auth/crm/note/create", {
        method: "POST",
        headers: { ...Object.fromEntries(headers), "content-type": "application/json" },
        body: JSON.stringify({ contactId: "x", content: "x" }),
      }),
    );
    expect(created.status).toBe(404);
  });
});
