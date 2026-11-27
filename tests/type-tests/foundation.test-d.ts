import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import type * as z from "zod";
import {
  type CrmAction,
  type CrmEntityRef,
  type CrmOrganizationMember,
  type CrmPage,
  type CrmSubjectRef,
  crm,
} from "../../src";
import type { paginationSchema } from "../../src/validation/primitives";
import { crmAccessProbe } from "../helpers/access-probe";

describe("CRM API foundation types", () => {
  it("exposes list actions alongside read actions", () => {
    expectTypeOf<"contact:list" | "account:list" | "deal:list">().toExtend<CrmAction>();
    // @ts-expect-error notes are listed through their subject, there is no note:list
    expectTypeOf<"note:list">().toExtend<CrmAction>();
  });

  it("gives policies the record, tenant and membership lookup", () => {
    crm({
      authorize: async ({ subject, entity, getOrganizationMember }) => {
        expectTypeOf(subject).toEqualTypeOf<CrmSubjectRef | undefined>();
        expectTypeOf(entity).toEqualTypeOf<CrmEntityRef | undefined>();
        expectTypeOf(
          getOrganizationMember,
        ).returns.resolves.toEqualTypeOf<CrmOrganizationMember | null>();
        return false;
      },
    });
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
      accounts: true,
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
