import { describe, expect, it } from "vitest";
import { crm } from "../../src";
import { jsonArrayTransform } from "../../src/core/json-array";
import { trackPropertiesSchema } from "../../src/modules/activities/validation";
import { encodeOutboxPayload } from "../../src/modules/webhooks/outbox";

/**
 * A `json` field whose stored value is a list needs `jsonArrayTransform`
 * (src/core/json-array.ts): without it every write fails on PostgreSQL with
 * `pg` and Better Auth before 1.7.23. The schema does not say what a
 * `json` field holds, so each one is listed here, and one that is not
 * listed fails. tests/integration/json-array-fields.test.ts proves the
 * effect on the databases.
 */
const JSON_FIELDS: Record<string, "list" | "object"> = {
  "crmWebhook.events": "list",
  "crmAttributeDefinition.options": "list",
  /** `{ json: "…" }` (`encodeOutboxPayload`). */
  "crmOutbox.payload": "object",
  /** A plain object (`trackPropertiesSchema`). */
  "crmActivity.properties": "object",
  /** `{ version, filter }` (modules/segments/service.ts). */
  "crmSegment.filter": "object",
};

type Field = { type: unknown; transform?: unknown };

function jsonFields(): Map<string, Field> {
  const plugin = crm({
    companies: true,
    deals: true,
    activities: true,
    notes: true,
    tags: true,
    customAttributes: true,
    segments: true,
    lifecycle: { models: { deal: { stages: ["open", "won"], outcomes: { won: "won" } } } },
    webhooks: true,
  } as never);
  const found = new Map<string, Field>();
  for (const [model, table] of Object.entries(plugin.schema ?? {})) {
    for (const [name, field] of Object.entries((table as { fields: object }).fields)) {
      if ((field as Field).type === "json") found.set(`${model}.${name}`, field as Field);
    }
  }
  return found;
}

describe("json fields that hold a list", () => {
  it("knows every json field of the schema", () => {
    expect([...jsonFields().keys()].sort()).toEqual(Object.keys(JSON_FIELDS).sort());
  });

  it.each(Object.entries(JSON_FIELDS))("%s (%s) is written the right way", (name, holds) => {
    expect(jsonFields().get(name)?.transform).toBe(
      holds === "list" ? jsonArrayTransform : undefined,
    );
  });

  it("holds an object where the list above says so", () => {
    expect(trackPropertiesSchema.safeParse(["a"]).success).toBe(false);
    expect(trackPropertiesSchema.safeParse({ a: 1 }).success).toBe(true);
    expect(Array.isArray(encodeOutboxPayload(["a"]))).toBe(false);
  });

  it("gives the driver an object that serializes to the list, once", () => {
    const list = ['a "b"', "c"];
    const written = jsonArrayTransform.input(list) as unknown;
    expect(Array.isArray(written)).toBe(false);
    expect(typeof written).toBe("object");
    expect(JSON.stringify(written)).toBe(JSON.stringify(list));
    expect(JSON.stringify({ nested: written })).toBe(JSON.stringify({ nested: list }));
  });

  it("gives the list back when an adapter answers with what it was given", () => {
    const list = ["a", "b"];
    const echoed = jsonArrayTransform.input(list) as unknown;
    expect(jsonArrayTransform.output(echoed)).toEqual(list);
    expect(Array.isArray(jsonArrayTransform.output(echoed))).toBe(true);
  });

  it("leaves everything else as it is", () => {
    for (const value of [null, undefined, "text", { a: 1 }]) {
      expect(jsonArrayTransform.input(value)).toBe(value);
      expect(jsonArrayTransform.output(value)).toBe(value);
    }
    const stored = ["a"];
    expect(jsonArrayTransform.output(stored)).toBe(stored);
  });
});
