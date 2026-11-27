import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { type CrmAccount, type CrmPage, crm } from "../../src";
import { crmClient } from "../../src/client";

const models = { account: { stages: ["prospect", "customer"] } } as const;
const auth = betterAuth({ plugins: [crm({ accounts: true, lifecycle: { models } })] });
const plain = betterAuth({ plugins: [crm({ accounts: true })] });
const headers = new Headers();

describe("account endpoint types", () => {
  it("exist only when accounts are enabled with a literal `true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateAccount" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmCreateAccount" extends keyof typeof plain.api ? true : false
    >().toEqualTypeOf<true>();
    const noContacts = betterAuth({ plugins: [crm({ contacts: false, accounts: true })] });
    expectTypeOf<
      "crmCreateContact" extends keyof typeof noContacts.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmListAccounts" extends keyof typeof noContacts.api ? true : false
    >().toEqualTypeOf<true>();
  });

  it("types inputs from the account lifecycle and protects server fields", () => {
    auth.api.crmCreateAccount({ body: { name: "Acme", lifecycleStage: "prospect" }, headers });
    // @ts-expect-error unknown stage
    auth.api.crmCreateAccount({ body: { name: "Acme", lifecycleStage: "vip" }, headers });
    // @ts-expect-error name is required
    auth.api.crmCreateAccount({ body: { domain: "acme.com" }, headers });
    // @ts-expect-error the scope is resolved server-side
    auth.api.crmCreateAccount({ body: { name: "Acme", scopeId: "s" }, headers });
    auth.api.crmUpdateAccount({
      body: { accountId: "a", phone: null, ownerUserId: null },
      headers,
    });
    // @ts-expect-error the name cannot be cleared
    auth.api.crmUpdateAccount({ body: { accountId: "a", name: null }, headers });
    auth.api.crmListAccounts({ query: { domain: "acme.com", limit: "10" }, headers });
    auth.api.crmGetAccount({ query: { accountId: "a" }, headers });
    auth.api.crmDeleteAccount({ body: { accountId: "a" }, headers });
  });

  it("returns accounts typed with the configured stages", async () => {
    const account = await auth.api.crmCreateAccount({ body: { name: "Acme" }, headers });
    expectTypeOf(account.lifecycleStage).toEqualTypeOf<"prospect" | "customer">();
    expectTypeOf(account.ownerUserId).toEqualTypeOf<string | null | undefined>();
    expectTypeOf(account).not.toHaveProperty("organizationId");
    const page = await auth.api.crmListAccounts({ query: {}, headers });
    expectTypeOf(page).toExtend<CrmPage<CrmAccount<"prospect" | "customer">>>();
    const bare = await plain.api.crmGetAccount({ query: { accountId: "a" }, headers });
    expectTypeOf(bare).not.toHaveProperty("lifecycleStage");
  });

  it("lets contacts reference an account", async () => {
    auth.api.crmCreateContact({ body: { firstName: "A", accountId: "acc" }, headers });
    auth.api.crmUpdateContact({ body: { contactId: "c", accountId: null }, headers });
    auth.api.crmListContacts({ query: { accountId: "acc" }, headers });
    const contact = await auth.api.crmGetContact({ query: { contactId: "c" }, headers });
    expectTypeOf(contact.accountId).toEqualTypeOf<string | null | undefined>();
  });

  it("exposes account endpoints on the client when the server enables them", () => {
    const client = createAuthClient({ plugins: [crmClient<typeof models, { accounts: true }>()] });
    expectTypeOf(client.crm.account.create).toBeFunction();
    expectTypeOf(client.crm.account.list).toBeFunction();
    client.crm.account.create({ name: "Acme", lifecycleStage: "customer" });
    // @ts-expect-error unknown stage
    client.crm.account.create({ name: "Acme", lifecycleStage: "vip" });
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<
      "account" extends keyof typeof defaults.crm ? true : false
    >().toEqualTypeOf<false>();
  });

  it("keeps the hand-written account type aligned with the schema", () => {
    type AccountFields = keyof ReturnType<
      typeof import("../../src/modules/accounts/schema").accountFields
    >;
    expectTypeOf<AccountFields>().toEqualTypeOf<Exclude<keyof CrmAccount<"x">, "id">>();
  });
});
