import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import type * as z from "zod";
import {
  type CrmAction,
  type CrmAuthorize,
  type CrmEntityRef,
  type CrmListConstraint,
  type CrmOrganizationMember,
  type CrmPage,
  type CrmScopeOptions,
  type CrmScopeUserContext,
  type CrmUserReferenceKind,
  crm,
  crmOrganizationScope,
} from "../../src";
import type { paginationSchema } from "../../src/validation/primitives";
import { crmAccessProbe } from "../helpers/access-probe";

describe("CRM API foundation types", () => {
  it("exposes list actions alongside read actions", () => {
    expectTypeOf<
      "contact:list" | "company:list" | "deal:list" | "activity:list" | "note:list" | "tag:list"
    >().toExtend<CrmAction>();
    // @ts-expect-error there is no note:assign (notes have an author, not an owner)
    expectTypeOf<"note:assign">().toExtend<CrmAction>();
  });

  it("lets policies return booleans or a list constraint", () => {
    const policy: CrmAuthorize = ({ action, session }) =>
      action === "deal:list" ? { where: { ownerUserId: session.user.id, id: ["a", "b"] } } : true;
    crm({ authorize: policy });
    crm({ authorize: async () => false });
    expectTypeOf<{ where: { ownerUserId: string } }>().toExtend<CrmListConstraint>();
    // @ts-expect-error constraint values are strings or string lists
    const numeric: CrmListConstraint = { where: { ownerUserId: 1 } };
    // @ts-expect-error a policy cannot answer with arbitrary objects
    const arbitrary: CrmAuthorize = () => ({ allow: true });
    void numeric;
    void arbitrary;
  });

  it("gives policies the scope, record, target user and membership lookup", () => {
    crm({
      authorize: async ({ scope, entity, targetUserId, getOrganizationMember }) => {
        expectTypeOf(scope).toEqualTypeOf<string>();
        expectTypeOf(entity).toEqualTypeOf<CrmEntityRef | undefined>();
        expectTypeOf(targetUserId).toEqualTypeOf<string | null | undefined>();
        expectTypeOf<CrmEntityRef["linkedUserId"]>().toEqualTypeOf<string | null | undefined>();
        expectTypeOf(
          getOrganizationMember,
        ).returns.resolves.toEqualTypeOf<CrmOrganizationMember | null>();
        return false;
      },
    });
  });

  it("accepts application-defined and organization-based scope resolvers", () => {
    crm({ scope: crmOrganizationScope() });
    crm({ scope: { resolve: ({ headers }) => headers?.get("x-workspace") ?? null } });
    expectTypeOf<CrmScopeOptions["resolve"]>().returns.toEqualTypeOf<
      string | null | undefined | Promise<string | null | undefined>
    >();
    expectTypeOf<"contact:link" | "contact:assign">().toExtend<CrmAction>();
  });

  it("keeps pagination input typed for HTTP query strings and JSON", () => {
    expectTypeOf<z.input<typeof paginationSchema>>().toEqualTypeOf<{
      limit?: number | string | undefined;
      cursor?: string | undefined;
    }>();
    expectTypeOf<z.output<typeof paginationSchema>["limit"]>().toEqualTypeOf<number | undefined>();
  });

  it("preserves endpoint inference for list endpoints built on the foundation", () => {
    const options = {
      contacts: true,
      companies: true,
      deals: true,
      lifecycle: { models: { deal: { stages: ["a"] } } },
    } as const;
    const auth = betterAuth({ plugins: [crm(options), crmAccessProbe(options)] });
    async () => {
      const headers = new Headers();
      const page = await auth.api.probeListDeals({ query: { limit: "5" }, headers });
      expectTypeOf(page).toExtend<CrmPage<unknown>>();
      expectTypeOf(page.nextCursor).toEqualTypeOf<string | null>();
      await auth.api.probeListDeals({ query: { limit: 5, cursor: "c" }, headers });
      // @ts-expect-error limit must be a number or a decimal string
      await auth.api.probeListDeals({ query: { limit: true }, headers });
    };
  });
});

describe("scope membership contract (ADR 0026)", () => {
  it("lets custom scopes implement isUserInScope", () => {
    const scope: CrmScopeOptions = {
      resolve: () => "t-1",
      isUserInScope: async ({ userId, scopeId, reference, adapter }) => {
        expectTypeOf(userId).toEqualTypeOf<string>();
        expectTypeOf(scopeId).toEqualTypeOf<string>();
        expectTypeOf(reference).toEqualTypeOf<CrmUserReferenceKind>();
        expectTypeOf(reference).toEqualTypeOf<"owner" | "linkedUser">();
        expectTypeOf(adapter.findOne).toBeFunction();
        return (await adapter.count({ model: "member" })) > 0;
      },
    };
    crm({ scope });
    crm({ scope: { resolve: () => "t", isUserInScope: () => false } });
    expectTypeOf<CrmScopeUserContext>().toHaveProperty("reference");
  });

  it("is optional, must answer a boolean and is implemented by crmOrganizationScope()", () => {
    crm({ scope: { resolve: () => "t" } });
    // @ts-expect-error membership must be answered with a boolean
    crm({ scope: { resolve: () => "t", isUserInScope: () => "yes" } });
    expectTypeOf(crmOrganizationScope().isUserInScope).toEqualTypeOf<
      CrmScopeOptions["isUserInScope"]
    >();
  });
});
