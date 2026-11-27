import { describe, expect, it } from "vitest";
import { resolveLifecycle } from "../../src/core/lifecycle";
import {
  createDealInputSchema,
  moveDealStageInputSchema,
} from "../../src/modules/deals/validation";

const single = resolveLifecycle({ deal: { stages: ["open", "won"] } });
const multi = resolveLifecycle({
  sales: { stages: ["qualified", "won"] },
  renewals: { stages: ["due", "renewed"] },
});

describe("createDealInputSchema", () => {
  it("makes pipeline optional with a single pipeline", () => {
    const schema = createDealInputSchema(single);
    expect(schema.safeParse({ name: "A" }).success).toBe(true);
    expect(schema.safeParse({ name: "A", stage: "won" }).success).toBe(true);
    expect(schema.safeParse({ name: "A", stage: "lost" }).success).toBe(false);
  });

  it("correlates pipeline and stage with several pipelines", () => {
    const schema = createDealInputSchema(multi);
    expect(schema.safeParse({ name: "A", pipeline: "renewals", stage: "due" }).success).toBe(true);
    expect(schema.safeParse({ name: "A", pipeline: "renewals", stage: "won" }).success).toBe(false);
    expect(schema.safeParse({ name: "A", stage: "won" }).success).toBe(false);
  });

  it("validates money fields portably", () => {
    const schema = createDealInputSchema(single);
    expect(schema.safeParse({ name: "A", amount: 1999, currency: "EUR" }).success).toBe(true);
    expect(schema.safeParse({ name: "A", amount: 19.99 }).success).toBe(false);
    expect(schema.safeParse({ name: "A", currency: "euro" }).success).toBe(false);
  });
});

describe("moveDealStageInputSchema", () => {
  it("accepts any configured stage; pairing is checked by the service", () => {
    const schema = moveDealStageInputSchema(multi);
    expect(schema.safeParse({ dealId: "d", stage: "renewed" }).success).toBe(true);
    expect(schema.safeParse({ dealId: "d", stage: "archived" }).success).toBe(false);
  });
});
