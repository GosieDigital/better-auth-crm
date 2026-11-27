import { describe, expect, it } from "vitest";
import { activityTypeSchema } from "../../src/modules/activities/validation";
import { toSlug } from "../../src/utils/slug";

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
