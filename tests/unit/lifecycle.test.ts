import { describe, expect, it } from "vitest";
import { CrmConfigurationError } from "../../src/core/errors";
import {
  checkTransition,
  compareStages,
  getAllowedTransitions,
  resolveLifecycle,
  resolveLifecycleModel,
} from "../../src/core/lifecycle";

const deal = resolveLifecycleModel("deal", {
  label: "Sales",
  stages: [
    "discovery",
    { id: "proposal", label: "Proposal sent", meta: { color: "blue" } },
    { id: "won", outcome: "won", final: true },
    { id: "lost", outcome: "lost", final: true },
  ],
  transitions: { discovery: ["proposal", "lost"], proposal: ["won", "lost"] },
});

const open = resolveLifecycleModel("contact", {
  stages: ["lead", "customer", { id: "deleted", final: true }],
  defaultStage: "customer",
});

describe("resolveLifecycleModel", () => {
  it("normalizes stages with order, labels, outcome and metadata", () => {
    expect(deal.entity).toBe("deal");
    expect(deal.label).toBe("Sales");
    expect(deal.stageIds).toEqual(["discovery", "proposal", "won", "lost"]);
    expect(deal.stages[1]).toMatchObject({ id: "proposal", label: "Proposal sent", order: 1 });
    expect(deal.stages[1]?.meta).toEqual({ color: "blue" });
    expect(deal.stages[0]?.label).toBe("discovery");
    expect(deal.stages[2]?.outcome).toBe("won");
    expect(deal.defaultStage).toBe("discovery");
  });

  it("binds reserved keys to their entity", () => {
    expect(open.entity).toBe("contact");
    expect(open.defaultStage).toBe("customer");
    expect(open.transitions).toBeNull();
  });

  it.each([
    ["empty stages", { stages: [] as unknown as ["x"] }, /at least one stage/],
    ["duplicate stage", { stages: ["a", "a"] as const }, /duplicate stage "a"/],
    ["invalid id", { stages: ["has space"] as const }, /invalid stage id/],
    ["unknown default", { stages: ["a"] as const, defaultStage: "b" }, /defaultStage "b"/],
    ["unknown from", { stages: ["a"] as const, transitions: { z: ["a"] } }, /unknown stage "z"/],
    ["unknown target", { stages: ["a"] as const, transitions: { a: ["z"] } }, /unknown stage/],
    [
      "self transition",
      { stages: ["a", "b"] as const, transitions: { a: ["a"] } },
      /self-transition/,
    ],
    [
      "final with transitions",
      { stages: [{ id: "a", final: true }, "b"] as const, transitions: { a: ["b"] } },
      /is final/,
    ],
  ])("rejects %s", (_name, input, message) => {
    expect(() => resolveLifecycleModel("deal", input)).toThrow(CrmConfigurationError);
    expect(() => resolveLifecycleModel("deal", input)).toThrow(message);
  });

  it("rejects `entity` on reserved keys", () => {
    expect(() => resolveLifecycleModel("contact", { stages: ["a"], entity: "deal" })).toThrow(
      /reserved/,
    );
  });

  it("lists deal pipelines in configuration order", () => {
    const lifecycle = resolveLifecycle({
      contact: { stages: ["a"] },
      sales: { stages: ["a"] },
      renewals: { stages: ["a"] },
    });
    expect(lifecycle.pipelines).toEqual(["sales", "renewals"]);
  });
});

describe("transitions", () => {
  it("allows only listed moves when an allow-list exists", () => {
    expect(checkTransition(deal, "discovery", "proposal")).toEqual({ allowed: true });
    expect(checkTransition(deal, "discovery", "won")).toEqual({
      allowed: false,
      reason: "not_allowed",
    });
  });

  it("blocks moves out of final stages", () => {
    expect(checkTransition(deal, "won", "lost")).toEqual({ allowed: false, reason: "final_stage" });
    expect(checkTransition(open, "deleted", "lead")).toEqual({
      allowed: false,
      reason: "final_stage",
    });
  });

  it("reports same-stage and unknown-stage moves", () => {
    expect(checkTransition(deal, "proposal", "proposal").allowed).toBe(false);
    expect(checkTransition(deal, "proposal", "archived")).toEqual({
      allowed: false,
      reason: "unknown_stage",
    });
  });

  it("is unrestricted without an allow-list (except final stages)", () => {
    expect(getAllowedTransitions(open, "lead")).toEqual(["customer", "deleted"]);
    expect(getAllowedTransitions(open, "customer")).toEqual(["lead", "deleted"]);
  });

  it("lists allowed targets in configured order", () => {
    expect(getAllowedTransitions(deal, "proposal")).toEqual(["won", "lost"]);
    expect(getAllowedTransitions(deal, "won")).toEqual([]);
  });

  it("compares stages by configured order", () => {
    expect(compareStages(deal, "discovery", "won")).toBeLessThan(0);
    expect(compareStages(deal, "lost", "proposal")).toBeGreaterThan(0);
  });
});
