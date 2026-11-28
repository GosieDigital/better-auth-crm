import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CreateActivityInput,
  type CrmAction,
  type CrmAuthorize,
  type CrmOptions,
  type CrmScopeOptions,
  crm,
  type ListActivitiesInput,
} from "../../src";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestKinds,
  type TestKind,
} from "../helpers/test-instance";

/**
 * Activities API (ADR 0023): calls, meetings, emails and tasks stored in
 * `crmActivityRecord`. Every suite runs on SQLite (foreign keys enforced) and
 * on Better Auth's memory adapter (no foreign keys, no transaction
 * isolation), so integrity never depends on the database doing the work.
 */

const TENANT_HEADER = "x-tenant-id";
const PASSWORD = "password1234";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;

type Role = "admin" | "rep" | "viewer";

/**
 * Application-defined tenancy: the tenant comes from a header and is verified
 * against a trusted membership table by the scope resolver.
 * - admin: everything in the tenant;
 * - rep: read/list/create activities, update/delete the ones they own; read
 *   contacts, companies and deals — no assignment;
 * - viewer: read/list activities only (cannot read contacts, companies, deals).
 * Assignment targets must be members of the tenant.
 */
function appTenancy() {
  const members = new Map<string, Map<string, Role>>();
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
  const authorize: CrmAuthorize = ({ action, session, scope: tenant, entity, targetUserId }) => {
    const role = roleOf(session.user.id, tenant);
    if (!role) return false;
    if (targetUserId != null && !roleOf(targetUserId, tenant)) return false;
    if (role === "admin") return true;
    if (action === "activity:read" || action === "activity:list") return true;
    if (role !== "rep") return false;
    const reads: CrmAction[] = ["activity:create", "contact:read", "company:read", "deal:read"];
    if (reads.includes(action)) return true;
    if (action === "activity:update" || action === "activity:delete") {
      return entity?.ownerUserId === session.user.id;
    }
    return false;
  };
  return { members, scope, authorize };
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

type Kind = TestKind;
const KINDS: Kind[] = getTestKinds();

/**
 * One isolated Better Auth instance on `kind`, with a `signUp` helper that
 * returns the user id and session headers.
 */
async function makeWorld(kind: Kind, options: CrmOptions) {
  const plugin = crm(options as typeof baseOptions);
  if (kind !== "memory") {
    const instance = await createCrmTestInstance(kind, { plugins: [plugin] });
    const auth = instance.auth as unknown as Auth;
    return {
      auth,
      db: instance.db as unknown as DBAdapter,
      deleteUser: async (id: string) => (await auth.$context).internalAdapter.deleteUser(id),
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
    (e: unknown) =>
      e as { status: unknown; statusCode: number; body: { code: string; message?: string } },
  );
  // Better Auth reports schema validation failures with a numeric status.
  const status = typeof error.status === "number" ? "BAD_REQUEST" : error.status;
  return { status, code: error.body.code };
}

const notFound = { status: "NOT_FOUND", code: CRM_ERROR_CODES.ACTIVITY_NOT_FOUND.code };
const forbidden = { status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code };
const invalidReference = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_REFERENCE.code };
const taskOnly = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.TASK_ONLY_FIELD.code };

describe.each(KINDS)("activities API on %s", (kind) => {
  /**
   * Tenants `a` and `b`. `race.during` (when set) runs once, inside the policy
   * call for `race.on`, i.e. after the record or reference was loaded and
   * before the write — a deterministic stand-in for a concurrent request.
   */
  async function setup(
    opts: { noPolicy?: boolean; wrap?: (base: CrmAuthorize) => CrmAuthorize } = {},
  ) {
    const tenancy = appTenancy();
    const race: { on?: CrmAction; during?: () => Promise<unknown> } = {};
    const policy = opts.wrap ? opts.wrap(tenancy.authorize) : tenancy.authorize;
    const authorize: CrmAuthorize = async (context) => {
      if (race.during && context.action === race.on) {
        const during = race.during;
        race.during = undefined;
        await during();
      }
      return policy(context);
    };
    const events = {
      "activity.created": vi.fn(),
      "activity.updated": vi.fn(),
      "activity.deleted": vi.fn(),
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
    async function graph(name: string, h: Headers = headers) {
      const company = await api.crmCreateCompany({ body: { name }, headers: h });
      const contact = await api.crmCreateContact({
        body: { firstName: name, companyId: company.id },
        headers: h,
      });
      const deal = await api.crmCreateDeal({ body: { name, companyId: company.id }, headers: h });
      return { company, contact, deal };
    }
    const stored = (id: string) =>
      world.db.findOne<Record<string, unknown>>({
        model: CRM_MODELS.activityRecord,
        where: [{ field: "id", value: id }],
      });
    return { ...world, api, tenancy, race, events, member, admin, headers, graph, stored };
  }

  describe("CRUD", () => {
    it("creates, reads, lists, updates and deletes an activity linked to a contact, company and deal", async () => {
      const { api, headers, admin, graph, events, stored, db } = await setup();
      const { contact, company, deal } = await graph("Acme");
      const occurredAt = new Date("2026-11-01T10:00:00.000Z");

      const call = await api.crmCreateActivity({
        body: {
          type: "call",
          title: "Discovery call",
          description: "Budget confirmed",
          occurredAt: occurredAt.toISOString(),
          ownerUserId: admin.id,
          contactId: contact.id,
          companyId: company.id,
          dealId: deal.id,
        },
        headers,
      });
      expect(call).toMatchObject({
        scopeId: "a",
        type: "call",
        title: "Discovery call",
        description: "Budget confirmed",
        status: null,
        dueAt: null,
        completedAt: null,
        ownerUserId: admin.id,
        contactId: contact.id,
        companyId: company.id,
        dealId: deal.id,
      });
      expect(new Date(call.occurredAt).getTime()).toBe(occurredAt.getTime());
      expect(events["activity.created"]).toHaveBeenCalledWith({ activity: call });

      await expect(
        api.crmGetActivity({ query: { activityId: call.id }, headers }),
      ).resolves.toMatchObject({ id: call.id, title: "Discovery call" });
      const page = await api.crmListActivities({ query: {}, headers });
      expect(page.items.map((a) => a.id)).toEqual([call.id]);

      const updated = await api.crmUpdateActivity({
        body: { activityId: call.id, title: "Discovery call (done)", description: null },
        headers,
      });
      expect(updated).toMatchObject({ title: "Discovery call (done)", description: null });
      expect(events["activity.updated"]).toHaveBeenCalledWith({
        activity: updated,
        changes: ["title", "description"],
      });
      // No change → no write, no event.
      await api.crmUpdateActivity({ body: { activityId: call.id, title: updated.title }, headers });
      expect(events["activity.updated"]).toHaveBeenCalledTimes(1);

      await expect(
        api.crmDeleteActivity({ body: { activityId: call.id }, headers }),
      ).resolves.toEqual({ success: true });
      expect(events["activity.deleted"]).toHaveBeenCalledWith({
        activityId: call.id,
        scopeId: "a",
      });
      await expect(stored(call.id)).resolves.toBeNull();
      await expect(
        rejection(api.crmGetActivity({ query: { activityId: call.id }, headers })),
      ).resolves.toEqual(notFound);
      // Deleting an activity never touches what it was linked to.
      for (const [model, id] of [
        [CRM_MODELS.contact, contact.id],
        [CRM_MODELS.company, company.id],
        [CRM_MODELS.deal, deal.id],
        ["user", admin.id],
      ] as const) {
        await expect(db.count({ model, where: [{ field: "id", value: id }] }), model).resolves.toBe(
          1,
        );
      }
    });

    it("creates activities without any link and with only some links", async () => {
      const { api, headers, graph } = await setup();
      const { deal } = await graph("Acme");
      const email = await api.crmCreateActivity({
        body: { type: "email", title: "Newsletter" },
        headers,
      });
      expect(email).toMatchObject({ contactId: null, companyId: null, dealId: null });
      const meeting = await api.crmCreateActivity({
        body: { type: "meeting", title: "Kick-off", dealId: deal.id },
        headers,
      });
      expect(meeting).toMatchObject({ dealId: deal.id, contactId: null, companyId: null });
      expect(meeting.occurredAt).toBeTruthy();
    });

    it("never lets clients set the scope, completion time, type or timestamps", async () => {
      const { api, headers, stored } = await setup();
      const sneaky = {
        type: "task",
        title: "T",
        scopeId: "b",
        completedAt: "2020-01-01T00:00:00.000Z",
        createdAt: "2020-01-01T00:00:00.000Z",
        id: "chosen",
      } as unknown as { type: "task"; title: string };
      const task = await api.crmCreateActivity({ body: sneaky, headers });
      expect(task.id).not.toBe("chosen");
      expect(task).toMatchObject({ scopeId: "a", status: "open", completedAt: null });
      expect(new Date(task.createdAt).getFullYear()).toBeGreaterThan(2020);

      await api.crmUpdateActivity({
        body: { activityId: task.id, type: "call", scopeId: "b" } as unknown as {
          activityId: string;
        },
        headers,
      });
      await expect(stored(task.id)).resolves.toMatchObject({ type: "task", scopeId: "a" });
    });
  });

  describe("HTTP", () => {
    it("is reachable over HTTP with a session and parses query strings", async () => {
      const { auth, headers } = await setup();
      const url = (path: string) => `http://localhost:3000/api/auth/crm/activity/${path}`;
      const anonymous = await auth.handler(new Request(url("list")));
      expect(anonymous.status).toBe(401);
      const response = await auth.handler(
        new Request(url("create"), {
          method: "POST",
          headers: new Headers([...headers, ["content-type", "application/json"]]),
          body: JSON.stringify({
            type: "task",
            title: "Over HTTP",
            dueAt: "2026-12-01T09:00:00Z",
            scopeId: "b",
          }),
        }),
      );
      expect(response.status).toBe(200);
      const created = (await response.json()) as { id: string; scopeId: string; status: string };
      expect(created).toMatchObject({ scopeId: "a", status: "open" });
      const list = await auth.handler(
        new Request(
          `${url("list")}?type=task&status=open&dueBefore=2026-12-02T00:00:00Z&sortBy=occurredAt&sortDirection=asc&limit=5`,
          { headers },
        ),
      );
      expect(list.status).toBe(200);
      const page = (await list.json()) as { items: { id: string }[]; nextCursor: string | null };
      expect(page).toEqual({
        items: [expect.objectContaining({ id: created.id })],
        nextCursor: null,
      });
      const bad = await auth.handler(new Request(`${url("list")}?type=lunch`, { headers }));
      expect(bad.status).toBe(400);
    });
  });

  describe("tasks", () => {
    it("tracks status and keeps completedAt consistent with it", async () => {
      const { api, headers, stored } = await setup();
      const dueAt = "2026-12-01T09:00:00.000Z";
      const task = await api.crmCreateActivity({
        body: { type: "task", title: "Send proposal", dueAt },
        headers,
      });
      expect(task).toMatchObject({ status: "open", completedAt: null });
      expect(new Date(task.dueAt as Date).toISOString()).toBe(dueAt);

      const before = Date.now();
      const done = await api.crmUpdateActivity({
        body: { activityId: task.id, status: "completed" },
        headers,
      });
      expect(done.status).toBe("completed");
      const completedAt = new Date(done.completedAt as Date).getTime();
      expect(completedAt).toBeGreaterThanOrEqual(before - 1000);

      // Completing again is a no-op: the original completion time stays.
      const again = await api.crmUpdateActivity({
        body: { activityId: task.id, status: "completed", title: "Send proposal v2" },
        headers,
      });
      expect(new Date(again.completedAt as Date).getTime()).toBe(completedAt);

      const reopened = await api.crmUpdateActivity({
        body: { activityId: task.id, status: "open" },
        headers,
      });
      expect(reopened).toMatchObject({ status: "open", completedAt: null });

      const cancelled = await api.crmUpdateActivity({
        body: { activityId: task.id, status: "cancelled", dueAt: null },
        headers,
      });
      expect(cancelled).toMatchObject({ status: "cancelled", completedAt: null, dueAt: null });
      await expect(stored(task.id)).resolves.toMatchObject({
        status: "cancelled",
        completedAt: null,
      });
    });

    it("can log a task that is already completed", async () => {
      const { api, headers } = await setup();
      const task = await api.crmCreateActivity({
        body: { type: "task", title: "Done", status: "completed" },
        headers,
      });
      expect(task.status).toBe("completed");
      expect(task.completedAt).toBeTruthy();
      const cancelled = await api.crmCreateActivity({
        body: { type: "task", title: "Dropped", status: "cancelled" },
        headers,
      });
      expect(cancelled).toMatchObject({ status: "cancelled", completedAt: null });
    });

    it("rejects status and due date on other activity types", async () => {
      const { api, headers, stored } = await setup();
      await expect(
        rejection(
          api.crmCreateActivity({ body: { type: "call", title: "C", status: "open" }, headers }),
        ),
      ).resolves.toEqual(taskOnly);
      await expect(
        rejection(
          api.crmCreateActivity({
            body: { type: "meeting", title: "M", dueAt: "2026-12-01T09:00:00.000Z" },
            headers,
          }),
        ),
      ).resolves.toEqual(taskOnly);
      const call = await api.crmCreateActivity({ body: { type: "call", title: "C" }, headers });
      await expect(
        rejection(
          api.crmUpdateActivity({ body: { activityId: call.id, status: "completed" }, headers }),
        ),
      ).resolves.toEqual(taskOnly);
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: call.id, dueAt: "2026-12-01T09:00:00.000Z" },
            headers,
          }),
        ),
      ).resolves.toEqual(taskOnly);
      // Clearing a due date that cannot exist is harmless.
      await api.crmUpdateActivity({ body: { activityId: call.id, dueAt: null }, headers });
      await expect(stored(call.id)).resolves.toMatchObject({ status: null, completedAt: null });
    });
  });

  describe("validation", () => {
    it("rejects invalid types, statuses, fields and dates", async () => {
      const { api, headers } = await setup();
      const create = (body: Record<string, unknown>) =>
        rejection(
          api.crmCreateActivity({
            body: body as unknown as { type: "call"; title: string },
            headers,
          }),
        );
      const validation = { status: "BAD_REQUEST", code: "VALIDATION_ERROR" };
      for (const body of [
        { type: "lunch", title: "x" },
        { type: "note", title: "x" },
        { type: "CALL", title: "x" },
        { type: "task", title: "x", status: "done" },
        { type: "call", title: "" },
        { type: "call", title: "   " },
        { type: "call", title: "x".repeat(201) },
        { type: "call", title: "x", description: "x".repeat(10_001) },
        { type: "call", title: "x", occurredAt: "yesterday" },
        { type: "call", title: "x", occurredAt: 1_700_000_000_000 },
        { type: "call", title: "x", occurredAt: null },
        { type: "task", title: "x", dueAt: "2026-13-45T00:00:00Z" },
        { type: "call", title: "x", contactId: "" },
        { title: "x" },
      ]) {
        await expect(create(body), JSON.stringify(body).slice(0, 80)).resolves.toMatchObject({
          status: validation.status,
        });
      }
      const call = await api.crmCreateActivity({ body: { type: "call", title: "C" }, headers });
      for (const body of [
        { activityId: call.id, title: null },
        { activityId: call.id, occurredAt: null },
        { activityId: call.id, status: null },
        { activityId: call.id, status: "archived" },
      ]) {
        await expect(
          rejection(
            api.crmUpdateActivity({ body: body as unknown as { activityId: string }, headers }),
          ),
        ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      }
      await expect(
        rejection(api.crmListActivities({ query: { type: "lunch" as "call" }, headers })),
      ).resolves.toMatchObject({ status: "BAD_REQUEST" });
      await expect(
        rejection(api.crmListActivities({ query: { cursor: "not-a-cursor" }, headers })),
      ).resolves.toMatchObject({ code: CRM_ERROR_CODES.INVALID_CURSOR.code });
    });
  });

  describe("relationships", () => {
    it("rejects missing, other-scope and unreadable references with the same error", async () => {
      const { api, headers, admin, graph, member, db } = await setup();
      const other = await graph("Other tenant", admin.as("b"));
      const rep = await member("rep@example.com", { a: "rep" });
      const mine = await graph("Mine");
      for (const body of [
        { contactId: "missing" },
        { companyId: "missing" },
        { dealId: "missing" },
        { contactId: other.contact.id },
        { companyId: other.company.id },
        { dealId: other.deal.id },
      ]) {
        await expect(
          rejection(
            api.crmCreateActivity({ body: { type: "call", title: "x", ...body }, headers }),
          ),
          JSON.stringify(body),
        ).resolves.toEqual(invalidReference);
      }
      // A rep may link records they can read.
      await api.crmCreateActivity({
        body: { type: "call", title: "ok", contactId: mine.contact.id, dealId: mine.deal.id },
        headers: rep.as("a"),
      });
      await expect(
        db.count({ model: CRM_MODELS.activityRecord, where: [{ field: "scopeId", value: "a" }] }),
      ).resolves.toBe(1);
    });

    it("needs read access to each newly linked record", async () => {
      // Like a rep, but without deal:read.
      const { api, headers, graph, member } = await setup({
        wrap: (base) => (context) =>
          context.action === "deal:read" && context.session.user.email === "rep@example.com"
            ? false
            : base(context),
      });
      const rep = await member("rep@example.com", { a: "rep" });
      const { contact, deal } = await graph("Acme");
      await expect(
        rejection(
          api.crmCreateActivity({
            body: { type: "call", title: "x", dealId: deal.id },
            headers: rep.as("a"),
          }),
        ),
      ).resolves.toEqual(invalidReference);
      const own = await api.crmCreateActivity({
        body: { type: "call", title: "x", contactId: contact.id, ownerUserId: rep.id },
        headers,
      });
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: own.id, dealId: deal.id },
            headers: rep.as("a"),
          }),
        ),
      ).resolves.toEqual(invalidReference);
    });

    it("relinks and clears links on update; clearing needs only activity:update", async () => {
      const { api, headers, graph, stored, events } = await setup();
      const first = await graph("First");
      const second = await graph("Second");
      const activity = await api.crmCreateActivity({
        body: {
          type: "meeting",
          title: "QBR",
          contactId: first.contact.id,
          companyId: first.company.id,
          dealId: first.deal.id,
        },
        headers,
      });
      const moved = await api.crmUpdateActivity({
        body: { activityId: activity.id, contactId: second.contact.id, companyId: null },
        headers,
      });
      expect(moved).toMatchObject({
        contactId: second.contact.id,
        companyId: null,
        dealId: first.deal.id,
      });
      expect(events["activity.updated"]).toHaveBeenLastCalledWith({
        activity: moved,
        changes: ["contactId", "companyId"],
      });
      await expect(stored(activity.id)).resolves.toMatchObject({ companyId: null });
    });

    it("keeps activities when linked records are deleted, clearing only that link", async () => {
      const { api, headers, graph, stored } = await setup();
      const { contact, company, deal } = await graph("Acme");
      const linked = await api.crmCreateActivity({
        body: {
          type: "call",
          title: "All links",
          contactId: contact.id,
          companyId: company.id,
          dealId: deal.id,
        },
        headers,
      });
      const contactOnly = await api.crmCreateActivity({
        body: { type: "task", title: "Contact only", contactId: contact.id },
        headers,
      });

      await api.crmDeleteContact({ body: { contactId: contact.id }, headers });
      await expect(stored(linked.id)).resolves.toMatchObject({
        contactId: null,
        companyId: company.id,
        dealId: deal.id,
      });
      // Orphaned history stays readable and listable in its scope.
      await expect(
        api.crmGetActivity({ query: { activityId: contactOnly.id }, headers }),
      ).resolves.toMatchObject({
        title: "Contact only",
        status: "open",
        contactId: null,
        companyId: null,
        dealId: null,
      });

      await api.crmDeleteDeal({ body: { dealId: deal.id }, headers });
      await expect(stored(linked.id)).resolves.toMatchObject({
        companyId: company.id,
        dealId: null,
      });
      await api.crmDeleteCompany({ body: { companyId: company.id }, headers });
      await expect(stored(linked.id)).resolves.toMatchObject({
        title: "All links",
        contactId: null,
        companyId: null,
        dealId: null,
      });
      const page = await api.crmListActivities({ query: {}, headers });
      expect(page.items.map((a) => a.id).sort()).toEqual([linked.id, contactOnly.id].sort());
    });

    it("keeps activities when their owner's Better Auth user is deleted", async () => {
      const { api, headers, member, stored, deleteUser } = await setup();
      const rep = await member("rep@example.com", { a: "rep" });
      const activity = await api.crmCreateActivity({
        body: { type: "call", title: "Owned", ownerUserId: rep.id },
        headers,
      });
      await deleteUser(rep.id);
      await expect(stored(activity.id)).resolves.toMatchObject({
        title: "Owned",
        ownerUserId: null,
      });
    });
  });

  describe("authorization", () => {
    it("denies everything without a policy (default-deny)", async () => {
      const { api, headers, db } = await setup({ noPolicy: true });
      await expect(
        rejection(api.crmCreateActivity({ body: { type: "call", title: "x" }, headers })),
      ).resolves.toEqual(forbidden);
      await expect(rejection(api.crmListActivities({ query: {}, headers }))).resolves.toEqual(
        forbidden,
      );
      const row = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.activityRecord,
        data: { scopeId: "a", type: "call", title: "seeded", occurredAt: new Date() },
      });
      for (const call of [
        () => api.crmGetActivity({ query: { activityId: row.id }, headers }),
        () => api.crmUpdateActivity({ body: { activityId: row.id, title: "y" }, headers }),
        () => api.crmDeleteActivity({ body: { activityId: row.id }, headers }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(notFound);
      }
    });

    it("requires a session", async () => {
      const { api } = await setup();
      await expect(
        rejection(api.crmListActivities({ query: {}, headers: new Headers() })),
      ).resolves.toMatchObject({ status: "UNAUTHORIZED" });
    });

    it("lets viewers read and list but hides records they may not change", async () => {
      const { api, headers, member, stored } = await setup();
      const viewer = await member("viewer@example.com", { a: "viewer" });
      const activity = await api.crmCreateActivity({ body: { type: "call", title: "x" }, headers });
      const as = viewer.as("a");
      await expect(
        api.crmGetActivity({ query: { activityId: activity.id }, headers: as }),
      ).resolves.toMatchObject({ id: activity.id });
      await expect(api.crmListActivities({ query: {}, headers: as })).resolves.toMatchObject({
        items: [{ id: activity.id }],
      });
      await expect(
        rejection(api.crmCreateActivity({ body: { type: "call", title: "x" }, headers: as })),
      ).resolves.toEqual(forbidden);
      await expect(
        rejection(
          api.crmUpdateActivity({ body: { activityId: activity.id, title: "y" }, headers: as }),
        ),
      ).resolves.toEqual(notFound);
      await expect(
        rejection(api.crmDeleteActivity({ body: { activityId: activity.id }, headers: as })),
      ).resolves.toEqual(notFound);
      await expect(stored(activity.id)).resolves.toMatchObject({ title: "x" });
    });

    it("lets reps change only their own activities and never assign owners", async () => {
      const { api, headers, member, admin, stored } = await setup();
      const rep = await member("rep@example.com", { a: "rep" });
      const as = rep.as("a");
      await expect(
        rejection(
          api.crmCreateActivity({
            body: { type: "call", title: "x", ownerUserId: rep.id },
            headers: as,
          }),
        ),
      ).resolves.toEqual(forbidden);
      const unowned = await api.crmCreateActivity({
        body: { type: "call", title: "x" },
        headers: as,
      });
      expect(unowned.ownerUserId).toBeNull();
      const owned = await api.crmCreateActivity({
        body: { type: "task", title: "mine", ownerUserId: rep.id },
        headers,
      });
      const others = await api.crmCreateActivity({
        body: { type: "task", title: "admin's", ownerUserId: admin.id },
        headers,
      });
      await expect(
        api.crmUpdateActivity({ body: { activityId: owned.id, status: "completed" }, headers: as }),
      ).resolves.toMatchObject({ status: "completed" });
      await expect(
        rejection(
          api.crmUpdateActivity({ body: { activityId: others.id, title: "hijack" }, headers: as }),
        ),
      ).resolves.toEqual(notFound);
      // Reassigning (even away from themselves) needs activity:assign.
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: owned.id, ownerUserId: admin.id },
            headers: as,
          }),
        ),
      ).resolves.toEqual(forbidden);
      await expect(
        rejection(
          api.crmUpdateActivity({ body: { activityId: owned.id, ownerUserId: null }, headers: as }),
        ),
      ).resolves.toEqual(forbidden);
      await expect(stored(owned.id)).resolves.toMatchObject({ ownerUserId: rep.id });
      await api.crmDeleteActivity({ body: { activityId: owned.id }, headers: as });
      await expect(stored(owned.id)).resolves.toBeNull();
      await expect(
        rejection(api.crmDeleteActivity({ body: { activityId: others.id }, headers: as })),
      ).resolves.toEqual(notFound);
    });

    it("passes the activity and the assignee to the policy; validates assignees", async () => {
      const seen: Parameters<CrmAuthorize>[0][] = [];
      const { api, headers, member } = await setup({
        wrap: (base) => (context) => {
          seen.push(context);
          return base(context);
        },
      });
      const outsider = await member("outsider@example.com", { b: "rep" });
      const rep = await member("rep@example.com", { a: "rep" });
      const activity = await api.crmCreateActivity({
        body: { type: "call", title: "x", ownerUserId: rep.id },
        headers,
      });
      expect(seen.find((c) => c.action === "activity:assign")).toMatchObject({
        targetUserId: rep.id,
        scope: "a",
      });
      seen.length = 0;
      await api.crmUpdateActivity({
        body: { activityId: activity.id, ownerUserId: null },
        headers,
      });
      expect(seen.find((c) => c.action === "activity:assign")).toMatchObject({
        targetUserId: null,
        entity: { type: "activity", id: activity.id, scopeId: "a", ownerUserId: rep.id },
      });
      // Not a member of the tenant: the policy denies the assignment.
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: activity.id, ownerUserId: outsider.id },
            headers,
          }),
        ),
      ).resolves.toEqual(forbidden);
      // Unknown user: the policy is not the only guard.
      const allowAll = await setup({ wrap: () => () => true });
      await expect(
        rejection(
          allowAll.api.crmCreateActivity({
            body: { type: "call", title: "x", ownerUserId: "no-such-user" },
            headers: allowAll.headers,
          }),
        ),
      ).resolves.toEqual(invalidReference);
    });
  });

  describe("scope isolation", () => {
    it("hides other scopes' activities and never links across scopes", async () => {
      const { api, admin, member, graph, stored } = await setup();
      const a = admin.as("a");
      const b = admin.as("b");
      const ours = await graph("Ours", a);
      const theirs = await api.crmCreateActivity({
        body: { type: "call", title: "tenant b", contactId: (await graph("B", b)).contact.id },
        headers: b,
      });
      for (const call of [
        () => api.crmGetActivity({ query: { activityId: theirs.id }, headers: a }),
        () => api.crmUpdateActivity({ body: { activityId: theirs.id, title: "x" }, headers: a }),
        () => api.crmDeleteActivity({ body: { activityId: theirs.id }, headers: a }),
      ]) {
        await expect(rejection(call())).resolves.toEqual(notFound);
      }
      // Moving tenant b's activity onto tenant a's records is impossible from either side.
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: theirs.id, contactId: ours.contact.id },
            headers: b,
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(stored(theirs.id)).resolves.toMatchObject({ scopeId: "b", title: "tenant b" });

      // Listing with another scope's ids (IDOR probe) returns nothing.
      const probe = await api.crmListActivities({
        query: { contactId: (theirs.contactId as string) ?? "" },
        headers: a,
      });
      expect(probe.items).toEqual([]);
      expect((await api.crmListActivities({ query: {}, headers: a })).items).toEqual([]);

      // A member of tenant b only cannot use tenant a at all.
      const outsider = await member("outsider@example.com", { b: "admin" });
      await expect(
        rejection(api.crmListActivities({ query: {}, headers: outsider.as("a") })),
      ).resolves.toMatchObject({ code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code });
    });
  });

  describe("listing", () => {
    it("filters, sorts and paginates deterministically", async () => {
      const { api, headers, admin, member, graph } = await setup();
      const rep = await member("rep@example.com", { a: "rep" });
      const { contact, company, deal } = await graph("Acme");
      const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12)).toISOString();
      const create = (body: CreateActivityInput) => api.crmCreateActivity({ body, headers });
      await create({ type: "call", title: "c1", occurredAt: at(1), contactId: contact.id });
      await create({
        type: "meeting",
        title: "m2",
        occurredAt: at(2),
        companyId: company.id,
        ownerUserId: rep.id,
      });
      await create({ type: "email", title: "e3", occurredAt: at(3), dealId: deal.id });
      await create({
        type: "task",
        title: "t4",
        occurredAt: at(4),
        dueAt: at(20),
        ownerUserId: admin.id,
        dealId: deal.id,
      });
      const t5 = await create({ type: "task", title: "t5", occurredAt: at(5), dueAt: at(25) });
      await api.crmUpdateActivity({ body: { activityId: t5.id, status: "completed" }, headers });

      const ids = async (query: ListActivitiesInput) =>
        (await api.crmListActivities({ query, headers })).items.map((a) => a.title);
      expect(await ids({ type: "task", sortBy: "occurredAt", sortDirection: "asc" })).toEqual([
        "t4",
        "t5",
      ]);
      expect(await ids({ status: "completed" })).toEqual(["t5"]);
      expect(await ids({ status: "open" })).toEqual(["t4"]);
      expect(await ids({ ownerUserId: rep.id })).toEqual(["m2"]);
      expect(await ids({ contactId: contact.id })).toEqual(["c1"]);
      expect(await ids({ companyId: company.id })).toEqual(["m2"]);
      expect(await ids({ dealId: deal.id, sortBy: "occurredAt" })).toEqual(["t4", "e3"]);
      expect(
        await ids({ occurredAfter: at(2), occurredBefore: at(4), sortBy: "occurredAt" }),
      ).toEqual(["e3", "m2"]);
      expect(await ids({ dueAfter: at(21) })).toEqual(["t5"]);
      expect(await ids({ dueBefore: at(21) })).toEqual(["t4"]);
      expect(await ids({ type: "call", dealId: deal.id })).toEqual([]);
      expect(await ids({ sortBy: "occurredAt", sortDirection: "desc" })).toEqual([
        "t5",
        "t4",
        "e3",
        "m2",
        "c1",
      ]);

      // Pages of 2: every activity exactly once, in the requested order.
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.crmListActivities({
          query: {
            limit: "2",
            sortBy: "occurredAt",
            sortDirection: "asc",
            ...(cursor ? { cursor } : {}),
          },
          headers,
        });
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((a) => a.title));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(seen).toEqual(["c1", "m2", "e3", "t4", "t5"]);
    });
  });

  describe("concurrency", () => {
    it("rejects a link to a record deleted after the reference check", async () => {
      const { api, headers, graph, race, db } = await setup();
      const { contact, deal } = await graph("Doomed");
      race.on = "contact:read";
      race.during = () => api.crmDeleteContact({ body: { contactId: contact.id }, headers });
      await expect(
        rejection(
          api.crmCreateActivity({
            body: { type: "call", title: "raced", contactId: contact.id },
            headers,
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(
        db.count({ model: CRM_MODELS.activityRecord, where: [{ field: "title", value: "raced" }] }),
      ).resolves.toBe(0);

      const activity = await api.crmCreateActivity({ body: { type: "call", title: "a" }, headers });
      race.on = "deal:read";
      race.during = () => api.crmDeleteDeal({ body: { dealId: deal.id }, headers });
      await expect(
        rejection(
          api.crmUpdateActivity({ body: { activityId: activity.id, dealId: deal.id }, headers }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(
        api.crmGetActivity({ query: { activityId: activity.id }, headers }),
      ).resolves.toMatchObject({ dealId: null });
    });

    it("never restores a link that a concurrent delete cleared", async () => {
      const { api, headers, graph, race, stored } = await setup();
      const { contact } = await graph("Gone");
      const activity = await api.crmCreateActivity({
        body: { type: "call", title: "before", contactId: contact.id },
        headers,
      });
      // The update read `contactId` before the contact (and the link) went away.
      race.on = "activity:update";
      race.during = () => api.crmDeleteContact({ body: { contactId: contact.id }, headers });
      await api.crmUpdateActivity({ body: { activityId: activity.id, title: "after" }, headers });
      await expect(stored(activity.id)).resolves.toMatchObject({
        title: "after",
        contactId: null,
      });
    });

    it("rejects a status change that lost the race with 409 STATUS_CONFLICT", async () => {
      const { api, headers, race, stored, events } = await setup();
      const task = await api.crmCreateActivity({ body: { type: "task", title: "t" }, headers });
      // Both requests read "open"; "completed" commits first.
      race.on = "activity:update";
      race.during = () =>
        api.crmUpdateActivity({ body: { activityId: task.id, status: "completed" }, headers });
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: task.id, status: "cancelled", title: "lost" },
            headers,
          }),
        ),
      ).resolves.toEqual({ status: "CONFLICT", code: CRM_ERROR_CODES.STATUS_CONFLICT.code });
      const row = await stored(task.id);
      expect(row).toMatchObject({ status: "completed", title: "t" });
      expect(row?.completedAt).toBeTruthy();
      expect(events["activity.updated"]).toHaveBeenCalledTimes(1);

      // Retrying against the fresh state works.
      await expect(
        api.crmUpdateActivity({ body: { activityId: task.id, status: "cancelled" }, headers }),
      ).resolves.toMatchObject({ status: "cancelled", completedAt: null });
    });

    it("answers 404 when the activity was deleted before the write", async () => {
      const { api, headers, race } = await setup();
      const task = await api.crmCreateActivity({ body: { type: "task", title: "t" }, headers });
      race.on = "activity:update";
      race.during = () => api.crmDeleteActivity({ body: { activityId: task.id }, headers });
      await expect(
        rejection(
          api.crmUpdateActivity({ body: { activityId: task.id, status: "completed" }, headers }),
        ),
      ).resolves.toEqual(notFound);
    });

    it("rejects an owner deleted after the user check", async () => {
      const { api, headers, member, race, deleteUser, db } = await setup({
        wrap: () => () => true,
      });
      const rep = await member("rep@example.com", { a: "rep" });
      race.on = "activity:assign";
      race.during = () => deleteUser(rep.id);
      await expect(
        rejection(
          api.crmCreateActivity({
            body: { type: "call", title: "orphan", ownerUserId: rep.id },
            headers,
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(
        db.count({
          model: CRM_MODELS.activityRecord,
          where: [{ field: "title", value: "orphan" }],
        }),
      ).resolves.toBe(0);
    });

    it("rejects a new owner deleted after the user check on update", async () => {
      const { api, headers, member, graph, race, deleteUser, stored } = await setup({
        wrap: () => () => true,
      });
      const rep = await member("rep@example.com", { a: "rep" });
      const { contact } = await graph("Owner race");
      const activity = await api.crmCreateActivity({ body: { type: "call", title: "a" }, headers });
      // The owner check passed; the user goes away while the new link is checked.
      race.on = "contact:read";
      race.during = () => deleteUser(rep.id);
      await expect(
        rejection(
          api.crmUpdateActivity({
            body: { activityId: activity.id, ownerUserId: rep.id, contactId: contact.id },
            headers,
          }),
        ),
      ).resolves.toEqual(invalidReference);
      await expect(stored(activity.id)).resolves.toMatchObject({
        ownerUserId: null,
        contactId: null,
      });
    });
  });
});

describe("activities with only some subject modules", () => {
  it("rejects links and filters for disabled modules", async () => {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ activities: true, authorize: () => true })],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    for (const body of [{ companyId: "x" }, { dealId: "x" }]) {
      await expect(
        rejection(api.crmCreateActivity({ body: { type: "call", title: "x", ...body }, headers })),
      ).resolves.toEqual(invalidReference);
    }
    await api.crmCreateActivity({ body: { type: "call", title: "x" }, headers });
    const page = await api.crmListActivities({ query: { companyId: "x" }, headers });
    expect(page.items).toEqual([]);
    expect((await api.crmListActivities({ query: {}, headers })).items).toHaveLength(1);
  });

  it("clears activity owners on user deletion without contacts or companies (memory adapter)", async () => {
    const options = {
      contacts: false,
      deals: true,
      activities: true,
      lifecycle,
      authorize: (() => true) as CrmAuthorize,
    } as const;
    const plugin = crm(options);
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
    });
    const response = await auth.api.signUpEmail({
      body: { email: "ops@example.com", password: PASSWORD, name: "Ops" },
      asResponse: true,
    });
    const { user } = (await response.json()) as { user: { id: string } };
    const headers = new Headers({
      cookie: response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; "),
    });
    const deal = await auth.api.crmCreateDeal({
      body: { name: "D", ownerUserId: user.id },
      headers,
    });
    const activity = await auth.api.crmCreateActivity({
      body: { type: "call", title: "x", ownerUserId: user.id, dealId: deal.id },
      headers,
    });
    const ctx = await auth.$context;
    await ctx.internalAdapter.deleteUser(user.id);
    const stored = await ctx.adapter.findOne<{ ownerUserId: string | null; dealId: string }>({
      model: CRM_MODELS.activityRecord,
      where: [{ field: "id", value: activity.id }],
    });
    expect(stored).toMatchObject({ ownerUserId: null, dealId: deal.id });
    const storedDeal = await ctx.adapter.findOne<{ ownerUserId: string | null }>({
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: deal.id }],
    });
    expect(storedDeal?.ownerUserId ?? null).toBeNull();
  });
});
