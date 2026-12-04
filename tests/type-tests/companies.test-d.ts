import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { type CrmCompany, type CrmPage, crm } from "../../src";
import { crmClient } from "../../src/client";

const models = { company: { stages: ["prospect", "customer"] } } as const;
const auth = betterAuth({ plugins: [crm({ companies: true, lifecycle: { models } })] });
const plain = betterAuth({ plugins: [crm({ companies: true })] });
const headers = new Headers();

describe("company endpoint types", () => {
  it("exist only when companies are enabled with a literal `true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateCompany" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmCreateCompany" extends keyof typeof plain.api ? true : false
    >().toEqualTypeOf<true>();
    const noContacts = betterAuth({ plugins: [crm({ contacts: false, companies: true })] });
    expectTypeOf<
      "crmCreateContact" extends keyof typeof noContacts.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmListCompanies" extends keyof typeof noContacts.api ? true : false
    >().toEqualTypeOf<true>();
  });

  it("types inputs from the company lifecycle and protects server fields", () => {
    auth.api.crmCreateCompany({ body: { name: "Acme", lifecycleStage: "prospect" }, headers });
    // @ts-expect-error unknown stage
    auth.api.crmCreateCompany({ body: { name: "Acme", lifecycleStage: "vip" }, headers });
    // @ts-expect-error name is required
    auth.api.crmCreateCompany({ body: { domain: "acme.com" }, headers });
    // @ts-expect-error the scope is resolved server-side
    auth.api.crmCreateCompany({ body: { name: "Acme", scopeId: "s" }, headers });
    auth.api.crmUpdateCompany({
      body: { companyId: "a", phone: null, ownerUserId: null },
      headers,
    });
    // @ts-expect-error the name cannot be cleared
    auth.api.crmUpdateCompany({ body: { companyId: "a", name: null }, headers });
    auth.api.crmListCompanies({ query: { domain: "acme.com", limit: "10" }, headers });
    auth.api.crmGetCompany({ query: { companyId: "a" }, headers });
    auth.api.crmDeleteCompany({ body: { companyId: "a" }, headers });
  });

  it("returns companies typed with the configured stages", async () => {
    const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });
    expectTypeOf(company.lifecycleStage).toEqualTypeOf<"prospect" | "customer">();
    expectTypeOf(company.ownerUserId).toEqualTypeOf<string | null | undefined>();
    expectTypeOf(company).not.toHaveProperty("organizationId");
    const page = await auth.api.crmListCompanies({ query: {}, headers });
    expectTypeOf(page).toExtend<CrmPage<CrmCompany<"prospect" | "customer">>>();
    const bare = await plain.api.crmGetCompany({ query: { companyId: "a" }, headers });
    expectTypeOf(bare).not.toHaveProperty("lifecycleStage");
  });

  it("lets contacts reference a company", async () => {
    auth.api.crmCreateContact({ body: { firstName: "A", companyId: "acc" }, headers });
    auth.api.crmUpdateContact({ body: { contactId: "c", companyId: null }, headers });
    auth.api.crmListContacts({ query: { companyId: "acc" }, headers });
    const contact = await auth.api.crmGetContact({ query: { contactId: "c" }, headers });
    expectTypeOf(contact.companyId).toEqualTypeOf<string | null | undefined>();
  });

  it("exposes company endpoints on the client when the server enables them", () => {
    const client = createAuthClient({ plugins: [crmClient<typeof models, { companies: true }>()] });
    expectTypeOf(client.crm.company.create).toBeFunction();
    expectTypeOf(client.crm.company.list).toBeFunction();
    client.crm.company.create({ name: "Acme", lifecycleStage: "customer" });
    // @ts-expect-error unknown stage
    client.crm.company.create({ name: "Acme", lifecycleStage: "vip" });
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<
      "company" extends keyof typeof defaults.crm ? true : false
    >().toEqualTypeOf<false>();
  });

  it("keeps the hand-written company type aligned with the schema", () => {
    type CompanyFields = keyof ReturnType<
      typeof import("../../src/modules/companies/schema").companyFields
    >;
    // `attributes` is not a column (custom attribute values, ADR 0033).
    expectTypeOf<CompanyFields>().toEqualTypeOf<
      Exclude<keyof CrmCompany<"x">, "id" | "attributes">
    >();
  });
});
