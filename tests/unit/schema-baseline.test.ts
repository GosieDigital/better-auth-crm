import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";

/**
 * "No schema change" in v0.1.5, evidenced (audit §R4.3 item 7; 70 §1).
 * `tests/fixtures/plugin-schema-v0.1.4.json` is the plugin schema of tag
 * v0.1.4 with every module, lifecycle model and webhooks enabled, dumped
 * from a v0.1.4 checkout by the same code as below
 * (`.coordination/v0.1.5/impl/schema-diff.sh`). Better Auth derives every
 * adapter's tables from this schema, so an identical schema means identical
 * tables on every adapter. A deliberate schema change must update the
 * fixture together with a migration plan (70 §1 stop rule).
 */

const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer"] },
    company: { stages: ["prospect", "client"] },
    deal: { stages: ["open", "won", "lost"], outcomes: { won: "won", lost: "lost" } },
  },
};

function fullPluginSchema(): unknown {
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
  return JSON.parse(
    JSON.stringify(plugin.schema, (_key, value) =>
      typeof value === "function" ? "[function]" : value,
    ),
  );
}

describe("plugin schema is unchanged since v0.1.4", () => {
  it("equals the v0.1.4 schema for every model and field", () => {
    const baseline = JSON.parse(
      readFileSync(
        join(import.meta.dirname, "..", "fixtures", "plugin-schema-v0.1.4.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const current = fullPluginSchema() as Record<string, unknown>;
    expect(Object.keys(current).sort()).toEqual(Object.keys(baseline).sort());
    expect(current).toEqual(baseline);
  });
});
