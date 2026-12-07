import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveCrmOptions } from "../../src/core/options";
import { crmReferencesTo } from "../../src/core/relationships";

/**
 * AUD-015-D12: docs/architecture/security.md "References to Better Auth
 * users" must list exactly the CRM's references to `user` (all modules on),
 * and each row's "Declared in" file must declare that field with
 * `references: { model: "user", …, onDelete: "set null" }`.
 */

const DOC = "docs/architecture/security.md";

type Row = { model: string; field: string; file: string };

function tableRows(markdown: string): Row[] {
  const section = markdown.split("## References to Better Auth users")[1]?.split("\n## ")[0] ?? "";
  const rows: Row[] = [];
  for (const line of section.split("\n")) {
    const match = /^\|\s*`(crm\w+)\.(\w+)`\s*\|[^|]*\|\s*`([^`]+)`\s*\|/.exec(line);
    if (match) rows.push({ model: match[1] ?? "", field: match[2] ?? "", file: match[3] ?? "" });
  }
  return rows;
}

/** The text of `field: { … }` in `source`, by balanced braces; every occurrence. */
function fieldBlocks(source: string, field: string): string[] {
  const blocks: string[] = [];
  for (const match of source.matchAll(new RegExp(`\\b${field}:\\s*\\{`, "g"))) {
    const start = (match.index ?? 0) + match[0].length - 1;
    let depth = 0;
    for (let i = start; i < source.length; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}" && --depth === 0) {
        blocks.push(source.slice(start, i + 1));
        break;
      }
    }
  }
  return blocks;
}

const declaresSetNullUser = (block: string) =>
  /references:\s*\{[^}]*model:\s*"user"[^}]*onDelete:\s*"set null"[^}]*\}/.test(block);

const allModules = resolveCrmOptions({
  companies: true,
  customAttributes: true,
  segments: true,
  activities: true,
  notes: true,
  tags: true,
  deals: true,
  lifecycle: { models: { deal: { stages: ["open", "won"] } } },
  webhooks: { transport: async () => ({ status: 200 }) },
} as never);

describe("security.md user-reference table (AUD-015-D12)", () => {
  const rows = tableRows(readFileSync(DOC, "utf8"));

  it("lists exactly the CRM's references to Better Auth users", () => {
    const declared = crmReferencesTo(allModules, "user")
      .map((r) => `${r.model}.${r.field}`)
      .sort();
    expect(declared.length).toBeGreaterThan(0);
    expect(rows.map((r) => `${r.model}.${r.field}`).sort()).toEqual(declared);
    for (const reference of crmReferencesTo(allModules, "user")) {
      expect(reference.onDelete, `${reference.model}.${reference.field}`).toBe("set null");
    }
  });

  it("each row's file declares the field as a set-null reference to user", () => {
    for (const row of rows) {
      const source = readFileSync(row.file, "utf8");
      const blocks = fieldBlocks(source, row.field);
      expect(blocks.some(declaresSetNullUser), `${row.model}.${row.field} in ${row.file}`).toBe(
        true,
      );
    }
  });

  it("rejects a field block without a set-null user reference", () => {
    expect(
      declaresSetNullUser(
        '{ type: "string", references: { model: "user", field: "id", onDelete: "set null" } }',
      ),
    ).toBe(true);
    expect(
      declaresSetNullUser(
        '{ type: "string", references: { model: "crmCompany", field: "id", onDelete: "set null" } }',
      ),
    ).toBe(false);
    expect(declaresSetNullUser('{ type: "string" }')).toBe(false);
  });
});
