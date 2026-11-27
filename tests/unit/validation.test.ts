import { describe, expect, it } from "vitest";
import { activityTypeSchema } from "../../src/modules/activities/validation";
import { toSlug } from "../../src/utils/slug";
import { crmSubjectSchema } from "../../src/validation/primitives";

describe("crmSubjectSchema", () => {
  it("accepts exactly one subject", () => {
    expect(crmSubjectSchema.safeParse({ userId: "u1" }).success).toBe(true);
    expect(crmSubjectSchema.safeParse({ organizationId: "o1" }).success).toBe(true);
  });

  it("rejects none or both", () => {
    expect(crmSubjectSchema.safeParse({}).success).toBe(false);
    expect(crmSubjectSchema.safeParse({ userId: "u1", organizationId: "o1" }).success).toBe(false);
  });
});

describe("activityTypeSchema", () => {
  it.each(["feature_used", "billing.invoice_paid", "auth:sign-in"])("accepts %s", (type) => {
    expect(activityTypeSchema.safeParse(type).success).toBe(true);
  });

  it.each(["", "_leading", "has space", "crm.deal.won"])("rejects %j", (type) => {
    expect(activityTypeSchema.safeParse(type).success).toBe(false);
  });
});

describe("toSlug", () => {
  it("normalizes labels", () => {
    expect(toSlug("  Enterprise Lead! ")).toBe("enterprise-lead");
    expect(toSlug("Café Crème")).toBe("cafe-creme");
  });
});
