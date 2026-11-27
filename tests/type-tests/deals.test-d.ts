import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { type CrmDealContact, type CrmPage, crm } from "../../src";
import { crmClient } from "../../src/client";

const headers = new Headers();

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

  it("types read, list, update and contact-link endpoints", async () => {
    const deal = await multi.api.crmGetDeal({ query: { dealId: "d" }, headers });
    expectTypeOf(deal.companyId).toEqualTypeOf<string | null | undefined>();
    const page = await multi.api.crmListDeals({
      query: { pipeline: "renewals", stage: "renewed", status: "won" },
      headers,
    });
    expectTypeOf(page.items[0]?.status).toEqualTypeOf<"open" | "won" | "lost" | undefined>();
    // @ts-expect-error unknown status
    multi.api.crmListDeals({ query: { status: "closed" }, headers });
    // @ts-expect-error unknown stage
    multi.api.crmListDeals({ query: { stage: "archived" }, headers });

    multi.api.crmUpdateDeal({
      body: { dealId: "d", amount: null, ownerUserId: null, companyId: "c" },
      headers,
    });
    // @ts-expect-error stage changes only through crmMoveDealStage
    multi.api.crmUpdateDeal({ body: { dealId: "d", stage: "won" }, headers });

    const link = await multi.api.crmLinkDealContact({
      body: { dealId: "d", contactId: "c", role: "champion" },
      headers,
    });
    expectTypeOf(link).toEqualTypeOf<CrmDealContact>();
    const links = await multi.api.crmListDealContacts({ query: { dealId: "d" }, headers });
    expectTypeOf(links).toEqualTypeOf<CrmPage<CrmDealContact>>();
    await multi.api.crmUnlinkDealContact({ body: { dealId: "d", contactId: "c" }, headers });
    await multi.api.crmDeleteDeal({ body: { dealId: "d" }, headers });
  });

  it("exposes deal endpoints on the client when the server has pipelines", () => {
    const models = {
      deal: { stages: ["discovery", "won"] },
    } as const;
    const client = createAuthClient({ plugins: [crmClient<typeof models>()] });
    expectTypeOf(client.crm.deal.create).toBeFunction();
    expectTypeOf(client.crm.deal.list).toBeFunction();
    expectTypeOf(client.crm.deal.moveStage).toBeFunction();
    expectTypeOf(client.crm.deal.linkContact).toBeFunction();
    expectTypeOf(client.crm.deal.contacts).toBeFunction();
    client.crm.deal.create({ name: "A", stage: "won" });
    // @ts-expect-error unknown stage
    client.crm.deal.create({ name: "A", stage: "closed" });
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<"deal" extends keyof typeof defaults.crm ? true : false>().toEqualTypeOf<false>();
  });
});
