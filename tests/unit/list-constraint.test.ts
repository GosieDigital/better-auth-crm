import { describe, expect, it } from "vitest";
import {
  CRM_LIST_CONSTRAINT_FIELDS,
  CRM_LIST_CONSTRAINT_MAX_VALUES,
  parseCrmListConstraint,
} from "../../src/core/list-constraint";
import { resolveCrmOptions } from "../../src/core/options";

const all = resolveCrmOptions({
  companies: true,
  deals: true,
  activities: true,
  tags: true,
  lifecycle: { models: { deal: { stages: ["open"] } } },
}).modules;
const contactsOnly = resolveCrmOptions({}).modules;

describe("parseCrmListConstraint", () => {
  it("grants an unrestricted list only for exactly `true`", () => {
    expect(parseCrmListConstraint("contact", all, true)).toEqual({
      kind: "granted",
      where: [],
      matchesNothing: false,
    });
    for (const answer of [false, undefined, null, 1, "true", [], {}, { allow: true }, () => true]) {
      expect(parseCrmListConstraint("contact", all, answer)).toEqual({ kind: "denied" });
    }
  });

  it("turns equality and membership into AND-only clauses", () => {
    const parsed = parseCrmListConstraint("deal", all, {
      where: { ownerUserId: "u1", pipeline: ["a", "b", "a"] },
    });
    expect(parsed).toEqual({
      kind: "granted",
      matchesNothing: false,
      where: [
        { field: "ownerUserId", operator: "eq", value: "u1", connector: "AND" },
        { field: "pipeline", operator: "in", value: ["a", "b"], connector: "AND" },
      ],
    });
  });

  it("an empty membership list matches nothing", () => {
    expect(parseCrmListConstraint("tag", all, { where: { id: [] } })).toMatchObject({
      kind: "granted",
      matchesNothing: true,
    });
  });

  it("a field of a disabled module matches nothing instead of querying a missing column", () => {
    expect(
      parseCrmListConstraint("contact", contactsOnly, { where: { companyId: "c1" } }),
    ).toMatchObject({ kind: "granted", matchesNothing: true });
  });

  it.each([
    ["unknown field", { where: { email: "a@b.c" } }],
    ["scope is never constrainable", { where: { scopeId: "other" } }],
    ["empty string", { where: { id: "" } }],
    ["overlong value", { where: { id: "x".repeat(256) } }],
    ["number", { where: { id: 1 } }],
    ["null", { where: { ownerUserId: null } }],
    ["undefined", { where: { ownerUserId: undefined } }],
    ["nested object", { where: { id: { in: ["a"] } } }],
    ["non-string member", { where: { id: ["a", 1] } }],
    [
      "too many members",
      {
        where: {
          id: Array.from({ length: CRM_LIST_CONSTRAINT_MAX_VALUES + 1 }, (_, i) => `i${i}`),
        },
      },
    ],
    ["extra top-level key", { where: { id: "a" }, or: [{ id: "b" }] }],
    ["where is null", { where: null }],
    ["where is an array", { where: [] }],
    ["where is a class instance", { where: new Map() }],
  ])("rejects %s as invalid", (_, answer) => {
    expect(parseCrmListConstraint("contact", all, answer)).toMatchObject({ kind: "invalid" });
  });

  it("lets note lists be constrained by author and subject, not by content", () => {
    expect(
      parseCrmListConstraint("note", all, { where: { authorUserId: "u1", contactId: ["c1"] } }),
    ).toMatchObject({ kind: "granted", matchesNothing: false });
    expect(parseCrmListConstraint("note", all, { where: { content: "secret" } })).toMatchObject({
      kind: "invalid",
    });
    expect(parseCrmListConstraint("note", contactsOnly, { where: { dealId: "d1" } })).toMatchObject(
      { kind: "granted", matchesNothing: true },
    );
  });

  it("never allows scopeId or OR-like fields for any entity", () => {
    for (const fields of Object.values(CRM_LIST_CONSTRAINT_FIELDS)) {
      const names = fields.map((entry) => entry.field);
      expect(names).not.toContain("scopeId");
      expect(names).toContain("id");
    }
  });
});
