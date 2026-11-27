import { describe, expect, it } from "vitest";
import { crmContactDisplayName, resolveLifecycleModel } from "../../src";
import { crmContactDisplayName as clientDisplayName } from "../../src/client";
import {
  createContactInputSchema,
  getContactInputSchema,
  linkContactUserInputSchema,
  listContactsInputSchema,
  unlinkContactUserInputSchema,
  updateContactInputSchema,
} from "../../src/modules/contacts/validation";

const lifecycle = resolveLifecycleModel("contact", { stages: ["lead", "customer"] });

describe("createContactInputSchema", () => {
  it("creates a standalone contact from CRM fields alone (no user id)", () => {
    const parsed = createContactInputSchema(undefined).parse({
      firstName: " Ada ",
      lastName: "Lovelace",
      email: " Ada@Example.COM ",
    });
    expect(parsed).toEqual({ firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" });
  });

  it("requires a first name, last name or email", () => {
    const schema = createContactInputSchema(undefined);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ jobTitle: "CTO", phone: "+1 555 0100" }).success).toBe(false);
    for (const body of [{ firstName: "Ada" }, { lastName: "Lovelace" }, { email: "a@b.co" }]) {
      expect(schema.safeParse(body).success).toBe(true);
    }
  });

  it("accepts configured stages only", () => {
    const schema = createContactInputSchema(lifecycle);
    expect(schema.parse({ firstName: "A", lifecycleStage: "customer" })).toMatchObject({
      lifecycleStage: "customer",
    });
    expect(schema.safeParse({ firstName: "A", lifecycleStage: "vip" }).success).toBe(false);
  });

  it("strips fields that are not part of the input contract", () => {
    const parsed = createContactInputSchema(lifecycle).parse({
      firstName: "A",
      id: "x",
      scopeId: "other-scope",
      userId: "u",
      createdAt: new Date(),
    });
    expect(parsed).toEqual({ firstName: "A" });
  });

  it("keeps owner and linked user as distinct optional references", () => {
    expect(
      createContactInputSchema(undefined).parse({
        firstName: "A",
        ownerUserId: "op",
        linkedUserId: "u",
      }),
    ).toEqual({ firstName: "A", ownerUserId: "op", linkedUserId: "u" });
  });

  it("has no stage field without a contact lifecycle", () => {
    expect(
      createContactInputSchema(undefined).parse({ firstName: "A", lifecycleStage: "x" }),
    ).toEqual({ firstName: "A" });
  });

  it.each(["not-an-email", "a@", `${"a".repeat(320)}@example.com`])("rejects email %j", (email) => {
    expect(createContactInputSchema(undefined).safeParse({ email }).success).toBe(false);
  });

  it.each(["+49 30 1234567", "(555) 010-0100", "5550100"])("accepts phone %j", (phone) => {
    expect(createContactInputSchema(undefined).safeParse({ firstName: "A", phone }).success).toBe(
      true,
    );
  });

  it.each(["", "ab", "call me", "+1 555 <script>", "1".repeat(41)])("rejects phone %j", (phone) => {
    expect(createContactInputSchema(undefined).safeParse({ firstName: "A", phone }).success).toBe(
      false,
    );
  });

  it("trims and bounds names and job title", () => {
    const schema = createContactInputSchema(undefined);
    expect(schema.parse({ firstName: "A", jobTitle: "  CTO " }).jobTitle).toBe("CTO");
    expect(schema.safeParse({ firstName: "A", jobTitle: "   " }).success).toBe(false);
    expect(schema.safeParse({ firstName: "   " }).success).toBe(false);
    expect(schema.safeParse({ firstName: "x".repeat(201) }).success).toBe(false);
  });
});

describe("updateContactInputSchema", () => {
  const schema = updateContactInputSchema(lifecycle);

  it("allows null to clear optional fields", () => {
    expect(schema.parse({ contactId: "c", phone: null, ownerUserId: null })).toEqual({
      contactId: "c",
      phone: null,
      ownerUserId: null,
    });
  });

  it("never accepts a scope change or an identity link (mass assignment)", () => {
    expect(
      schema.parse({ contactId: "c", scopeId: "other", linkedUserId: "u", userId: "u" }),
    ).toEqual({ contactId: "c" });
  });

  it("does not allow clearing the lifecycle stage", () => {
    expect(schema.safeParse({ contactId: "c", lifecycleStage: null }).success).toBe(false);
  });
});

describe("getContactInputSchema", () => {
  it("requires exactly one of contactId or linkedUserId", () => {
    expect(getContactInputSchema.safeParse({ contactId: "c" }).success).toBe(true);
    expect(getContactInputSchema.safeParse({ linkedUserId: "u" }).success).toBe(true);
    expect(getContactInputSchema.safeParse({}).success).toBe(false);
    expect(getContactInputSchema.safeParse({ contactId: "c", linkedUserId: "u" }).success).toBe(
      false,
    );
  });
});

describe("link / unlink schemas", () => {
  it("accept only the contact and user ids", () => {
    expect(linkContactUserInputSchema.parse({ contactId: "c", userId: "u", scopeId: "s" })).toEqual(
      { contactId: "c", userId: "u" },
    );
    expect(linkContactUserInputSchema.safeParse({ contactId: "c" }).success).toBe(false);
    expect(unlinkContactUserInputSchema.parse({ contactId: "c", userId: "u" })).toEqual({
      contactId: "c",
    });
  });
});

describe("listContactsInputSchema", () => {
  const schema = listContactsInputSchema(lifecycle);

  it("parses query-string values and normalizes the email filter", () => {
    const parsed = schema.parse({
      limit: "10",
      lifecycleStage: "lead",
      createdAfter: "2026-01-01T00:00:00Z",
      email: "Ada@Example.com",
    });
    expect(parsed.limit).toBe(10);
    expect(parsed.email).toBe("ada@example.com");
    expect(parsed.createdAfter).toEqual(new Date("2026-01-01T00:00:00Z"));
  });

  it.each([
    { lifecycleStage: "vip" },
    { createdAfter: "2026-01-01" },
    { createdBefore: "not a date" },
    { limit: 0 },
    { email: "nope" },
    { linkedUserId: "" },
  ])("rejects %j", (query) => {
    expect(schema.safeParse(query).success).toBe(false);
  });

  it("drops unknown filters, including a client-supplied scope", () => {
    expect(schema.parse({ scopeId: "other", where: { id: "x" } })).toEqual({});
  });
});

describe("crmContactDisplayName", () => {
  it("derives a display name without storing one", () => {
    expect(crmContactDisplayName({ firstName: "Ada", lastName: "Lovelace" })).toBe("Ada Lovelace");
    expect(crmContactDisplayName({ lastName: "Lovelace", email: "a@b.co" })).toBe("Lovelace");
    expect(crmContactDisplayName({ firstName: null, email: "a@b.co" })).toBe("a@b.co");
    expect(crmContactDisplayName({})).toBeNull();
    expect(clientDisplayName).toBe(crmContactDisplayName);
  });
});
