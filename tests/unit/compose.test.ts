import { describe, expect, it } from "vitest";
import {
  assertValidModuleSelection,
  buildCrmSchema,
  orderByReferences,
} from "../../src/core/compose";
import { type CrmOptions, resolveCrmOptions } from "../../src/core/options";
import { CRM_MODULES } from "../../src/modules";

const schemaFor = (options: CrmOptions) => buildCrmSchema(resolveCrmOptions(options));
const pipeline = { lifecycle: { models: { deal: { stages: ["open", "won"] } } } } as const;

describe("module selection", () => {
  it("has no planned modules left: every module can be enabled (0.1.2)", () => {
    expect(Object.values(CRM_MODULES).filter((module) => module.status !== "available")).toEqual(
      [],
    );
    for (const id of ["customAttributes", "segments"] as const) {
      expect(() => assertValidModuleSelection(resolveCrmOptions({ [id]: true }))).not.toThrow();
    }
  });

  it("requires a subject module for dependent modules", () => {
    expect(() =>
      assertValidModuleSelection(resolveCrmOptions({ contacts: false, notes: true })),
    ).toThrow(/requires at least one of: contacts, companies, deals/);
  });

  it("accepts deals as the only subject module", () => {
    expect(() =>
      assertValidModuleSelection(
        resolveCrmOptions({ contacts: false, deals: true, notes: true, ...pipeline }),
      ),
    ).not.toThrow();
  });
});

describe("buildCrmSchema", () => {
  it("contributes only the tables of enabled modules", () => {
    expect(Object.keys(schemaFor({}))).toEqual(["crmContact"]);
    expect(Object.keys(schemaFor({ tags: true }))).toEqual([
      "crmContact",
      "crmTag",
      "crmContactTag",
    ]);
    expect(Object.keys(schemaFor({ deals: true, tags: true, ...pipeline }))).toEqual([
      "crmContact",
      "crmDeal",
      "crmDealContact",
      "crmTag",
      "crmContactTag",
      "crmDealTag",
    ]);
  });

  it("orders every table after the CRM tables it references (FK-validating databases)", () => {
    const full = schemaFor({
      companies: true,
      deals: true,
      activities: true,
      notes: true,
      tags: true,
      ...pipeline,
    });
    const tables = Object.keys(full);
    expect(tables.length).toBeGreaterThan(8);
    for (const [index, table] of tables.entries()) {
      for (const field of Object.values(full[table]?.fields ?? {})) {
        const target = field.references?.model;
        if (!target || target === table || !tables.includes(target)) continue;
        expect(tables.indexOf(target), `${table} → ${target}`).toBeLessThan(index);
      }
    }
    // Regression: the contacts module declares crmContact.companyId → crmCompany.
    expect(tables.indexOf("crmCompany")).toBeLessThan(tables.indexOf("crmContact"));
  });

  it("keeps the declaration order otherwise and ignores external and self references", () => {
    const ref = (model: string) => ({
      type: "string" as const,
      references: { model, field: "id" },
    });
    const ordered = orderByReferences({
      b: { fields: { a: ref("a"), user: ref("user") } },
      c: { fields: { self: ref("c") } },
      a: { fields: {} },
    });
    expect(Object.keys(ordered)).toEqual(["a", "b", "c"]);
  });

  it("adds subject foreign keys only for enabled subject modules", () => {
    const contactsOnly = schemaFor({ notes: true }).crmNote?.fields ?? {};
    expect(Object.keys(contactsOnly)).toContain("contactId");
    expect(Object.keys(contactsOnly)).not.toContain("companyId");
    expect(Object.keys(contactsOnly)).not.toContain("dealId");

    const withDeals = schemaFor({ notes: true, deals: true, ...pipeline }).crmNote?.fields ?? {};
    expect(Object.keys(withDeals)).toContain("dealId");
  });

  it("adds lifecycleStage only when the entity has a lifecycle model", () => {
    expect(schemaFor({}).crmContact?.fields).not.toHaveProperty("lifecycleStage");
    const schema = schemaFor({
      lifecycle: { models: { contact: { stages: ["lead", "customer"] } } },
    });
    expect(schema.crmContact?.fields.lifecycleStage?.defaultValue).toBe("lead");
  });

  it("defaults the deal pipeline column to the first pipeline", () => {
    const schema = schemaFor({
      deals: true,
      lifecycle: { models: { sales: { stages: ["a"] }, renewals: { stages: ["b"] } } },
    });
    expect(schema.crmDeal?.fields.pipeline?.defaultValue).toBe("sales");
  });

  it("applies Better Auth style schema overrides", () => {
    const schema = schemaFor({
      schema: { crmContact: { modelName: "contacts", fields: { linkedUserId: "linked_user_id" } } },
    });
    expect(schema.crmContact?.modelName).toBe("contacts");
    expect(schema.crmContact?.fields.linkedUserId?.fieldName).toBe("linked_user_id");
  });
});
