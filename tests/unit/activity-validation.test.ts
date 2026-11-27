import { describe, expect, it } from "vitest";
import {
  createActivityInputSchema,
  listActivitiesInputSchema,
  updateActivityInputSchema,
} from "../../src/modules/activities/validation";

describe("activity record input schemas", () => {
  it("accepts the four types and the three task statuses only", () => {
    for (const type of ["call", "meeting", "email", "task"]) {
      expect(createActivityInputSchema.safeParse({ type, title: "x" }).success).toBe(true);
    }
    for (const type of ["note", "lunch", "Call", "crm.deal.won", ""]) {
      expect(createActivityInputSchema.safeParse({ type, title: "x" }).success).toBe(false);
    }
    for (const status of ["open", "completed", "cancelled"]) {
      expect(updateActivityInputSchema.safeParse({ activityId: "a", status }).success).toBe(true);
    }
    for (const status of ["done", "OPEN", null]) {
      expect(updateActivityInputSchema.safeParse({ activityId: "a", status }).success).toBe(false);
    }
  });

  it("parses ISO 8601 date-times and rejects anything else", () => {
    const ok = createActivityInputSchema.parse({
      type: "task",
      title: "x",
      dueAt: "2026-12-01T09:00:00+01:00",
      occurredAt: new Date("2026-11-01T00:00:00Z"),
    });
    expect(ok.dueAt?.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    for (const value of ["2026-12-01", "tomorrow", 1_700_000_000_000, true, new Date("x")]) {
      expect(
        createActivityInputSchema.safeParse({ type: "task", title: "x", dueAt: value }).success,
        String(value),
      ).toBe(false);
    }
  });

  it("trims titles and bounds lengths", () => {
    expect(createActivityInputSchema.parse({ type: "call", title: "  Call  " }).title).toBe("Call");
    expect(createActivityInputSchema.safeParse({ type: "call", title: " " }).success).toBe(false);
    expect(
      createActivityInputSchema.safeParse({
        type: "call",
        title: "x",
        description: "y".repeat(10_001),
      }).success,
    ).toBe(false);
  });

  it("strips server-managed and unknown fields", () => {
    const parsed = createActivityInputSchema.parse({
      type: "call",
      title: "x",
      scopeId: "other",
      completedAt: new Date(),
      id: "chosen",
    });
    expect(parsed).not.toHaveProperty("scopeId");
    expect(parsed).not.toHaveProperty("completedAt");
    expect(parsed).not.toHaveProperty("id");
    const update = updateActivityInputSchema.parse({ activityId: "a", type: "task" });
    expect(update).not.toHaveProperty("type");
  });

  it("allows clearing optional fields on update but not required ones", () => {
    expect(
      updateActivityInputSchema.safeParse({
        activityId: "a",
        description: null,
        dueAt: null,
        ownerUserId: null,
        contactId: null,
        companyId: null,
        dealId: null,
      }).success,
    ).toBe(true);
    for (const field of ["title", "occurredAt", "status"]) {
      expect(updateActivityInputSchema.safeParse({ activityId: "a", [field]: null }).success).toBe(
        false,
      );
    }
  });

  it("limits list sorting to always-present fields", () => {
    expect(listActivitiesInputSchema.safeParse({ sortBy: "occurredAt" }).success).toBe(true);
    expect(listActivitiesInputSchema.safeParse({ sortBy: "dueAt" }).success).toBe(false);
    expect(listActivitiesInputSchema.safeParse({ limit: "101" }).success).toBe(false);
  });
});
