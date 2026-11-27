import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import {
  CRM_TAGGABLE_TYPES,
  type CrmPage,
  type CrmTag,
  type CrmTagAssignment,
  type CrmTaggableType,
  crm,
} from "../../src";
import { crmClient } from "../../src/client";

const auth = betterAuth({ plugins: [crm({ tags: true })] });
const headers = new Headers();

describe("tag endpoint types", () => {
  it("exist only when tags are enabled with a literal `true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateTag" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmCreateTag" extends keyof typeof auth.api ? true : false
    >().toEqualTypeOf<true>();
    // A non-literal boolean cannot tell; the type keeps the default (absent).
    const flag = Boolean(process.env.TAGS);
    const dynamic = betterAuth({ plugins: [crm({ tags: flag })] });
    expectTypeOf<
      "crmCreateTag" extends keyof typeof dynamic.api ? true : false
    >().toEqualTypeOf<false>();
    // Combined with every other toggle, with and without lifecycle models.
    const all = betterAuth({
      plugins: [
        crm({
          contacts: false,
          companies: true,
          deals: true,
          activities: true,
          tags: true,
          lifecycle: { models: { deal: { stages: ["open", "won"] } } },
        }),
      ],
    });
    for (const key of [
      "crmAssignTag",
      "crmListCompanies",
      "crmCreateActivity",
      "crmMoveDealStage",
    ] as const) {
      expectTypeOf<typeof key extends keyof typeof all.api ? true : false>().toEqualTypeOf<true>();
    }
    expectTypeOf<
      "crmCreateContact" extends keyof typeof all.api ? true : false
    >().toEqualTypeOf<false>();
    const noModels = betterAuth({ plugins: [crm({ companies: true, tags: true })] });
    expectTypeOf<
      "crmListTaggedRecords" extends keyof typeof noModels.api ? true : false
    >().toEqualTypeOf<true>();
    expectTypeOf<
      "crmCreateDeal" extends keyof typeof noModels.api ? true : false
    >().toEqualTypeOf<false>();
  });

  it("types inputs and protects server fields", () => {
    auth.api.crmCreateTag({ body: { name: "VIP", color: "#f00", description: "x" }, headers });
    // @ts-expect-error the scope is resolved server-side
    auth.api.crmCreateTag({ body: { name: "VIP", scopeId: "s" }, headers });
    // @ts-expect-error the slug is derived from the name
    auth.api.crmCreateTag({ body: { name: "VIP", slug: "vip" }, headers });
    auth.api.crmUpdateTag({ body: { tagId: "t", color: null, description: null }, headers });
    auth.api.crmAssignTag({
      body: { tagId: "t", entityType: "activity", entityId: "a" },
      headers,
    });
    // @ts-expect-error notes cannot be tagged
    auth.api.crmAssignTag({ body: { tagId: "t", entityType: "note", entityId: "n" }, headers });
    auth.api.crmListTags({ query: { name: "vip", limit: "10" }, headers });
    auth.api.crmListTaggedRecords({ query: { tagId: "t", entityType: "deal" }, headers });
  });

  it("returns tags and assignments", async () => {
    const tag = await auth.api.crmGetTag({ query: { tagId: "t" }, headers });
    expectTypeOf(tag).toEqualTypeOf<CrmTag>();
    const tags = await auth.api.crmListRecordTags({
      query: { entityType: "contact", entityId: "c" },
      headers,
    });
    expectTypeOf(tags).toEqualTypeOf<CrmPage<CrmTag>>();
    const assignment = await auth.api.crmAssignTag({
      body: { tagId: "t", entityType: "contact", entityId: "c" },
      headers,
    });
    expectTypeOf(assignment).toEqualTypeOf<CrmTagAssignment>();
    expectTypeOf(assignment.entityType).toEqualTypeOf<CrmTaggableType>();
    expectTypeOf(CRM_TAGGABLE_TYPES).toEqualTypeOf<
      readonly ["contact", "company", "deal", "activity"]
    >();
  });

  it("exposes tag endpoints on the client when the server enables them", () => {
    const client = createAuthClient({
      plugins: [crmClient<Record<never, never>, { tags: true }>()],
    });
    expectTypeOf(client.crm.tag.create).toBeFunction();
    expectTypeOf(client.crm.tag.assign).toBeFunction();
    client.crm.tag.assign({ tagId: "t", entityType: "deal", entityId: "d" });
    // @ts-expect-error unknown record type
    client.crm.tag.assign({ tagId: "t", entityType: "user", entityId: "u" });
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<"tag" extends keyof typeof defaults.crm ? true : false>().toEqualTypeOf<false>();
  });
});
