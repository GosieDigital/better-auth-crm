import { describe, expect, it } from "vitest";
import { CRM_MODELS, CrmConfigurationError } from "../../src";
import type { CrmSchema } from "../../src/core/compat";
import { resolveCrmOptions } from "../../src/core/options";
import { crmReferences, crmReferencesTo, deriveCrmReferences } from "../../src/core/relationships";

const full = resolveCrmOptions({
  companies: true,
  deals: true,
  activities: true,
  notes: true,
  tags: true,
  lifecycle: { models: { deal: { stages: ["open"] } } },
});

const key = (r: { model: string; field: string; onDelete: string }) =>
  `${r.model}.${r.field} ${r.onDelete}`;

describe("crmReferences", () => {
  it("derives every relationship from the schema", () => {
    expect(crmReferencesTo(full, CRM_MODELS.contact).map(key).sort()).toEqual([
      "crmActivity.contactId cascade",
      "crmActivityRecord.contactId set null",
      "crmContactTag.contactId cascade",
      "crmDealContact.contactId cascade",
      "crmNote.contactId cascade",
    ]);
    expect(crmReferencesTo(full, CRM_MODELS.company).map(key).sort()).toEqual([
      "crmActivity.companyId cascade",
      "crmActivityRecord.companyId set null",
      "crmCompanyTag.companyId cascade",
      "crmContact.companyId set null",
      "crmDeal.companyId set null",
      "crmNote.companyId cascade",
    ]);
    // Tag assignments go with either side; the other side is untouched.
    expect(crmReferencesTo(full, CRM_MODELS.tag).map(key).sort()).toEqual([
      "crmActivityRecordTag.tagId cascade",
      "crmCompanyTag.tagId cascade",
      "crmContactTag.tagId cascade",
      "crmDealTag.tagId cascade",
    ]);
    expect(crmReferencesTo(full, CRM_MODELS.activityRecord).map(key)).toEqual([
      "crmActivityRecordTag.activityId cascade",
    ]);
    // Every reference to a Better Auth user is "set null": CRM data survives user deletion.
    const toUser = crmReferencesTo(full, "user");
    expect(toUser.map(key).sort()).toEqual([
      "crmActivity.actorUserId set null",
      "crmActivityRecord.ownerUserId set null",
      "crmCompany.ownerUserId set null",
      "crmContact.linkedUserId set null",
      "crmContact.ownerUserId set null",
      "crmDeal.ownerUserId set null",
      "crmNote.authorUserId set null",
    ]);
  });

  it("marks join tables as unscoped and entity tables as scoped", () => {
    const scoped = Object.fromEntries(crmReferences(full).map((r) => [r.model, r.scoped]));
    expect(scoped).toMatchObject({
      crmContact: true,
      crmDeal: true,
      crmActivity: true,
      crmActivityRecord: true,
      crmNote: true,
      crmContactTag: false,
      crmActivityRecordTag: false,
      crmDealContact: false,
    });
  });

  it("only contains relationships of enabled modules", () => {
    const minimal = resolveCrmOptions({});
    expect(crmReferencesTo(minimal, CRM_MODELS.company)).toEqual([]);
    expect(crmReferences(minimal).map(key).sort()).toEqual([
      "crmContact.linkedUserId set null",
      "crmContact.ownerUserId set null",
    ]);
  });
});

describe("deriveCrmReferences validation", () => {
  const table = (fields: CrmSchema[string]["fields"]) => ({ fields });
  const ref = (model: string, onDelete: string, required = false) => ({
    type: "string" as const,
    required,
    references: { model, field: "id", onDelete: onDelete as "cascade" },
  });

  it.each([
    [
      "unsupported action",
      { a: table({}), b: table({ aId: ref("a", "restrict") }) },
      /unsupported/,
    ],
    [
      "required set null",
      { a: table({}), b: table({ aId: ref("a", "set null", true) }) },
      /optional/,
    ],
    [
      "nested cascade",
      {
        a: table({}),
        b: table({ aId: ref("a", "cascade") }),
        c: table({ bId: ref("b", "cascade") }),
      },
      /nested cascades/,
    ],
    [
      "cascade from a Better Auth model",
      { a: table({ userId: ref("user", "cascade") }) },
      /never "cascade"/,
    ],
    [
      // Better Auth treats an omitted `required` as required (NOT NULL column).
      "set null without an explicit required: false",
      {
        a: table({}),
        b: table({
          aId: { type: "string", references: { model: "a", field: "id", onDelete: "set null" } },
        }),
      },
      /optional/,
    ],
    [
      "a reference to a field other than id",
      {
        b: table({
          email: {
            type: "string",
            required: false,
            references: { model: "user", field: "email", onDelete: "set null" },
          },
        }),
      },
      /must target "id"/,
    ],
    [
      "a reference to an external model other than user",
      { a: table({ orgId: ref("organization", "set null") }) },
      /not supported/,
    ],
  ])("rejects %s", (_label, schema, message) => {
    expect(() => deriveCrmReferences(schema as CrmSchema)).toThrow(CrmConfigurationError);
    expect(() => deriveCrmReferences(schema as CrmSchema)).toThrow(message);
  });

  it("accepts the plugin's own schema in every module combination", () => {
    for (const companies of [false, true]) {
      for (const tags of [false, true]) {
        const options = resolveCrmOptions({
          companies,
          tags,
          deals: true,
          activities: true,
          notes: true,
          lifecycle: { models: { deal: { stages: ["open"] } } },
        });
        expect(() => crmReferences(options)).not.toThrow();
      }
    }
  });
});
