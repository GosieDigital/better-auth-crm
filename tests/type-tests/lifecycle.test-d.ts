import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import { type AllowedTransitionOf, crm, type LifecycleStageChangedEvent } from "../../src";

const models = {
  contact: { stages: ["lead", "qualified", "customer", "churned"] },
  deal: {
    stages: [
      "discovery",
      { id: "proposal", label: "Proposal sent" },
      { id: "won", outcome: "won", final: true },
      { id: "lost", outcome: "lost", final: true },
    ],
    transitions: { discovery: ["proposal", "lost"], proposal: ["won", "lost"] },
  },
} as const;
type Models = typeof models;

describe("lifecycle stage inference", () => {
  it("infers stage unions per model, including object stage definitions", () => {
    const plugin = crm({ deals: true, lifecycle: { models } });
    expectTypeOf(plugin.$Infer.CrmLifecycleStages).toEqualTypeOf<{
      readonly contact: "lead" | "qualified" | "customer" | "churned";
      readonly deal: "discovery" | "proposal" | "won" | "lost";
    }>();
    expectTypeOf(plugin.$Infer.CrmContact.lifecycleStage).toEqualTypeOf<
      "lead" | "qualified" | "customer" | "churned"
    >();
  });

  it("infers from inline configuration without `as const`", () => {
    const auth = betterAuth({
      plugins: [
        crm({ deals: true, lifecycle: { models: { deal: { stages: ["open", "closed"] } } } }),
      ],
    });
    expectTypeOf<(typeof auth.$Infer)["CrmLifecycleStages"]["deal"]>().toEqualTypeOf<
      "open" | "closed"
    >();
  });

  it("omits lifecycleStage from contacts without a contact model", () => {
    const plugin = crm();
    expectTypeOf(plugin.$Infer.CrmContact).not.toHaveProperty("lifecycleStage");
  });
});

describe("lifecycle configuration validation (compile time)", () => {
  it("rejects a defaultStage outside the model's stages", () => {
    crm({
      lifecycle: {
        // @ts-expect-error "vip" is not a contact stage
        models: { contact: { stages: ["lead", "customer"], defaultStage: "vip" } },
      },
    });
  });

  it("rejects transitions from or to unknown stages", () => {
    // Reported on the call ("No overload matches this call"), with the
    // offending property in each overload's explanation.
    // @ts-expect-error "closed" is not a stage
    crm({
      deals: true,
      lifecycle: { models: { deal: { stages: ["a", "b"], transitions: { a: ["closed"] } } } },
    });
    // @ts-expect-error "z" is not a stage
    crm({
      deals: true,
      lifecycle: { models: { deal: { stages: ["a", "b"], transitions: { z: ["a"] } } } },
    });
    // Valid allow-list compiles.
    crm({
      deals: true,
      lifecycle: { models: { deal: { stages: ["a", "b"], transitions: { a: ["b"] } } } },
    });
  });

  it("rejects `entity` on reserved keys", () => {
    crm({
      lifecycle: {
        // @ts-expect-error contact is bound to contacts
        models: { contact: { stages: ["a"], entity: "deal" } },
      },
    });
  });
});

describe("transition and event types", () => {
  it("computes allowed transitions from the allow-list", () => {
    expectTypeOf<AllowedTransitionOf<Models, "deal", "discovery">>().toEqualTypeOf<
      "proposal" | "lost"
    >();
    expectTypeOf<AllowedTransitionOf<Models, "deal", "won">>().toEqualTypeOf<never>();
  });

  it("treats lifecycles without an allow-list as unrestricted", () => {
    expectTypeOf<AllowedTransitionOf<Models, "contact", "lead">>().toEqualTypeOf<
      "qualified" | "customer" | "churned"
    >();
  });

  it("narrows stage-change events by model", () => {
    crm({
      deals: true,
      lifecycle: { models },
      events: {
        "lifecycle.stageChanged": (event) => {
          if (event.model === "deal") {
            expectTypeOf(event.to).toEqualTypeOf<"discovery" | "proposal" | "won" | "lost">();
          }
        },
        "deal.won": ({ deal }) => {
          expectTypeOf(deal.pipeline).toEqualTypeOf<"deal">();
        },
      },
    });
    expectTypeOf<LifecycleStageChangedEvent<Models>["model"]>().toEqualTypeOf<"contact" | "deal">();
  });
});
