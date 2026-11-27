import { describe, expect, it } from "vitest";
import { resolveLifecycleModel } from "../../src";
import {
  createContactInputSchema,
  getContactInputSchema,
  listContactsInputSchema,
  updateContactInputSchema,
} from "../../src/modules/contacts/validation";

const lifecycle = resolveLifecycleModel("contact", { stages: ["lead", "customer"] });

describe("createContactInputSchema", () => {
  it("accepts configured stages only", () => {
    const schema = createContactInputSchema(lifecycle);
    expect(schema.parse({ userId: "u", lifecycleStage: "customer" })).toMatchObject({
      lifecycleStage: "customer",
    });
    expect(schema.safeParse({ userId: "u", lifecycleStage: "vip" }).success).toBe(false);
  });

  it("strips fields that are not part of the input contract", () => {
    const parsed = createContactInputSchema(lifecycle).parse({
      userId: "u",
      id: "x",
      createdAt: new Date(),
      email: "copy@example.com",
    });
    expect(parsed).toEqual({ userId: "u" });
  });

  it("has no stage field without a contact lifecycle", () => {
    expect(createContactInputSchema(undefined).parse({ userId: "u", lifecycleStage: "x" })).toEqual(
      { userId: "u" },
    );
  });

  it.each(["+49 30 1234567", "(555) 010-0100", "5550100"])("accepts phone %j", (phone) => {
    expect(createContactInputSchema(undefined).safeParse({ userId: "u", phone }).success).toBe(
      true,
    );
  });

  it.each(["", "ab", "call me", "+1 555 <script>", "1".repeat(41)])("rejects phone %j", (phone) => {
    expect(createContactInputSchema(undefined).safeParse({ userId: "u", phone }).success).toBe(
      false,
    );
  });

  it("trims and bounds the job title", () => {
    const schema = createContactInputSchema(undefined);
    expect(schema.parse({ userId: "u", jobTitle: "  CTO " }).jobTitle).toBe("CTO");
    expect(schema.safeParse({ userId: "u", jobTitle: "   " }).success).toBe(false);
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

  it("never accepts a tenant change", () => {
    expect(schema.parse({ contactId: "c", userId: "other" })).toEqual({ contactId: "c" });
  });

  it("does not allow clearing the lifecycle stage", () => {
    expect(schema.safeParse({ contactId: "c", lifecycleStage: null }).success).toBe(false);
  });
});

describe("getContactInputSchema", () => {
  it("requires exactly one identifier", () => {
    expect(getContactInputSchema.safeParse({ contactId: "c" }).success).toBe(true);
    expect(getContactInputSchema.safeParse({ userId: "u" }).success).toBe(true);
    expect(getContactInputSchema.safeParse({}).success).toBe(false);
    expect(getContactInputSchema.safeParse({ contactId: "c", userId: "u" }).success).toBe(false);
  });
});

describe("listContactsInputSchema", () => {
  const schema = listContactsInputSchema(lifecycle);

  it("parses query-string values", () => {
    const parsed = schema.parse({
      limit: "10",
      lifecycleStage: "lead",
      createdAfter: "2026-01-01T00:00:00Z",
    });
    expect(parsed.limit).toBe(10);
    expect(parsed.createdAfter).toEqual(new Date("2026-01-01T00:00:00Z"));
  });

  it.each([
    { lifecycleStage: "vip" },
    { createdAfter: "2026-01-01" },
    { createdBefore: "not a date" },
    { limit: 0 },
  ])("rejects %j", (query) => {
    expect(schema.safeParse(query).success).toBe(false);
  });

  it("drops unknown filters instead of forwarding them", () => {
    expect(schema.parse({ userId: "u", where: { id: "x" } })).toEqual({});
  });
});
