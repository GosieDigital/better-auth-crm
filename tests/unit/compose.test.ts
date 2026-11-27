import { describe, expect, it } from "vitest";
import { assertValidModuleSelection, buildCrmSchema } from "../../src/core/compose";
import { CrmConfigurationError } from "../../src/core/errors";
import { resolveCrmOptions } from "../../src/core/options";

const schemaFor = (options: Parameters<typeof resolveCrmOptions>[0]) =>
  buildCrmSchema(resolveCrmOptions(options));

describe("module selection", () => {
  it.each(["customAttributes", "segments"] as const)("rejects the planned %s module", (id) => {
    expect(() => assertValidModuleSelection(resolveCrmOptions({ [id]: true }))).toThrow(
      CrmConfigurationError,
    );
  });

  it("requires a subject module for dependent modules", () => {
    expect(() =>
      assertValidModuleSelection(resolveCrmOptions({ contacts: false, notes: true })),
    ).toThrow(/requires at least one of: contacts, accounts/);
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
  });

  it("adds subject foreign keys only for enabled subject modules", () => {
    const contactsOnly = schemaFor({ notes: true }).crmNote?.fields ?? {};
    expect(contactsOnly).toHaveProperty("contactId");
    expect(contactsOnly).not.toHaveProperty("accountId");

    const both = schemaFor({ accounts: true, notes: true }).crmNote?.fields ?? {};
    expect(both).toHaveProperty("contactId");
    expect(both).toHaveProperty("accountId");
  });

  it("uses the configured default lifecycle stage", () => {
    const schema = schemaFor({ lifecycle: { stages: ["lead", "customer"] } });
    expect(schema.crmContact?.fields.lifecycleStage?.defaultValue).toBe("lead");
  });

  it("applies Better Auth style schema overrides", () => {
    const schema = schemaFor({
      schema: { crmContact: { modelName: "contacts", fields: { userId: "user_id" } } },
    });
    expect(schema.crmContact?.modelName).toBe("contacts");
    expect(schema.crmContact?.fields.userId?.fieldName).toBe("user_id");
  });
});
