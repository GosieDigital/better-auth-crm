import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";

/**
 * The published data inventory (`docs/legal/data-inventory.md`; R-04,
 * LEG-001, TGAP-13) covers the plugin schema exactly: every field of every
 * model, with every module enabled, is listed, and nothing listed is gone.
 *
 * Format read here: a section `### \`model\`` per table, whose Markdown
 * table lists one field per row in backticks in the first column; and a
 * "Common fields" table, whose fields count for every model that has them.
 */

const INVENTORY = join(__dirname, "../../docs/legal/data-inventory.md");

const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer"] },
    company: { stages: ["prospect", "client"] },
    deal: { stages: ["open", "won", "lost"], outcomes: { won: "won", lost: "lost" } },
  },
};

/** Model name → its field names (plus the implicit `id`), every module enabled. */
function schemaFields(): Map<string, Set<string>> {
  const plugin = crm({
    companies: true,
    deals: true,
    activities: true,
    notes: true,
    tags: true,
    customAttributes: true,
    segments: true,
    lifecycle,
    webhooks: true,
  } as never);
  const schema = plugin.schema as Record<
    string,
    { modelName?: string; fields: Record<string, unknown> }
  >;
  return new Map(
    Object.entries(schema).map(([key, table]) => [
      table.modelName ?? key,
      new Set(["id", ...Object.keys(table.fields)]),
    ]),
  );
}

/** First-column field names of the Markdown table rows in `text`. */
function tableFields(text: string): string[] {
  const fields: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\|\s*`([A-Za-z][A-Za-z0-9]*)`\s*\|/u.exec(line);
    if (match?.[1]) fields.push(match[1]);
  }
  return fields;
}

/** The parsed inventory: per-model fields and the common fields. */
function parseInventory(markdown: string): {
  models: Map<string, string[]>;
  common: string[];
} {
  const models = new Map<string, string[]>();
  let common: string[] = [];
  const sections = markdown.split(/^(?=#{2,3} )/mu);
  for (const section of sections) {
    const heading = /^(#{2,3}) (.*)$/mu.exec(section);
    if (!heading) continue;
    const model = /^`([A-Za-z][A-Za-z0-9]*)`$/u.exec(heading[2]?.trim() ?? "");
    if (heading[1] === "###" && model?.[1]) {
      models.set(model[1], tableFields(section));
    } else if (heading[1] === "##" && heading[2]?.trim() === "Common fields") {
      common = tableFields(section);
    }
  }
  return { models, common };
}

/** Schema fields missing from the inventory, and listed fields not in the schema. */
function compareInventory(
  schema: Map<string, Set<string>>,
  inventory: ReturnType<typeof parseInventory>,
): { missing: string[]; stale: string[] } {
  const missing: string[] = [];
  const stale: string[] = [];
  for (const [model, fields] of schema) {
    const listed = inventory.models.get(model);
    if (!listed) {
      missing.push(`${model} (no section)`);
      continue;
    }
    for (const field of fields) {
      if (!listed.includes(field) && !inventory.common.includes(field)) {
        missing.push(`${model}.${field}`);
      }
    }
    for (const field of listed) if (!fields.has(field)) stale.push(`${model}.${field}`);
  }
  for (const model of inventory.models.keys()) {
    if (!schema.has(model)) stale.push(`${model} (not a model)`);
  }
  return { missing, stale };
}

describe("data inventory (R-04, IMP-10): docs/legal/data-inventory.md covers the schema", () => {
  const schema = schemaFields();
  const inventory = parseInventory(readFileSync(INVENTORY, "utf8"));

  it("reads every model of the full schema", () => {
    expect(schema.size).toBe(18);
    expect(inventory.common).toEqual(["id", "scopeId", "version", "createdAt", "updatedAt"]);
  });

  it("lists every schema field of every model, and no field that does not exist", () => {
    expect(compareInventory(schema, inventory)).toEqual({ missing: [], stale: [] });
  });

  it("lists each field once per model", () => {
    for (const [model, fields] of inventory.models) {
      expect(new Set(fields).size, model).toBe(fields.length);
    }
  });

  describe("the check is not blind", () => {
    const sample = [
      "## Common fields",
      "| Field | Category |",
      "| --- | --- |",
      "| `id` | — |",
      "### `crmTag`",
      "| Field | Category |",
      "| --- | --- |",
      "| `name` | — |",
      "| `nickname` | FT |",
    ].join("\n");
    const tagSchema = new Map([["crmTag", new Set(["id", "name", "slug"])]]);

    it("reports a schema field added without an inventory entry", () => {
      expect(compareInventory(tagSchema, parseInventory(sample)).missing).toEqual(["crmTag.slug"]);
    });

    it("reports a listed field that is not in the schema", () => {
      expect(compareInventory(tagSchema, parseInventory(sample)).stale).toEqual([
        "crmTag.nickname",
      ]);
    });

    it("reports a model without a section, and a section without a model", () => {
      const result = compareInventory(
        new Map([["crmNew", new Set(["id"])]]),
        parseInventory(sample),
      );
      expect(result).toEqual({ missing: ["crmNew (no section)"], stale: ["crmTag (not a model)"] });
    });

    it("does not count a field named in prose or in another model's table", () => {
      const prose = `${sample}\n\nThe \`slug\` is derived.\n### \`crmNote\`\n| \`slug\` | — |`;
      expect(compareInventory(tagSchema, parseInventory(prose)).missing).toEqual(["crmTag.slug"]);
    });
  });
});
