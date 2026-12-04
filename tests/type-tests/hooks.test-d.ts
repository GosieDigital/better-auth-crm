import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expectTypeOf, it } from "vitest";
import type {
  CrmActivityRecord,
  CrmAttributeDefinition,
  CrmHookContext,
  CrmHookName,
  CrmHookResource,
  CrmHooks,
  CrmNote,
  CrmSegment,
  CrmTag,
} from "../../src";
import { type CRM_HOOK_NAMES, type CRM_HOOK_RESOURCES, crm } from "../../src";

const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer"] },
    deal: { stages: ["open", { id: "won", outcome: "won" }] },
  },
} as const;

describe("hook types", () => {
  it("names every resource and hook", () => {
    expectTypeOf<CrmHookResource>().toEqualTypeOf<
      "contact" | "company" | "deal" | "activity" | "note" | "tag" | "attribute" | "segment"
    >();
    expectTypeOf<CrmHookName>().toEqualTypeOf<
      | "beforeCreate"
      | "afterCreate"
      | "beforeUpdate"
      | "afterUpdate"
      | "beforeDelete"
      | "afterDelete"
    >();
    expectTypeOf<(typeof CRM_HOOK_NAMES)[number]>().toEqualTypeOf<CrmHookName>();
    expectTypeOf<keyof typeof CRM_HOOK_RESOURCES>().toEqualTypeOf<CrmHookResource>();
  });

  it("infers inputs and records per resource and operation, with stage types", () => {
    crm({
      companies: true,
      deals: true,
      lifecycle,
      hooks: {
        contact: {
          beforeCreate: ({ input, ctx }) => {
            expectTypeOf(input.lifecycleStage).toEqualTypeOf<"lead" | "customer" | undefined>();
            expectTypeOf(input.firstName).toEqualTypeOf<string | undefined>();
            expectTypeOf(ctx).toEqualTypeOf<CrmHookContext<"contact">>();
            expectTypeOf(ctx.resource).toEqualTypeOf<"contact">();
            expectTypeOf(ctx.userId).toEqualTypeOf<string | null>();
            return { ...input, firstName: input.firstName?.trim() };
          },
          afterCreate: ({ contact }) => {
            expectTypeOf(contact.id).toEqualTypeOf<string>();
            expectTypeOf(contact.lifecycleStage).toEqualTypeOf<"lead" | "customer">();
          },
          beforeUpdate: ({ input, contact }) => {
            expectTypeOf(input.lifecycleStage).toEqualTypeOf<"lead" | "customer" | undefined>();
            expectTypeOf(contact.lifecycleStage).toEqualTypeOf<"lead" | "customer">();
            // The id is not part of the input.
            expectTypeOf(input).not.toHaveProperty("contactId");
          },
          afterUpdate: ({ contact, previous, changes }) => {
            expectTypeOf(previous.id).toEqualTypeOf<string>();
            expectTypeOf(contact.id).toEqualTypeOf<string>();
            expectTypeOf(changes).toEqualTypeOf<readonly string[]>();
          },
          beforeDelete: ({ contact }) => {
            expectTypeOf(contact.id).toEqualTypeOf<string>();
          },
          afterDelete: async ({ contact, ctx }) => {
            expectTypeOf(contact.scopeId).toEqualTypeOf<string>();
            expectTypeOf(ctx.operation).toEqualTypeOf<"create" | "update" | "delete">();
          },
        },
        deal: {
          beforeCreate: ({ input }) => {
            expectTypeOf(input.stage).toEqualTypeOf<"open" | "won" | undefined>();
          },
          afterUpdate: ({ deal }) => {
            expectTypeOf(deal.stage).toEqualTypeOf<"open" | "won">();
          },
        },
        company: {
          beforeUpdate: ({ input }) => {
            expectTypeOf(input).not.toHaveProperty("companyId");
            expectTypeOf(input.name).toEqualTypeOf<string | undefined>();
          },
        },
      },
    });
  });

  it("covers activities, notes, tags, attributes and segments", () => {
    crm({
      activities: true,
      notes: true,
      tags: true,
      customAttributes: true,
      segments: true,
      hooks: {
        activity: {
          afterCreate: ({ activity }) => {
            expectTypeOf(activity.id).toEqualTypeOf<CrmActivityRecord["id"]>();
          },
        },
        note: {
          beforeUpdate: ({ input, note }) => {
            expectTypeOf(input).toEqualTypeOf<{ readonly content: string }>();
            expectTypeOf(note.content).toEqualTypeOf<CrmNote["content"]>();
          },
        },
        tag: {
          beforeCreate: ({ input }) => ({ ...input, name: input.name.toUpperCase() }),
          afterDelete: ({ tag }) => {
            expectTypeOf(tag.slug).toEqualTypeOf<CrmTag["slug"]>();
          },
        },
        attribute: {
          // A readonly copy of the input is a valid result (no cast needed).
          beforeCreate: ({ input }) => ({ ...input, options: input.options }),
          afterUpdate: ({ attribute }) => {
            expectTypeOf(attribute.key).toEqualTypeOf<CrmAttributeDefinition["key"]>();
          },
        },
        segment: {
          beforeCreate: ({ input }) => input,
          afterCreate: ({ segment }) => {
            expectTypeOf(segment.entityType).toEqualTypeOf<CrmSegment["entityType"]>();
          },
        },
      },
    });
  });

  it("accepts arrays and async hooks, and hooks that return nothing", () => {
    const hooks: CrmHooks = {
      tag: {
        beforeCreate: [async () => {}, () => undefined, async ({ input }) => ({ ...input })],
        afterCreate: [async () => {}],
      },
    };
    crm({ tags: true, hooks });
  });

  it("rejects invalid configurations", () => {
    crm({
      tags: true,
      hooks: {
        // @ts-expect-error unknown resource
        invoice: {},
      },
    });
    crm({
      tags: true,
      hooks: {
        tag: {
          // @ts-expect-error unknown hook name
          beforeSave: () => undefined,
        },
      },
    });
    crm({
      tags: true,
      hooks: {
        tag: {
          // @ts-expect-error the record is passed as `tag`, not `contact`
          afterCreate: ({ contact }) => contact,
        },
      },
    });
    crm({
      tags: true,
      hooks: {
        tag: {
          // @ts-expect-error the result must be a tag input
          beforeCreate: () => ({ name: 42 }),
        },
      },
    });
    const stages: CrmHooks<typeof lifecycle.models> = {
      contact: {
        // @ts-expect-error not a stage of the contact lifecycle
        beforeCreate: ({ input }) => ({ ...input, lifecycleStage: "churned" }),
      },
    };
    crm({ lifecycle, hooks: stages });
    crm({
      tags: true,
      hooks: {
        tag: {
          beforeDelete: ({ tag }) => {
            // @ts-expect-error records are read-only
            tag.name = "Changed";
          },
        },
      },
    });
    crm({
      tags: true,
      hooks: {
        tag: {
          afterUpdate: ({ changes }) => {
            // @ts-expect-error `changes` is read-only
            changes.push("name");
          },
        },
      },
    });
    crm({
      tags: true,
      hooks: {
        // @ts-expect-error a hook is a function or an array of functions
        tag: { afterCreate: "nope" },
      },
    });
  });

  it("the documented examples type-check", () => {
    const analytics = { track: async (_event: string, _data: object) => {} };
    crm({
      companies: true,
      deals: true,
      tags: true,
      lifecycle,
      hooks: {
        contact: {
          beforeCreate: ({ input }) => ({ ...input, email: input.email?.toLowerCase() }),
          afterCreate: async ({ contact, ctx }) => {
            await analytics.track("contact_created", { id: contact.id, scope: ctx.scopeId });
          },
          beforeUpdate: ({ input, contact }) => {
            expectTypeOf(contact.lifecycleStage).toEqualTypeOf<"lead" | "customer">();
            return input.email === undefined ? undefined : { ...input, email: input.email };
          },
        },
        company: {
          beforeCreate: ({ input }) => ({ ...input, domain: input.domain?.toLowerCase() }),
          beforeUpdate: ({ input }) =>
            input.domain == null ? undefined : { ...input, domain: input.domain.toLowerCase() },
        },
        deal: {
          beforeDelete: ({ deal }) => {
            if (deal.status === "won") {
              throw APIError.from("FORBIDDEN", { code: "DEAL_LOCKED", message: "Won deals stay" });
            }
          },
        },
        tag: {
          beforeCreate: [
            ({ input }) => ({ ...input, name: input.name.trim() }),
            ({ input }) => (input.color ? undefined : { ...input, color: "#6b7280" }),
          ],
        },
      },
    });
  });

  it("keeps the endpoint types of configurations without hooks", async () => {
    const withHooks = betterAuth({
      plugins: [crm({ tags: true, hooks: { tag: { afterCreate: () => {} } } })],
    });
    const without = betterAuth({ plugins: [crm({ tags: true })] });
    const headers = new Headers();
    expectTypeOf(
      await withHooks.api.crmCreateTag({ body: { name: "VIP" }, headers }),
    ).toEqualTypeOf(await without.api.crmCreateTag({ body: { name: "VIP" }, headers }));
  });
});
