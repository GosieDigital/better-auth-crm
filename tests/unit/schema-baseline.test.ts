import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";

/**
 * The v0.1.5 schema change, evidenced (audit §R4.3 item 7; 70 §1; D-100
 * Q-05 as amended by D-104): v0.1.5 adds exactly one table-level index,
 * `crmOutbox (scopeId, createdAt)`, and changes nothing else.
 * `tests/fixtures/plugin-schema-v0.1.4.json` is the plugin schema of tag
 * v0.1.4 with every module, lifecycle model and webhooks enabled, dumped
 * from a v0.1.4 checkout by the same code as below
 * (`.coordination/v0.1.5/impl/schema-diff.sh`). Better Auth derives every
 * adapter's tables from this schema, so an identical schema means identical
 * tables on every adapter. The fixture stays the v0.1.4 schema; the test
 * names the one change, so any other change still fails (70 §1 stop rule:
 * a schema change needs a migration plan, `.coordination/v0.1.5/impl/IMP-15.md`).
 */

/** The only difference between v0.1.4 and v0.1.5 (D-104). */
const OUTBOX_SCOPE_TIME_INDEX = { fields: ["scopeId", "createdAt"] };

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

type Table = { fields: Record<string, unknown>; indexes?: unknown[] };

const baseline = () =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "fixtures", "plugin-schema-v0.1.4.json"), "utf8"),
  ) as Record<string, Table>;

describe("plugin schema: v0.1.4 → v0.1.5 adds exactly one outbox index", () => {
  it("adds crmOutbox (scopeId, createdAt) and keeps the single-column scopeId index", () => {
    const current = fullPluginSchema() as Record<string, Table>;
    const before = baseline().crmOutbox as Table;
    const after = current.crmOutbox as Table;
    expect(after.indexes).toEqual([...(before.indexes ?? []), OUTBOX_SCOPE_TIME_INDEX]);
    expect(after.fields).toEqual(before.fields);
    expect(after.fields.scopeId).toMatchObject({ index: true });
  });

  it("is otherwise equal to the v0.1.4 schema for every model, field and index", () => {
    const old = baseline();
    const current = fullPluginSchema() as Record<string, Table>;
    expect(Object.keys(current).sort()).toEqual(Object.keys(old).sort());
    const outbox = current.crmOutbox as Table;
    const withoutNewIndex = {
      ...current,
      crmOutbox: {
        ...outbox,
        indexes: (outbox.indexes ?? []).filter(
          (index) => JSON.stringify(index) !== JSON.stringify(OUTBOX_SCOPE_TIME_INDEX),
        ),
      },
    };
    expect(withoutNewIndex).toEqual(old);
  });
});
