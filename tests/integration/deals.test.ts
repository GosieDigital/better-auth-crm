import { describe, expect, it, vi } from "vitest";
import { CRM_ACTIVITY_TYPES, CRM_ERROR_CODES, CRM_MODELS, crm } from "../../src";
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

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

/**
 * End-to-end lifecycle behavior through real Better Auth endpoints
 * (`auth.api.*`), migrations and adapters.
 */
describe.each(getTestAdapters())("deals on %s", (adapter) => {
  async function setup() {
    const events = { "deal.won": vi.fn(), "lifecycle.stageChanged": vi.fn() };
    const instance = await createCrmTestInstance(adapter, {
      plugins: [crm({ deals: true, activities: true, lifecycle, events })],
    });
    return { ...instance, events };
  }

  it("creates deals in the default pipeline and stage", async () => {
    const { auth, db } = await setup();
    const deal = await auth.api.crmCreateDeal({
      body: { name: "ACME", amount: 120000, currency: "EUR", pipeline: "deal" },
    });
    expect(deal).toMatchObject({ pipeline: "deal", stage: "discovery", status: "open" });

    const activities = await db.findMany<{ type: string; dealId: string }>({
      model: CRM_MODELS.activity,
      where: [{ field: "dealId", value: deal.id }],
    });
    expect(activities.map((a) => a.type)).toEqual([CRM_ACTIVITY_TYPES.dealCreated]);
  });

  it("enforces transitions and records lifecycle activities", async () => {
    const { auth, db, events } = await setup();
    const deal = await auth.api.crmCreateDeal({ body: { name: "ACME", pipeline: "deal" } });

    await expect(
      auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "won" } }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code } });

    await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal" } });
    const won = await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "won" } });
    expect(won).toMatchObject({ stage: "won", status: "won" });
    expect(won.closedAt).toBeTruthy();

    await expect(
      auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "lost" } }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_TRANSITION.code } });

    const activities = await db.findMany<{ type: string; properties: unknown }>({
      model: CRM_MODELS.activity,
      where: [{ field: "dealId", value: deal.id }],
    });
    expect(activities.map((a) => a.type).sort()).toEqual(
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

  it("treats a move to the current stage as a no-op", async () => {
    const { auth } = await setup();
    const deal = await auth.api.crmCreateDeal({ body: { name: "A", pipeline: "deal" } });
    const same = await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "discovery" } });
    expect(same.updatedAt).toEqual(deal.updatedAt);
  });

  it("validates stage against the deal's own pipeline at runtime", async () => {
    const { auth } = await setup();
    const deal = await auth.api.crmCreateDeal({ body: { name: "A", pipeline: "renewals" } });
    await expect(
      auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal" } }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_STAGE.code } });
    await expect(
      auth.api.crmMoveDealStage({ body: { dealId: deal.id, pipeline: "deal", stage: "proposal" } }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.PIPELINE_MISMATCH.code } });
  });

  it("rejects invalid input through the endpoint schema", async () => {
    const { auth } = await setup();
    await expect(
      // @ts-expect-error runtime validation of an invalid stage
      auth.api.crmCreateDeal({ body: { name: "A", pipeline: "deal", stage: "closed" } }),
    ).rejects.toThrow();
  });

  it("is not reachable over HTTP (server-only)", async () => {
    const { auth } = await setup();
    expect(auth.api.crmCreateDeal.path).toBeUndefined();
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/crm/deal/create", { method: "POST" }),
    );
    expect(response.status).toBe(404);
  });

  it("stores deals in the default scope in single-scope mode", async () => {
    const { auth, db } = await setup();
    const deal = await auth.api.crmCreateDeal({ body: { name: "ACME", pipeline: "deal" } });
    expect(deal.scopeId).toBe("default");
    const activity = await db.findOne<{ scopeId: string }>({
      model: CRM_MODELS.activity,
      where: [{ field: "dealId", value: deal.id }],
    });
    expect(activity?.scopeId).toBe("default");
    await expect(
      auth.api.crmCreateDeal({ body: { name: "Elsewhere", pipeline: "deal", scopeId: "other" } }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_SCOPE.code } });
  });
});

describe("deals with a scope resolver", () => {
  it("require trusted callers to name the scope and stay inside it", async () => {
    const { auth } = await createCrmTestInstance("sqlite", {
      plugins: [crm({ deals: true, lifecycle, scope: { resolve: () => null } })],
    });
    await expect(
      auth.api.crmCreateDeal({ body: { name: "ACME", pipeline: "deal" } }),
    ).rejects.toMatchObject({
      body: { code: CRM_ERROR_CODES.INVALID_SCOPE.code },
    });
    const deal = await auth.api.crmCreateDeal({
      body: { name: "ACME", pipeline: "deal", scopeId: "ws-1" },
    });
    expect(deal.scopeId).toBe("ws-1");
    await expect(
      auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal", scopeId: "ws-2" } }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.DEAL_NOT_FOUND.code } });
    await expect(
      auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal", scopeId: "ws-1" } }),
    ).resolves.toMatchObject({ stage: "proposal", scopeId: "ws-1" });
  });
});
