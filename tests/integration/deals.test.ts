import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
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
  getTestKinds,
} from "../helpers/test-instance";

const TENANT_HEADER = "x-tenant-id";

const lifecycle = {
  models: {
    deal: {
      stages: [
        "discovery",
        "proposal",
        { id: "won", outcome: "won", final: true },
        { id: "lost", outcome: "lost", final: true },
      ],
      transitions: { discovery: ["proposal", "lost"], proposal: ["won", "lost"] },
    },
    renewals: { stages: ["due", { id: "renewed", outcome: "won" }] },
  },
} as const;

type Role = "admin" | "rep" | "viewer";

/**
 * Application-defined tenancy: a trusted membership table, the tenant chosen
 * with a header and verified by the resolver.
 *
 * - admin: everything in the tenant;
 * - rep: create deals, read/list everything, update the deals they own,
 *   read contacts and companies — no assignment, no deletion;
 * - viewer: read/list deals only (not contacts or companies).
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
    if (action === "deal:read" || action === "deal:list") return true;
    if (role !== "rep") return false;
    if (action === "deal:create" || action === "contact:read" || action === "company:read") {
      return true;
    }
    if (action === "deal:update") return entity?.ownerUserId === session.user.id;
    return false;
  };
  return { members, scope, authorize };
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

describe.each(getTestAdapters())("deals API on %s", (adapter) => {
  async function setup(authorizeOverride?: CrmAuthorize | null) {
    const tenancy = appTenancy();
    const authorize =
      authorizeOverride === null ? undefined : vi.fn(authorizeOverride ?? tenancy.authorize);
    const events = {
      "deal.created": vi.fn(),
      "deal.updated": vi.fn(),
      "deal.deleted": vi.fn(),
      "deal.won": vi.fn(),
      "deal.lost": vi.fn(),
      "deal.contactLinked": vi.fn(),
      "deal.contactUnlinked": vi.fn(),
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
    async function member(email: string, roles: Record<string, Role>) {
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
    const headers = admin.as("tenant-a");
    const activityTypes = async (dealId: string) =>
      (
        await instance.db.findMany<{ type: string }>({
          model: CRM_MODELS.activity,
          where: [{ field: "dealId", value: dealId }],
        })
      )
        .map((a) => a.type)
        .sort();
    return { ...instance, tenancy, authorize, events, member, admin, headers, activityTypes };
  }

  describe("CRUD", () => {
    it("creates, reads, lists, updates and deletes a deal over HTTP endpoints", async () => {
      const { auth, events, headers, admin, activityTypes } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: {
          pipeline: "deal",
          name: "ACME rollout",
          amount: 120_000,
          currency: "EUR",
          expectedCloseDate: "2027-03-31",
          description: "Pilot",
          ownerUserId: admin.id,
        },
        headers,
      });
      expect(deal).toMatchObject({
        name: "ACME rollout",
        scopeId: "tenant-a",
        pipeline: "deal",
        stage: "discovery",
        status: "open",
        amount: 120_000,
        currency: "EUR",
        ownerUserId: admin.id,
      });
      expect(new Date(deal.expectedCloseDate as Date).toISOString()).toBe(
        "2027-03-31T00:00:00.000Z",
      );
      expect(events["deal.created"]).toHaveBeenCalledWith({ deal });
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ recordId: deal.id, from: null, to: "discovery" }),
      );

      await expect(
        auth.api.crmGetDeal({ query: { dealId: deal.id }, headers }),
      ).resolves.toMatchObject({ id: deal.id, name: "ACME rollout" });
      const page = await auth.api.crmListDeals({ query: {}, headers });
      expect(page.items.map((d) => d.id)).toEqual([deal.id]);

      const updated = await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, name: "ACME expansion", amount: null, description: null },
        headers,
      });
      expect(updated).toMatchObject({ name: "ACME expansion", stage: "discovery" });
      expect(updated.amount ?? null).toBeNull();
      expect(updated.description ?? null).toBeNull();
      expect(events["deal.updated"]).toHaveBeenCalledWith({
        deal: updated,
        changes: ["name", "amount", "description"],
      });

      await expect(auth.api.crmDeleteDeal({ body: { dealId: deal.id }, headers })).resolves.toEqual(
        { success: true },
      );
      expect(events["deal.deleted"]).toHaveBeenCalledWith({ dealId: deal.id, scopeId: "tenant-a" });
      await expect(
        auth.api.crmGetDeal({ query: { dealId: deal.id }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code } });
      await expect(activityTypes(deal.id)).resolves.toEqual([]);
    });

    it("records ids and field names only on the timeline", async () => {
      const { auth, db, headers } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "Secret name" },
        headers,
      });
      await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, name: "Other secret", description: "Confidential" },
        headers,
      });
      const activities = await db.findMany<{ type: string; properties: unknown }>({
        model: CRM_MODELS.activity,
        where: [{ field: "dealId", value: deal.id }],
      });
      const updated = activities.find((a) => a.type === CRM_ACTIVITY_TYPES.dealUpdated);
      const props =
        typeof updated?.properties === "string"
          ? JSON.parse(updated.properties)
          : updated?.properties;
      expect(props).toEqual({ fields: ["name", "description"] });
      // Properties only: ids and timestamps are random.
      const serialized = JSON.stringify(activities.map((a) => a.properties));
      expect(serialized).not.toContain("secret");
      expect(serialized).not.toContain("Confidential");
    });

    it("treats an update without changes as a no-op", async () => {
      const { auth, events, headers, activityTypes } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A", amount: 10, expectedCloseDate: "2027-01-01" },
        headers,
      });
      const same = await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, name: "A", amount: 10, expectedCloseDate: "2027-01-01" },
        headers,
      });
      expect(same.updatedAt).toEqual(deal.updatedAt);
      expect(events["deal.updated"]).not.toHaveBeenCalled();
      await expect(activityTypes(deal.id)).resolves.toEqual([CRM_ACTIVITY_TYPES.dealCreated]);
    });

    it("never lets clients set the scope, status, stage or timestamps", async () => {
      const { auth, headers } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: {
          name: "A",
          pipeline: "deal",
          scopeId: "tenant-b",
          status: "won",
          closedAt: new Date(),
          id: "chosen",
        } as never,
        headers,
      });
      expect(deal).toMatchObject({ scopeId: "tenant-a", status: "open", stage: "discovery" });
      expect(deal.id).not.toBe("chosen");
      expect(deal.closedAt ?? null).toBeNull();

      const updated = await auth.api.crmUpdateDeal({
        body: {
          dealId: deal.id,
          name: "B",
          stage: "won",
          status: "won",
          pipeline: "renewals",
          scopeId: "tenant-b",
        } as never,
        headers,
      });
      expect(updated).toMatchObject({
        name: "B",
        scopeId: "tenant-a",
        pipeline: "deal",
        stage: "discovery",
        status: "open",
      });
    });

    it.each([
      ["empty name", { name: " " }],
      ["negative amount", { name: "A", amount: -1 }],
      ["fractional amount", { name: "A", amount: 1.5 }],
      ["lowercase currency", { name: "A", currency: "eur" }],
      ["invalid date", { name: "A", expectedCloseDate: "not a date" }],
      ["null date on create", { name: "A", expectedCloseDate: null }],
      ["numeric date", { name: "A", expectedCloseDate: 0 }],
      ["boolean date", { name: "A", expectedCloseDate: true }],
      ["unknown stage", { name: "A", pipeline: "deal", stage: "closed" }],
      ["stage of another pipeline", { name: "A", pipeline: "renewals", stage: "proposal" }],
      ["unknown pipeline", { name: "A", pipeline: "other" }],
    ])("rejects invalid create input: %s", async (_label, body) => {
      const { auth, headers } = await setup();
      await expect(
        auth.api.crmCreateDeal({ body: { pipeline: "deal", ...body } as never, headers }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("requires a pipeline when several are configured", async () => {
      const { auth, headers } = await setup();
      await expect(
        auth.api.crmCreateDeal({ body: { name: "A" } as never, headers }),
      ).rejects.toMatchObject({ statusCode: 400 });
      const renewal = await auth.api.crmCreateDeal({
        body: { name: "R", pipeline: "renewals" },
        headers,
      });
      expect(renewal).toMatchObject({ stage: "due", status: "open" });
    });

    it("is reachable over HTTP with a session and rejects anonymous requests", async () => {
      const { auth, headers } = await setup();
      const anonymous = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/deal/list"),
      );
      expect(anonymous.status).toBe(401);
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/deal/create", {
          method: "POST",
          headers: new Headers([...headers, ["content-type", "application/json"]]),
          body: JSON.stringify({
            name: "Over HTTP",
            pipeline: "deal",
            expectedCloseDate: "2027-01-01",
          }),
        }),
      );
      expect(response.status).toBe(200);
      const created = (await response.json()) as { id: string; scopeId: string };
      expect(created.scopeId).toBe("tenant-a");
      const list = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/deal/list?status=open&limit=5", {
          headers,
        }),
      );
      expect(((await list.json()) as { items: { id: string }[] }).items.map((d) => d.id)).toEqual([
        created.id,
      ]);
    });
  });

  describe("lifecycle", () => {
    it("enforces transitions, derives status and records lifecycle activities", async () => {
      const { auth, events, headers, activityTypes } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "ACME" },
        headers,
      });
      await expect(
        auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "won" }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code } });

      await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal" }, headers });
      const won = await auth.api.crmMoveDealStage({
        body: { dealId: deal.id, stage: "won" },
        headers,
      });
      expect(won).toMatchObject({ stage: "won", status: "won" });
      expect(won.closedAt).toBeTruthy();
      await expect(
        auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "lost" }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code } });

      await expect(activityTypes(deal.id)).resolves.toEqual(
        [
          CRM_ACTIVITY_TYPES.dealCreated,
          CRM_ACTIVITY_TYPES.lifecycleStageChanged,
          CRM_ACTIVITY_TYPES.lifecycleStageChanged,
          CRM_ACTIVITY_TYPES.dealWon,
        ].sort(),
      );
      expect(events["deal.won"]).toHaveBeenCalledTimes(1);
      expect(events["lifecycle.stageChanged"]).toHaveBeenCalledWith(
        expect.objectContaining({ model: "deal", from: "proposal", to: "won" }),
      );
    });

    it("creates a deal directly in an outcome stage as closed", async () => {
      const { auth, events, headers } = await setup();
      const lost = await auth.api.crmCreateDeal({
        body: { name: "L", pipeline: "deal", stage: "lost" },
        headers,
      });
      expect(lost).toMatchObject({ status: "lost" });
      expect(lost.closedAt).toBeTruthy();
      expect(events["deal.lost"]).toHaveBeenCalledWith({ deal: lost });
    });

    it("reopens a deal from a non-final outcome stage: status open, closedAt cleared", async () => {
      const { auth, headers } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: { name: "R", pipeline: "renewals" },
        headers,
      });
      const renewed = await auth.api.crmMoveDealStage({
        body: { dealId: deal.id, stage: "renewed" },
        headers,
      });
      expect(renewed).toMatchObject({ stage: "renewed", status: "won" });
      expect(renewed.closedAt).toBeTruthy();
      const reopened = await auth.api.crmMoveDealStage({
        body: { dealId: deal.id, stage: "due" },
        headers,
      });
      expect(reopened).toMatchObject({ stage: "due", status: "open", closedAt: null });
      await expect(
        auth.api.crmGetDeal({ query: { dealId: deal.id }, headers }),
      ).resolves.toMatchObject({ status: "open", closedAt: null });
    });

    it("treats a move to the current stage as a no-op", async () => {
      const { auth, headers } = await setup();
      const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers });
      const same = await auth.api.crmMoveDealStage({
        body: { dealId: deal.id, stage: "discovery" },
        headers,
      });
      expect(same.updatedAt).toEqual(deal.updatedAt);
    });

    it("validates the stage against the deal's own pipeline", async () => {
      const { auth, headers } = await setup();
      const deal = await auth.api.crmCreateDeal({
        body: { name: "A", pipeline: "renewals" },
        headers,
      });
      await expect(
        auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal" }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_STAGE.code } });
      await expect(
        auth.api.crmMoveDealStage({
          body: { dealId: deal.id, pipeline: "deal", stage: "proposal" },
          headers,
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.PIPELINE_MISMATCH.code } });
    });
  });

  describe("authorization", () => {
    it("denies everything without a policy", async () => {
      const { auth, headers } = await setup(null);
      await expect(
        auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers }),
      ).rejects.toMatchObject({
        status: "FORBIDDEN",
      });
      await expect(auth.api.crmListDeals({ query: {}, headers })).rejects.toMatchObject({
        status: "FORBIDDEN",
      });
    });

    it("conceals deals the policy denies exactly like missing ones", async () => {
      const { auth, member, headers } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const viewer = await member("viewer@a.example", { "tenant-a": "viewer" });
      const others = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "Admin's" },
        headers,
      });
      const own = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "Rep's", ownerUserId: rep.id },
        headers,
      });

      // A rep may update only the deals they own.
      await expect(
        auth.api.crmUpdateDeal({
          body: { dealId: own.id, name: "Mine" },
          headers: rep.as("tenant-a"),
        }),
      ).resolves.toMatchObject({ name: "Mine" });
      const denied = await rejection(
        auth.api.crmUpdateDeal({
          body: { dealId: others.id, name: "x" },
          headers: rep.as("tenant-a"),
        }),
      );
      const missing = await rejection(
        auth.api.crmUpdateDeal({
          body: { dealId: "missing", name: "x" },
          headers: rep.as("tenant-a"),
        }),
      );
      expect(denied).toEqual(missing);
      expect(denied).toMatchObject({
        status: "NOT_FOUND",
        code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code,
      });

      // Deletion and stage moves follow the same rules.
      for (const call of [
        () => auth.api.crmDeleteDeal({ body: { dealId: own.id }, headers: rep.as("tenant-a") }),
        () =>
          auth.api.crmMoveDealStage({
            body: { dealId: others.id, stage: "proposal" },
            headers: rep.as("tenant-a"),
          }),
        () =>
          auth.api.crmUpdateDeal({
            body: { dealId: own.id, name: "x" },
            headers: viewer.as("tenant-a"),
          }),
      ]) {
        await expect(call()).rejects.toMatchObject({ status: "NOT_FOUND" });
      }
      // Viewers read and list; they cannot create.
      await expect(
        auth.api.crmGetDeal({ query: { dealId: others.id }, headers: viewer.as("tenant-a") }),
      ).resolves.toMatchObject({ id: others.id });
      await expect(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x" },
          headers: viewer.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
    });

    it("guards owner assignment with deal:assign and validates the user", async () => {
      const { auth, authorize, member, admin, headers, db, activityTypes } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const outsider = await member("outsider@b.example", { "tenant-b": "admin" });

      // A rep can create but not assign (not even to themselves).
      await expect(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x", ownerUserId: rep.id },
          headers: rep.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      // The policy sees the assignment target.
      await expect(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x", ownerUserId: outsider.id },
          headers,
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({ action: "deal:assign", targetUserId: outsider.id }),
      );
      // The policy rejects unknown users first (they are not members).
      await expect(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x", ownerUserId: "no-such-user" },
          headers,
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(db.count({ model: CRM_MODELS.deal })).resolves.toBe(0);

      const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers });
      const assigned = await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, ownerUserId: rep.id },
        headers,
      });
      expect(assigned.ownerUserId).toBe(rep.id);
      // The rep now owns the deal and may update it, but not reassign or unassign it.
      for (const ownerUserId of [admin.id, null]) {
        await expect(
          auth.api.crmUpdateDeal({
            body: { dealId: deal.id, ownerUserId },
            headers: rep.as("tenant-a"),
          }),
        ).rejects.toMatchObject({ status: "FORBIDDEN" });
      }
      const unassigned = await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, ownerUserId: null },
        headers,
      });
      expect(unassigned.ownerUserId ?? null).toBeNull();
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({ action: "deal:assign", targetUserId: null }),
      );
      await expect(activityTypes(deal.id)).resolves.toEqual(
        [
          CRM_ACTIVITY_TYPES.dealCreated,
          CRM_ACTIVITY_TYPES.dealUpdated,
          CRM_ACTIVITY_TYPES.dealOwnerChanged,
          CRM_ACTIVITY_TYPES.dealUpdated,
          CRM_ACTIVITY_TYPES.dealOwnerChanged,
        ].sort(),
      );
    });
  });

  describe("scope isolation", () => {
    it("confines every operation to the resolved scope", async () => {
      const { auth, admin, member } = await setup();
      const a = admin.as("tenant-a");
      const b = admin.as("tenant-b");
      const aDeal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A" },
        headers: a,
      });
      const bDeal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "B" },
        headers: b,
      });
      expect([aDeal.scopeId, bDeal.scopeId]).toEqual(["tenant-a", "tenant-b"]);

      const list = await auth.api.crmListDeals({ query: {}, headers: a });
      expect(list.items.map((d) => d.id)).toEqual([aDeal.id]);
      const contactB = await auth.api.crmCreateContact({ body: { firstName: "B" }, headers: b });

      const calls = [
        () => auth.api.crmGetDeal({ query: { dealId: bDeal.id }, headers: a }),
        () => auth.api.crmUpdateDeal({ body: { dealId: bDeal.id, name: "x" }, headers: a }),
        () =>
          auth.api.crmMoveDealStage({ body: { dealId: bDeal.id, stage: "proposal" }, headers: a }),
        () => auth.api.crmDeleteDeal({ body: { dealId: bDeal.id }, headers: a }),
        () =>
          auth.api.crmLinkDealContact({
            body: { dealId: bDeal.id, contactId: contactB.id },
            headers: a,
          }),
        () =>
          auth.api.crmUnlinkDealContact({
            body: { dealId: bDeal.id, contactId: contactB.id },
            headers: a,
          }),
        () => auth.api.crmListDealContacts({ query: { dealId: bDeal.id }, headers: a }),
      ];
      const missing = await rejection(
        auth.api.crmGetDeal({ query: { dealId: "missing" }, headers: a }),
      );
      for (const call of calls) {
        await expect(rejection(call())).resolves.toEqual(missing);
      }
      await expect(
        auth.api.crmGetDeal({ query: { dealId: bDeal.id }, headers: b }),
      ).resolves.toMatchObject({ name: "B" });

      // A user without membership of the requested tenant has no scope.
      const stranger = await member("stranger@c.example", {});
      await expect(
        auth.api.crmListDeals({ query: {}, headers: stranger.as("tenant-a") }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code } });
    });
  });

  describe("company association", () => {
    it("sets, changes and clears the company within the scope", async () => {
      const { auth, admin, headers, activityTypes } = await setup();
      const acme = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const globex = await auth.api.crmCreateCompany({ body: { name: "Globex" }, headers });
      const foreign = await auth.api.crmCreateCompany({
        body: { name: "Foreign" },
        headers: admin.as("tenant-b"),
      });

      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A", companyId: acme.id },
        headers,
      });
      expect(deal.companyId).toBe(acme.id);
      for (const companyId of [foreign.id, "missing"]) {
        await expect(
          auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "x", companyId }, headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
        await expect(
          auth.api.crmUpdateDeal({ body: { dealId: deal.id, companyId }, headers }),
        ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
      }

      const moved = await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, companyId: globex.id },
        headers,
      });
      expect(moved.companyId).toBe(globex.id);
      const cleared = await auth.api.crmUpdateDeal({
        body: { dealId: deal.id, companyId: null },
        headers,
      });
      expect(cleared.companyId ?? null).toBeNull();
      const types = await activityTypes(deal.id);
      expect(types.filter((t) => t === CRM_ACTIVITY_TYPES.dealCompanyChanged)).toHaveLength(2);
    });

    it("requires company:read on the referenced company", async () => {
      const { auth, member, headers } = await setup();
      const viewerAsRep = await member("rep@a.example", { "tenant-a": "rep" });
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      // A rep may read companies: allowed.
      await expect(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x", companyId: company.id },
          headers: viewerAsRep.as("tenant-a"),
        }),
      ).resolves.toMatchObject({ companyId: company.id });
    });

    it("rejects an unreadable company like a missing one", async () => {
      const policy: CrmAuthorize = ({ action }) => action !== "company:read";
      const { auth, headers, db } = await setup(policy);
      const company = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.company,
        data: { scopeId: "tenant-a", name: "Hidden" },
      });
      const unreadable = await rejection(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x", companyId: company.id },
          headers,
        }),
      );
      const missing = await rejection(
        auth.api.crmCreateDeal({
          body: { pipeline: "deal", name: "x", companyId: "missing" },
          headers,
        }),
      );
      expect(unreadable).toEqual(missing);
    });

    it("keeps the deal when its company is deleted", async () => {
      const { auth, headers } = await setup();
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A", companyId: company.id },
        headers,
      });
      await auth.api.crmDeleteCompany({ body: { companyId: company.id }, headers });
      const kept = await auth.api.crmGetDeal({ query: { dealId: deal.id }, headers });
      expect(kept.companyId ?? null).toBeNull();
    });

    it("filters the list by company", async () => {
      const { auth, headers } = await setup();
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const at = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "At", companyId: company.id },
        headers,
      });
      await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "Other" }, headers });
      const page = await auth.api.crmListDeals({ query: { companyId: company.id }, headers });
      expect(page.items.map((d) => d.id)).toEqual([at.id]);
    });
  });

  describe("contact associations", () => {
    it("links, lists and unlinks contacts", async () => {
      const { auth, events, headers, activityTypes } = await setup();
      const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers });
      const ada = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const bob = await auth.api.crmCreateContact({ body: { firstName: "Bob" }, headers });

      const link = await auth.api.crmLinkDealContact({
        body: { dealId: deal.id, contactId: ada.id, role: "champion" },
        headers,
      });
      expect(link).toMatchObject({ dealId: deal.id, contactId: ada.id, role: "champion" });
      await auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: bob.id }, headers });
      expect(events["deal.contactLinked"]).toHaveBeenCalledWith({
        dealId: deal.id,
        contactId: ada.id,
      });

      const all = await auth.api.crmListDealContacts({ query: { dealId: deal.id }, headers });
      expect(all.items.map((l) => l.contactId).sort()).toEqual([ada.id, bob.id].sort());
      const first = await auth.api.crmListDealContacts({
        query: { dealId: deal.id, limit: 1 },
        headers,
      });
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).toBeTruthy();

      await expect(
        auth.api.crmUnlinkDealContact({ body: { dealId: deal.id, contactId: ada.id }, headers }),
      ).resolves.toEqual({ success: true });
      expect(events["deal.contactUnlinked"]).toHaveBeenCalledTimes(1);
      // Unlinking again is a no-op.
      await expect(
        auth.api.crmUnlinkDealContact({ body: { dealId: deal.id, contactId: ada.id }, headers }),
      ).resolves.toEqual({ success: true });
      expect(events["deal.contactUnlinked"]).toHaveBeenCalledTimes(1);
      const rest = await auth.api.crmListDealContacts({ query: { dealId: deal.id }, headers });
      expect(rest.items.map((l) => l.contactId)).toEqual([bob.id]);
      const types = await activityTypes(deal.id);
      expect(types.filter((t) => t === CRM_ACTIVITY_TYPES.dealContactLinked)).toHaveLength(2);
      expect(types.filter((t) => t === CRM_ACTIVITY_TYPES.dealContactUnlinked)).toHaveLength(1);
    });

    it("rejects duplicate links", async () => {
      const { auth, headers, db } = await setup();
      const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers });
      const ada = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      await auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: ada.id }, headers });
      await expect(
        auth.api.crmLinkDealContact({
          body: { dealId: deal.id, contactId: ada.id, role: "other" },
          headers,
        }),
      ).rejects.toMatchObject({
        status: "CONFLICT",
        body: { code: CRM_ERROR_CODES.DUPLICATE_RELATIONSHIP.code },
      });
      await expect(
        db.count({ model: CRM_MODELS.dealContact, where: [{ field: "dealId", value: deal.id }] }),
      ).resolves.toBe(1);
    });

    it("rejects contacts of another scope, missing or unreadable like each other", async () => {
      const { auth, admin, member, headers } = await setup();
      const viewer = await member("viewer@a.example", { "tenant-a": "viewer" });
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A", ownerUserId: rep.id },
        headers,
      });
      const foreign = await auth.api.crmCreateContact({
        body: { firstName: "F" },
        headers: admin.as("tenant-b"),
      });
      const local = await auth.api.crmCreateContact({ body: { firstName: "L" }, headers });

      const foreignError = await rejection(
        auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: foreign.id }, headers }),
      );
      const missingError = await rejection(
        auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: "missing" }, headers }),
      );
      expect(foreignError).toEqual(missingError);
      expect(foreignError).toMatchObject({ code: CRM_ERROR_CODES.INVALID_REFERENCE.code });

      // The rep owns the deal (deal:update) and may read contacts: allowed.
      await expect(
        auth.api.crmLinkDealContact({
          body: { dealId: deal.id, contactId: local.id },
          headers: rep.as("tenant-a"),
        }),
      ).resolves.toMatchObject({ contactId: local.id });
      // A viewer may read the deal but not update it: concealed as not found.
      await expect(
        auth.api.crmUnlinkDealContact({
          body: { dealId: deal.id, contactId: local.id },
          headers: viewer.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code } });
      // Listing a deal's contacts enumerates contacts (ADR 0025): it needs
      // contact:list, which the viewer (deals only) does not have.
      await expect(
        auth.api.crmListDealContacts({
          query: { dealId: deal.id },
          headers: viewer.as("tenant-a"),
        }),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
      await expect(
        auth.api.crmListDealContacts({ query: { dealId: deal.id }, headers }),
      ).resolves.toMatchObject({ items: [{ contactId: local.id }] });
    });

    it("requires contact:read on the linked contact", async () => {
      const policy: CrmAuthorize = ({ action }) => action !== "contact:read";
      const { auth, headers, db } = await setup(policy);
      const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers });
      const contact = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "tenant-a", firstName: "Hidden" },
      });
      await expect(
        auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    });

    it("removes the link, not the deal, when the contact is deleted", async () => {
      const { auth, headers } = await setup();
      const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "A" }, headers });
      const ada = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      await auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: ada.id }, headers });
      await auth.api.crmDeleteContact({ body: { contactId: ada.id }, headers });
      await expect(
        auth.api.crmListDealContacts({ query: { dealId: deal.id }, headers }),
      ).resolves.toMatchObject({ items: [] });
      await expect(
        auth.api.crmGetDeal({ query: { dealId: deal.id }, headers }),
      ).resolves.toMatchObject({ id: deal.id });
    });
  });

  describe("a contact's deals (crmListContactDeals)", () => {
    async function linked() {
      const ctx = await setup();
      const { auth, headers } = ctx;
      const ada = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const bob = await auth.api.crmCreateContact({ body: { firstName: "Bob" }, headers });
      const deals = [];
      for (const name of ["First", "Second", "Third"]) {
        const deal = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name }, headers });
        await auth.api.crmLinkDealContact({
          body: { dealId: deal.id, contactId: ada.id, role: `role-${name}` },
          headers,
        });
        deals.push(deal);
      }
      // Bob's link to the first deal must never appear in Ada's list.
      await auth.api.crmLinkDealContact({
        body: { dealId: deals[0]?.id ?? "", contactId: bob.id },
        headers,
      });
      return { ...ctx, ada, bob, deals };
    }
    const walkAll = async (
      list: (query: { limit: number; cursor?: string }) => Promise<{
        items: { dealId: string }[];
        nextCursor: string | null;
      }>,
      limit: number,
    ) => {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 20; guard++) {
        const page = await list({ limit, ...(cursor ? { cursor } : {}) });
        if (page.nextCursor !== null) expect(page.items).toHaveLength(limit);
        seen.push(...page.items.map((link) => link.dealId));
        if (page.nextCursor === null) return seen;
        cursor = page.nextCursor;
      }
      throw new Error("pagination did not terminate");
    };

    it("returns the contact's link rows (deal ids and roles), oldest first", async () => {
      const { auth, headers, ada, deals } = await linked();
      const page = await auth.api.crmListContactDeals({ query: { contactId: ada.id }, headers });
      expect(page.nextCursor).toBeNull();
      expect(page.items.map((link) => link.dealId).sort()).toEqual(
        deals.map((deal) => deal.id).sort(),
      );
      for (const link of page.items) {
        expect(link.contactId).toBe(ada.id);
        const deal = deals.find((d) => d.id === link.dealId);
        expect(link.role).toBe(`role-${deal?.name}`);
        expect(link.createdAt).toBeInstanceOf(Date);
      }
      const times = page.items.map((link) => link.createdAt.getTime());
      expect(times).toEqual([...times].sort((a, b) => a - b));
    });

    it("returns an empty page for a contact without deals", async () => {
      const { auth, headers } = await setup();
      const lonely = await auth.api.crmCreateContact({ body: { firstName: "L" }, headers });
      await expect(
        auth.api.crmListContactDeals({ query: { contactId: lonely.id }, headers }),
      ).resolves.toEqual({ items: [], nextCursor: null });
    });

    it("paginates with cursor continuation, each link exactly once", async () => {
      const { auth, headers, ada, deals } = await linked();
      for (const limit of [1, 2]) {
        const seen = await walkAll(
          (query) =>
            auth.api.crmListContactDeals({ query: { contactId: ada.id, ...query }, headers }),
          limit,
        );
        expect(seen.sort()).toEqual(deals.map((deal) => deal.id).sort());
      }
      await expect(
        auth.api.crmListContactDeals({ query: { contactId: ada.id, cursor: "bogus" }, headers }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_CURSOR.code } });
    });

    it("reflects unlinking and deal deletion: no orphaned links", async () => {
      const { auth, headers, ada, deals, db } = await linked();
      const [first, second, third] = deals;
      if (!first || !second || !third) throw new Error("seed");
      await auth.api.crmUnlinkDealContact({
        body: { dealId: first.id, contactId: ada.id },
        headers,
      });
      await auth.api.crmDeleteDeal({ body: { dealId: second.id }, headers });
      const page = await auth.api.crmListContactDeals({ query: { contactId: ada.id }, headers });
      expect(page.items.map((link) => link.dealId)).toEqual([third.id]);
      await expect(
        db.count({
          model: CRM_MODELS.dealContact,
          where: [{ field: "contactId", value: ada.id }],
        }),
      ).resolves.toBe(1);
    });

    it("conceals missing, other-scope and unreadable contacts as CONTACT_NOT_FOUND", async () => {
      const { auth, admin, member, headers, db } = await setup();
      const foreign = await auth.api.crmCreateContact({
        body: { firstName: "F" },
        headers: admin.as("tenant-b"),
      });
      const hidden = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "tenant-a", firstName: "Hidden" },
      });
      // The viewer may list deals but not read contacts.
      const viewer = await member("viewer@a.example", { "tenant-a": "viewer" });

      const missing = await rejection(
        auth.api.crmListContactDeals({ query: { contactId: "missing" }, headers }),
      );
      expect(missing).toMatchObject({
        status: "NOT_FOUND",
        code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code,
      });
      await expect(
        rejection(auth.api.crmListContactDeals({ query: { contactId: foreign.id }, headers })),
      ).resolves.toEqual(missing);
      await expect(
        rejection(
          auth.api.crmListContactDeals({
            query: { contactId: hidden.id },
            headers: viewer.as("tenant-a"),
          }),
        ),
      ).resolves.toEqual(missing);
    });

    it("needs deal:list before reading anything", async () => {
      const policy: CrmAuthorize = ({ action }) => action !== "deal:list";
      const { auth, headers } = await setup(policy);
      const ada = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      await expect(
        rejection(auth.api.crmListContactDeals({ query: { contactId: ada.id }, headers })),
      ).resolves.toMatchObject({ status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code });
      // Denied before the contact is read: a missing contact gets the same answer.
      await expect(
        rejection(auth.api.crmListContactDeals({ query: { contactId: "missing" }, headers })),
      ).resolves.toMatchObject({ status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code });
    });

    it("fails closed when a linked deal is not readable", async () => {
      const { auth, headers, ada, deals, authorize } = await linked();
      const denied = deals[1]?.id;
      authorize?.mockImplementation(({ action, entity }) =>
        action === "deal:read" ? entity?.id !== denied : true,
      );
      await expect(
        rejection(auth.api.crmListContactDeals({ query: { contactId: ada.id }, headers })),
      ).resolves.toMatchObject({ status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code });
    });

    it("never returns links to deals of another scope", async () => {
      const { auth, admin, headers, ada, deals, db } = await linked();
      const foreignDeal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "B" },
        headers: admin.as("tenant-b"),
      });
      // A corrupt cross-scope link written below the API (the link endpoints
      // reject it): it must not surface in tenant-a.
      await db.create({
        model: CRM_MODELS.dealContact,
        data: { dealId: foreignDeal.id, contactId: ada.id },
      });
      const page = await auth.api.crmListContactDeals({
        query: { contactId: ada.id, limit: 100 },
        headers,
      });
      expect(page.items.map((link) => link.dealId).sort()).toEqual(
        deals.map((deal) => deal.id).sort(),
      );
      // Tenant-b's view of the same contact id is concealed.
      await expect(
        auth.api.crmListContactDeals({
          query: { contactId: ada.id },
          headers: admin.as("tenant-b"),
        }),
      ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code } });
    });

    it("is reachable over HTTP at /crm/contact/deals and rejects anonymous requests", async () => {
      const { auth, headers, ada, deals } = await linked();
      const url = `http://localhost:3000/api/auth/crm/contact/deals?contactId=${ada.id}&limit=2`;
      const anonymous = await auth.handler(new Request(url));
      expect(anonymous.status).toBe(401);
      const response = await auth.handler(new Request(url, { headers }));
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        items: { dealId: string; contactId: string }[];
        nextCursor: string | null;
      };
      expect(body.items).toHaveLength(2);
      expect(body.nextCursor).toEqual(expect.any(String));
      const rest = await auth.handler(
        new Request(`${url}&cursor=${encodeURIComponent(body.nextCursor ?? "")}`, { headers }),
      );
      const restBody = (await rest.json()) as { items: { dealId: string }[] };
      expect([...body.items, ...restBody.items].map((link) => link.dealId).sort()).toEqual(
        deals.map((deal) => deal.id).sort(),
      );
      const missing = await auth.handler(
        new Request("http://localhost:3000/api/auth/crm/contact/deals?contactId=nope", {
          headers,
        }),
      );
      expect(missing.status).toBe(404);
      expect(((await missing.json()) as { code: string }).code).toBe(
        CRM_ERROR_CODES.CONTACT_NOT_FOUND.code,
      );
    });
  });

  describe("deletion integrity", () => {
    it("removes the deal's links, tags, activities and notes, and nothing else", async () => {
      const { auth, db, headers, admin } = await setup();
      const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
      const ada = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
      const tag = await db.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.tag,
        data: { scopeId: "tenant-a", name: "VIP", slug: "vip" },
      });
      const doomed = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "Doomed", companyId: company.id, ownerUserId: admin.id },
        headers,
      });
      const kept = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "Kept", companyId: company.id },
        headers,
      });
      for (const deal of [doomed, kept]) {
        await auth.api.crmLinkDealContact({
          body: { dealId: deal.id, contactId: ada.id },
          headers,
        });
        await db.create({ model: CRM_MODELS.dealTag, data: { dealId: deal.id, tagId: tag.id } });
        await db.create({
          model: CRM_MODELS.note,
          data: { scopeId: "tenant-a", dealId: deal.id, content: "note" },
        });
      }

      await auth.api.crmDeleteDeal({ body: { dealId: doomed.id }, headers });

      for (const model of [
        CRM_MODELS.dealContact,
        CRM_MODELS.dealTag,
        CRM_MODELS.activity,
        CRM_MODELS.note,
      ]) {
        await expect(
          db.count({ model, where: [{ field: "dealId", value: doomed.id }] }),
          model,
        ).resolves.toBe(0);
        await expect(
          db.count({ model, where: [{ field: "dealId", value: kept.id }] }),
          model,
        ).resolves.toBeGreaterThan(0);
      }
      for (const [model, id] of [
        [CRM_MODELS.deal, kept.id],
        [CRM_MODELS.company, company.id],
        [CRM_MODELS.contact, ada.id],
        [CRM_MODELS.tag, tag.id],
        ["user", admin.id],
      ] as const) {
        await expect(
          db.findOne({ model, where: [{ field: "id", value: id }] }),
          model,
        ).resolves.toBeTruthy();
      }
    });

    it("clears the owner when the owning user is deleted", async () => {
      const { auth, member, headers } = await setup();
      const rep = await member("rep@a.example", { "tenant-a": "rep" });
      const deal = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A", ownerUserId: rep.id },
        headers,
      });
      const ctx = await auth.$context;
      await ctx.internalAdapter.deleteUser(rep.id);
      const kept = await auth.api.crmGetDeal({ query: { dealId: deal.id }, headers });
      expect(kept.ownerUserId ?? null).toBeNull();
    });
  });

  describe("listing", () => {
    it("filters by pipeline, stage, status, owner and creation date, and paginates", async () => {
      const { auth, headers, admin } = await setup();
      const a = await auth.api.crmCreateDeal({
        body: { pipeline: "deal", name: "A", ownerUserId: admin.id },
        headers,
      });
      const b = await auth.api.crmCreateDeal({ body: { pipeline: "deal", name: "B" }, headers });
      const r = await auth.api.crmCreateDeal({
        body: { name: "R", pipeline: "renewals" },
        headers,
      });
      await auth.api.crmMoveDealStage({ body: { dealId: b.id, stage: "lost" }, headers });

      const ids = async (query: Record<string, unknown>) =>
        (await auth.api.crmListDeals({ query: query as never, headers })).items
          .map((d) => d.id)
          .sort();
      await expect(ids({ pipeline: "renewals" })).resolves.toEqual([r.id]);
      await expect(ids({ stage: "discovery" })).resolves.toEqual([a.id]);
      await expect(ids({ status: "lost" })).resolves.toEqual([b.id]);
      await expect(ids({ status: "open" })).resolves.toEqual([a.id, r.id].sort());
      await expect(ids({ ownerUserId: admin.id })).resolves.toEqual([a.id]);
      await expect(ids({ createdAfter: new Date(Date.now() + 60_000) })).resolves.toEqual([]);
      await expect(ids({ createdBefore: new Date(Date.now() + 60_000) })).resolves.toHaveLength(3);

      const first = await auth.api.crmListDeals({ query: { limit: 2 }, headers });
      expect(first.items).toHaveLength(2);
      expect(first.nextCursor).toBeTruthy();
      const second = await auth.api.crmListDeals({
        query: { limit: 2, cursor: first.nextCursor ?? undefined },
        headers,
      });
      expect(second.items).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
    });

    it("rejects invalid filters", async () => {
      const { auth, headers } = await setup();
      for (const query of [{ status: "closed" }, { stage: "unknown" }, { pipeline: "x" }]) {
        await expect(
          auth.api.crmListDeals({ query: query as never, headers }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });
  });
});

describe("deals in single-scope mode", () => {
  it("stores deals in the default scope and ignores a client-supplied scope", async () => {
    const { auth, db, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ deals: true, activities: true, lifecycle, authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    const deal = await auth.api.crmCreateDeal({
      body: { name: "ACME", pipeline: "deal", scopeId: "other" } as never,
      headers,
    });
    expect(deal.scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
    const activity = await db.findOne<{ scopeId: string }>({
      model: CRM_MODELS.activity,
      where: [{ field: "dealId", value: deal.id }],
    });
    expect(activity?.scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
  });

  it("rejects owners that are not Better Auth users, even when the policy allows them", async () => {
    const { auth, db, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ deals: true, lifecycle, authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    await expect(
      auth.api.crmCreateDeal({
        body: { name: "x", pipeline: "deal", ownerUserId: "no-such-user" },
        headers,
      }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    await expect(db.count({ model: CRM_MODELS.deal })).resolves.toBe(0);
    const deal = await auth.api.crmCreateDeal({ body: { name: "A", pipeline: "deal" }, headers });
    await expect(
      auth.api.crmUpdateDeal({ body: { dealId: deal.id, ownerUserId: "no-such-user" }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
  });
});

describe("deals without the contacts and companies modules", () => {
  it("rejects contact links and company references as invalid", async () => {
    const { auth, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ contacts: false, deals: true, lifecycle, authorize: () => true })],
    });
    const { headers } = await signInWithTestUser();
    const deal = await auth.api.crmCreateDeal({ body: { name: "A", pipeline: "deal" }, headers });
    await expect(
      auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: "c" }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    await expect(
      auth.api.crmCreateDeal({ body: { name: "B", pipeline: "deal", companyId: "x" }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    await expect(auth.api.crmListDeals({ query: { companyId: "x" }, headers })).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    await expect(
      auth.api.crmListDealContacts({ query: { dealId: deal.id }, headers }),
    ).resolves.toEqual({ items: [], nextCursor: null });
    // A contact's deals need the contacts module: no endpoint, no route.
    expect("crmListContactDeals" in auth.api).toBe(false);
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/deals?contactId=c", { headers }),
    );
    expect(response.status).toBe(404);
  });
});

describe("deal relationship writes under concurrent deletion", () => {
  /**
   * The referenced record disappears right after the (authorized) reference
   * check and before the write: the in-transaction re-check must reject it.
   */
  async function racing(kind: "company" | "contact") {
    const race: { db?: DBAdapter; victim?: string } = {};
    const authorize: CrmAuthorize = async ({ action, entity }) => {
      if (action === `${kind}:read` && entity && entity.id === race.victim && race.db) {
        await race.db.delete({
          model: kind === "company" ? CRM_MODELS.company : CRM_MODELS.contact,
          where: [{ field: "id", value: entity.id }],
        });
      }
      return true;
    };
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ companies: true, deals: true, lifecycle, authorize })],
    });
    race.db = instance.db as unknown as DBAdapter;
    const { headers } = await instance.signInWithTestUser();
    return { ...instance, headers, race };
  }

  it("rejects a company deleted after the reference check", async () => {
    const { auth, db, headers, race } = await racing("company");
    const doomed = await auth.api.crmCreateCompany({ body: { name: "Doomed" }, headers });
    race.victim = doomed.id;
    await expect(
      auth.api.crmCreateDeal({
        body: { name: "Raced", pipeline: "deal", companyId: doomed.id },
        headers,
      }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    await expect(db.count({ model: CRM_MODELS.deal })).resolves.toBe(0);

    const deal = await auth.api.crmCreateDeal({ body: { name: "A", pipeline: "deal" }, headers });
    const second = await auth.api.crmCreateCompany({ body: { name: "Doomed 2" }, headers });
    race.victim = second.id;
    await expect(
      auth.api.crmUpdateDeal({ body: { dealId: deal.id, companyId: second.id }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    const stored = await auth.api.crmGetDeal({ query: { dealId: deal.id }, headers });
    expect(stored.companyId ?? null).toBeNull();
  });

  it("rejects a contact deleted after the reference check", async () => {
    const { auth, db, headers, race } = await racing("contact");
    const deal = await auth.api.crmCreateDeal({ body: { name: "A", pipeline: "deal" }, headers });
    const doomed = await auth.api.crmCreateContact({ body: { firstName: "Doomed" }, headers });
    race.victim = doomed.id;
    await expect(
      auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: doomed.id }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    await expect(db.count({ model: CRM_MODELS.dealContact })).resolves.toBe(0);
  });

  // Regression: only the contact was re-checked, so a deal deleted after it
  // was loaded got an orphaned link and timeline entry where foreign keys are
  // not enforced (MySQL, memory) and a raw database error (500) elsewhere.
  it("rejects a link to a deal deleted after it was loaded, writing nothing", async () => {
    const race: { db?: DBAdapter; victim?: string } = {};
    const authorize: CrmAuthorize = async ({ action }) => {
      if (action === "contact:read" && race.victim && race.db) {
        const victim = race.victim;
        race.victim = undefined;
        await race.db.delete({ model: CRM_MODELS.deal, where: [{ field: "id", value: victim }] });
      }
      return true;
    };
    const { auth, db, signInWithTestUser } = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ deals: true, activities: true, lifecycle, authorize })],
    });
    race.db = db as unknown as DBAdapter;
    const { headers } = await signInWithTestUser();
    const deal = await auth.api.crmCreateDeal({
      body: { name: "Doomed", pipeline: "deal" },
      headers,
    });
    const contact = await auth.api.crmCreateContact({ body: { firstName: "C" }, headers });
    race.victim = deal.id;
    await expect(
      auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code } });
    await expect(db.count({ model: CRM_MODELS.dealContact })).resolves.toBe(0);
    await expect(
      db.count({
        model: CRM_MODELS.activity,
        where: [{ field: "type", value: CRM_ACTIVITY_TYPES.dealContactLinked }],
      }),
    ).resolves.toBe(0);
  });
});

describe.each(getTestKinds())("concurrent deal stage moves on %s", (kind) => {
  /**
   * Deterministic interleaving: the policy runs after a move has loaded the
   * deal and before it writes, so `race.during` executes a competing write
   * exactly in that window — the stale-read situation of two concurrent
   * requests. Neither SQLite (in-process, serialized) nor the memory adapter
   * runs requests truly in parallel; this exercises the conditional update
   * itself, not database-level isolation.
   */
  async function racing() {
    const race: { during?: (() => Promise<unknown>) | undefined; verdict?: boolean } = {};
    const authorize: CrmAuthorize = async ({ action }) => {
      if (action === "deal:update" && race.during) {
        const during = race.during;
        race.during = undefined; // the competing request is authorized normally
        await during();
      }
      return race.verdict ?? true;
    };
    const events = {
      "deal.won": vi.fn(),
      "deal.lost": vi.fn(),
      "lifecycle.stageChanged": vi.fn(),
    };
    const config = { deals: true, activities: true, lifecycle, authorize, events } as const;

    type Call = (input: unknown) => Promise<unknown>;
    let auth: { api: { crmCreateDeal: Call; crmMoveDealStage: Call; crmDeleteDeal: Call } };
    let db: DBAdapter;
    let headers: Headers;
    if (kind !== "memory") {
      const instance = await createCrmTestInstance(kind, { plugins: [crm(config)] });
      auth = instance.auth as unknown as typeof auth;
      db = instance.db as unknown as DBAdapter;
      headers = (await instance.signInWithTestUser()).headers;
    } else {
      const tables: Record<string, unknown[]> = {
        user: [],
        session: [],
        account: [],
        verification: [],
      };
      for (const table of Object.keys(crm(config).schema)) tables[table] = [];
      const memory = betterAuth({
        database: memoryAdapter(tables),
        emailAndPassword: { enabled: true },
        plugins: [crm(config)],
      });
      const response = await memory.api.signUpEmail({
        body: { email: "ops@example.com", password: "password1234", name: "Ops" },
        asResponse: true,
      });
      headers = new Headers({
        cookie: response.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; "),
      });
      auth = memory as unknown as typeof auth;
      db = (await memory.$context).adapter as unknown as DBAdapter;
    }

    type Deal = { id: string; stage: string; status: string; closedAt?: Date | null };
    const api = {
      create: (body: Record<string, unknown>) =>
        auth.api.crmCreateDeal({ body, headers }) as Promise<Deal>,
      move: (dealId: string, stage: string) =>
        auth.api.crmMoveDealStage({ body: { dealId, stage }, headers }) as Promise<Deal>,
      remove: (dealId: string) => auth.api.crmDeleteDeal({ body: { dealId }, headers }),
    };
    const stored = (dealId: string) =>
      db.findOne<Deal>({ model: CRM_MODELS.deal, where: [{ field: "id", value: dealId }] });
    const activityTypes = async (dealId: string) =>
      (
        await db.findMany<{ type: string }>({
          model: CRM_MODELS.activity,
          where: [{ field: "dealId", value: dealId }],
        })
      )
        .map((a) => a.type)
        .sort();
    return { race, events, api, stored, activityTypes };
  }

  it("rejects the losing move with 409 STAGE_CONFLICT; a final stage cannot be left", async () => {
    const { race, events, api, stored, activityTypes } = await racing();
    const deal = await api.create({ name: "Raced", pipeline: "deal" });
    await api.move(deal.id, "proposal");
    events["lifecycle.stageChanged"].mockClear();

    // Both requests validated proposal → won / proposal → lost; "won" commits first.
    race.during = () => api.move(deal.id, "won");
    await expect(rejection(api.move(deal.id, "lost"))).resolves.toEqual({
      status: "CONFLICT",
      code: CRM_ERROR_CODES.STAGE_CONFLICT.code,
      message: CRM_ERROR_CODES.STAGE_CONFLICT.message,
    });

    const row = await stored(deal.id);
    expect(row).toMatchObject({ stage: "won", status: "won" });
    expect(row?.closedAt).toBeTruthy();
    expect(events["deal.won"]).toHaveBeenCalledTimes(1);
    expect(events["deal.lost"]).not.toHaveBeenCalled();
    expect(events["lifecycle.stageChanged"]).toHaveBeenCalledTimes(1);
    await expect(activityTypes(deal.id)).resolves.toEqual(
      [
        CRM_ACTIVITY_TYPES.dealCreated,
        CRM_ACTIVITY_TYPES.lifecycleStageChanged,
        CRM_ACTIVITY_TYPES.lifecycleStageChanged,
        CRM_ACTIVITY_TYPES.dealWon,
      ].sort(),
    );

    // Retrying against the fresh state applies the normal rules: won is final.
    await expect(rejection(api.move(deal.id, "lost"))).resolves.toMatchObject({
      code: CRM_ERROR_CODES.INVALID_TRANSITION.code,
    });
  });

  it("does not overwrite a stage that changed, even when the move would be valid from it", async () => {
    const { race, api, stored } = await racing();
    const deal = await api.create({ name: "Raced", pipeline: "deal" });
    // discovery → lost is allowed, and so is proposal → lost; the move was
    // still decided on a stale stage, so it must not apply.
    race.during = () => api.move(deal.id, "proposal");
    await expect(rejection(api.move(deal.id, "lost"))).resolves.toMatchObject({
      status: "CONFLICT",
      code: CRM_ERROR_CODES.STAGE_CONFLICT.code,
    });
    await expect(stored(deal.id)).resolves.toMatchObject({ stage: "proposal", status: "open" });
  });

  it("answers 404 DEAL_NOT_FOUND when the deal was deleted before the write", async () => {
    const { race, events, api, stored } = await racing();
    const deal = await api.create({ name: "Raced", pipeline: "deal" });
    race.during = () => api.remove(deal.id);
    await expect(rejection(api.move(deal.id, "proposal"))).resolves.toMatchObject({
      status: "NOT_FOUND",
      code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code,
    });
    await expect(stored(deal.id)).resolves.toBeNull();
    expect(events["lifecycle.stageChanged"]).toHaveBeenCalledTimes(1); // creation only
  });

  it("checks authorization before the conflict: a denied caller only ever sees 404", async () => {
    const { race, api, stored } = await racing();
    const deal = await api.create({ name: "Raced", pipeline: "deal" });
    race.during = async () => {
      await api.move(deal.id, "proposal");
      race.verdict = false; // the racing caller is not allowed deal:update
    };
    await expect(rejection(api.move(deal.id, "lost"))).resolves.toMatchObject({
      status: "NOT_FOUND",
      code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code,
    });
    await expect(stored(deal.id)).resolves.toMatchObject({ stage: "proposal" });
  });
});
