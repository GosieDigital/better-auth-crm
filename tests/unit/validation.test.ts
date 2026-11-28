import { describe, expect, it } from "vitest";
import {
  activityTypeSchema,
  CRM_TRACK_PROPERTIES_LIMITS,
  trackActivityInputSchema,
  trackPropertiesSchema,
} from "../../src/modules/activities/validation";
import { toSlug } from "../../src/utils/slug";

describe("activityTypeSchema", () => {
  it.each(["feature_used", "billing.invoice_paid", "auth:sign-in"])("accepts %s", (type) => {
    expect(activityTypeSchema.safeParse(type).success).toBe(true);
  });

  it.each(["", "_leading", "has space", "crm.deal.won"])("rejects %j", (type) => {
    expect(activityTypeSchema.safeParse(type).success).toBe(false);
  });
});

describe("trackActivityInputSchema", () => {
  const ok = (input: unknown) => trackActivityInputSchema.safeParse(input).success;

  it("requires exactly one subject", () => {
    expect(ok({ type: "x", contactId: "c" })).toBe(true);
    expect(ok({ type: "x", companyId: "c" })).toBe(true);
    expect(ok({ type: "x", dealId: "d" })).toBe(true);
    expect(ok({ type: "x" })).toBe(false);
    expect(ok({ type: "x", contactId: "c", dealId: "d" })).toBe(false);
    expect(ok({ type: "x", contactId: "c", companyId: "c", dealId: "d" })).toBe(false);
  });

  it("strips keys the caller may not set", () => {
    const parsed = trackActivityInputSchema.parse({
      type: "x",
      contactId: "c",
      id: "i",
      createdAt: new Date(0),
    });
    expect(parsed).toEqual({ type: "x", contactId: "c" });
  });
});

describe("trackPropertiesSchema", () => {
  const ok = (input: unknown) => trackPropertiesSchema.safeParse(input).success;

  it("accepts plain JSON objects", () => {
    expect(ok({})).toBe(true);
    expect(ok({ s: "a", n: 1.5, b: false, z: null, a: [1, "x", { k: [] }] })).toBe(true);
    expect(ok(Object.assign(Object.create(null), { a: 1 }))).toBe(true);
  });

  it.each([
    ["an array", []],
    ["a Date value", { d: new Date(0) }],
    ["undefined", { u: undefined }],
    ["NaN", { n: Number.NaN }],
    ["a bigint", { b: 1n }],
    ["a symbol", { s: Symbol("s") }],
    ["a Map", { m: new Map() }],
    // JSON.parse creates own `__proto__` keys; a copy would drop them silently.
    ["a top-level __proto__ key", JSON.parse('{"__proto__": {"x": 1}, "a": 1}')],
    ["a nested __proto__ key", JSON.parse('{"a": [{"__proto__": 1}]}')],
    ["a symbol key", { a: 1, [Symbol("s")]: 2 }],
  ])("rejects %s", (_, value) => {
    expect(ok(value)).toBe(false);
  });

  it("returns a detached JSON copy of the input", () => {
    const input = { a: { b: [1] } };
    const parsed = trackPropertiesSchema.parse(input);
    expect(parsed).toEqual(input);
    input.a.b.push(2);
    expect(parsed).toEqual({ a: { b: [1] } });
  });

  it("bounds the serialized size in UTF-8 bytes and the depth", () => {
    const padding = '{"s":""}'.length;
    const max = CRM_TRACK_PROPERTIES_LIMITS.maxBytes;
    expect(ok({ s: "x".repeat(max - padding) })).toBe(true);
    expect(ok({ s: "x".repeat(max - padding + 1) })).toBe(false);
    // "€" is 3 bytes in UTF-8.
    expect(ok({ s: "€".repeat(Math.floor((max - padding) / 3) + 1) })).toBe(false);
    const nest = (levels: number): unknown => (levels <= 1 ? {} : { n: nest(levels - 1) });
    expect(ok(nest(CRM_TRACK_PROPERTIES_LIMITS.maxDepth))).toBe(true);
    expect(ok(nest(CRM_TRACK_PROPERTIES_LIMITS.maxDepth + 1))).toBe(false);
  });
});

describe("toSlug", () => {
  it("normalizes labels", () => {
    expect(toSlug("  Enterprise Lead! ")).toBe("enterprise-lead");
    expect(toSlug("Café Crème")).toBe("cafe-creme");
  });
});
