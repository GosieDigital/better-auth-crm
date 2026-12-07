import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { type CrmPage, crm } from "../../src";
import { crmClient } from "../../src/client";
import type { CrmContactExportRecipient } from "../../src/modules/contacts/export";

const models = { contact: { stages: ["lead", "customer", "churned"] } } as const;
const auth = betterAuth({ plugins: [crm({ lifecycle: { models } })] });
const plain = betterAuth({ plugins: [crm()] });
const headers = new Headers();

type Stage = "lead" | "customer" | "churned";

describe("contact endpoint types", () => {
  it("types inputs from the contact lifecycle", () => {
    auth.api.crmCreateContact({ body: { firstName: "Ada", lifecycleStage: "lead" }, headers });
    // @ts-expect-error unknown stage
    auth.api.crmCreateContact({ body: { firstName: "Ada", lifecycleStage: "vip" }, headers });
    // A contact needs no Better Auth user; identity linking is optional.
    auth.api.crmCreateContact({ body: { email: "ada@example.com" }, headers });
    auth.api.crmCreateContact({
      body: { lastName: "L", linkedUserId: "u", ownerUserId: "o" },
      headers,
    });
    // @ts-expect-error contacts are not addressed by a Better Auth user id
    auth.api.crmCreateContact({ body: { userId: "u" }, headers });
    // @ts-expect-error the scope is resolved server-side, never taken from input
    auth.api.crmCreateContact({ body: { firstName: "A", scopeId: "s" }, headers });
    // @ts-expect-error the identity link is not part of update
    auth.api.crmUpdateContact({ body: { contactId: "c", linkedUserId: "u" }, headers });
    auth.api.crmLinkContactUser({ body: { contactId: "c", userId: "u" }, headers });
    auth.api.crmUnlinkContactUser({ body: { contactId: "c" }, headers });
    auth.api.crmGetContact({ query: { linkedUserId: "u" }, headers });
    auth.api.crmListContacts({ query: { linkedUserId: "u", email: "a@b.co" }, headers });
    auth.api.crmUpdateContact({
      body: { contactId: "c", lifecycleStage: "customer", phone: null },
      headers,
    });
    // @ts-expect-error the stage cannot be cleared
    auth.api.crmUpdateContact({ body: { contactId: "c", lifecycleStage: null }, headers });
    auth.api.crmListContacts({ query: { lifecycleStage: "churned", limit: "10" }, headers });
    // @ts-expect-error unknown stage filter
    auth.api.crmListContacts({ query: { lifecycleStage: "vip" }, headers });
    auth.api.crmGetContact({ query: { contactId: "c" }, headers });
    auth.api.crmDeleteContact({ body: { contactId: "c" }, headers });
  });

  it("returns contacts typed with the configured stages", async () => {
    const contact = await auth.api.crmCreateContact({ body: { firstName: "A" }, headers });
    expectTypeOf(contact.lifecycleStage).toEqualTypeOf<Stage>();
    expectTypeOf(contact.scopeId).toEqualTypeOf<string>();
    expectTypeOf(contact.ownerUserId).toEqualTypeOf<string | null | undefined>();
    expectTypeOf(contact.linkedUserId).toEqualTypeOf<string | null | undefined>();
    expectTypeOf(contact).not.toHaveProperty("userId");
    const linked = await auth.api.crmLinkContactUser({
      body: { contactId: "c", userId: "u" },
      headers,
    });
    expectTypeOf(linked.lifecycleStage).toEqualTypeOf<Stage>();

    const page = await auth.api.crmListContacts({ query: {}, headers });
    expectTypeOf(page).toExtend<CrmPage<{ lifecycleStage: Stage }>>();
    const deleted = await auth.api.crmDeleteContact({ body: { contactId: "c" }, headers });
    expectTypeOf(deleted).toEqualTypeOf<{ success: true }>();
  });

  it("has no lifecycle field without a contact lifecycle", async () => {
    const contact = await plain.api.crmGetContact({ query: { contactId: "c" }, headers });
    expectTypeOf(contact).not.toHaveProperty("lifecycleStage");
    // @ts-expect-error no contact lifecycle configured
    plain.api.crmCreateContact({ body: { firstName: "A", lifecycleStage: "lead" }, headers });
  });

  it("removes the endpoints when contacts are disabled", () => {
    const withoutContacts = betterAuth({
      plugins: [
        crm({ contacts: false, deals: true, lifecycle: { models: { deal: { stages: ["a"] } } } }),
      ],
    });
    expectTypeOf<
      "crmCreateContact" extends keyof typeof withoutContacts.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmLinkContactUser" extends keyof typeof withoutContacts.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmCreateDeal" extends keyof typeof withoutContacts.api ? true : false
    >().toEqualTypeOf<true>();
  });

  it("exposes the HTTP endpoints on the client, typed by the server plugin", () => {
    const client = createAuthClient({ plugins: [crmClient<typeof models>()] });
    expectTypeOf(client.crm.contact.create).toBeFunction();
    expectTypeOf(client.crm.contact.get).toBeFunction();
    expectTypeOf(client.crm.contact.list).toBeFunction();
    expectTypeOf(client.crm.contact.update).toBeFunction();
    expectTypeOf(client.crm.contact.delete).toBeFunction();
    expectTypeOf(client.crm.contact.linkUser).toBeFunction();
    expectTypeOf(client.crm.contact.unlinkUser).toBeFunction();
    client.crm.contact.create({ firstName: "Ada", lifecycleStage: "lead" });
    // @ts-expect-error unknown stage
    client.crm.contact.create({ firstName: "Ada", lifecycleStage: "vip" });
    client.crm.contact.linkUser({ contactId: "c", userId: "u" });
  });

  it("keeps the server-only erase and export calls off the client (RR-11)", () => {
    const client = createAuthClient({ plugins: [crmClient<typeof models>()] });
    expectTypeOf(client.crm.contact).not.toHaveProperty("export");
    expectTypeOf(client.crm.contact).not.toHaveProperty("exportData");
    expectTypeOf(client.crm.contact).not.toHaveProperty("erase");
    expectTypeOf(client.crm).not.toHaveProperty("exportContactData");
    // Present on the server API, with trusted input only.
    auth.api.crmExportContactData({ body: { contactId: "c", scopeId: "s", maxRecords: 5 } });
    // @ts-expect-error maxRecords is a number
    auth.api.crmExportContactData({ body: { contactId: "c", maxRecords: "5" } });
  });

  it("names a recipient by its origin, never a url (IMP-06-F1, AUD-015-A09)", () => {
    type Export = Awaited<ReturnType<typeof auth.api.crmExportContactData>>;
    type Recipient = Export["webhookEvents"][number]["recipients"][number];
    type ErasedRecipient = Export["erasedEvents"][number]["recipients"][number];
    expectTypeOf<Recipient>().toHaveProperty("origin").toEqualTypeOf<string | null>();
    expectTypeOf<Recipient>().not.toHaveProperty("url");
    expectTypeOf<ErasedRecipient>().toHaveProperty("origin");
    expectTypeOf<ErasedRecipient>().not.toHaveProperty("url");
    expectTypeOf<CrmContactExportRecipient>().not.toHaveProperty("url");
  });
});
