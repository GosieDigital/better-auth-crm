import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import { crm } from "../../src";

const single = betterAuth({
  plugins: [
    crm({
      deals: true,
      lifecycle: {
        models: {
          deal: {
            stages: [
              "discovery",
              "proposal",
              { id: "won", outcome: "won" },
              { id: "lost", outcome: "lost" },
            ],
          },
        },
      },
    }),
  ],
});

const multi = betterAuth({
  plugins: [
    crm({
      deals: true,
      lifecycle: {
        models: {
          sales: { stages: ["qualified", "proposal", "won", "lost"] },
          renewals: { stages: ["upcoming", "negotiating", "renewed", "churned"] },
        },
      },
    }),
  ],
});

describe("deal endpoint types", () => {
  it("restricts stage moves to known stages and correlates an explicit pipeline", () => {
    multi.api.crmMoveDealStage({ body: { dealId: "d", stage: "renewed" } });
    multi.api.crmMoveDealStage({ body: { dealId: "d", pipeline: "sales", stage: "won" } });
    // @ts-expect-error stage of another pipeline
    multi.api.crmMoveDealStage({ body: { dealId: "d", pipeline: "sales", stage: "renewed" } });
    // @ts-expect-error unknown stage
    multi.api.crmMoveDealStage({ body: { dealId: "d", stage: "archived" } });
  });

  it("types the stage of a single pipeline and makes pipeline optional", () => {
    type Body = NonNullable<Parameters<typeof single.api.crmCreateDeal>[0]>["body"];
    expectTypeOf<Body["stage"]>().toEqualTypeOf<
      "discovery" | "proposal" | "won" | "lost" | undefined
    >();
    single.api.crmCreateDeal({ body: { name: "ACME", stage: "proposal" } });
    // @ts-expect-error unknown stage
    single.api.crmCreateDeal({ body: { name: "ACME", stage: "closed" } });
  });

  it("correlates pipeline and stage when several pipelines exist", () => {
    multi.api.crmCreateDeal({ body: { name: "A", pipeline: "renewals", stage: "negotiating" } });
    // @ts-expect-error stage belongs to another pipeline
    multi.api.crmCreateDeal({ body: { name: "A", pipeline: "renewals", stage: "proposal" } });
    // @ts-expect-error pipeline is required with several pipelines
    multi.api.crmCreateDeal({ body: { name: "A", stage: "proposal" } });
  });

  it("returns a deal whose stage narrows with its pipeline", async () => {
    const deal = await multi.api.crmCreateDeal({ body: { name: "A", pipeline: "sales" } });
    if (deal.pipeline === "renewals") {
      expectTypeOf(deal.stage).toEqualTypeOf<"upcoming" | "negotiating" | "renewed" | "churned">();
    }
  });

  it("does not expose deal endpoints without pipelines", () => {
    const contactOnly = betterAuth({
      plugins: [crm({ lifecycle: { models: { contact: { stages: ["lead", "customer"] } } } })],
    });
    expectTypeOf<
      "crmCreateDeal" extends keyof typeof contactOnly.api ? true : false
    >().toEqualTypeOf<false>();
    const plain = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateDeal" extends keyof typeof plain.api ? true : false
    >().toEqualTypeOf<false>();
  });
});
