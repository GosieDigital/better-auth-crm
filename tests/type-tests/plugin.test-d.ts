import type { BetterAuthPlugin } from "better-auth";
import { betterAuth } from "better-auth";
import type { BetterAuthClientPlugin } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { type CrmAction, type CrmContact, crm } from "../../src";
import { crmClient } from "../../src/client";

describe("crm() plugin contract", () => {
  it("is a valid Better Auth server and client plugin", () => {
    expectTypeOf(crm()).toExtend<BetterAuthPlugin>();
    expectTypeOf(
      crm({ deals: true, lifecycle: { models: { deal: { stages: ["a", "b"] } } } }),
    ).toExtend<BetterAuthPlugin>();
    expectTypeOf(crmClient()).toExtend<BetterAuthClientPlugin>();
  });

  it("merges CRM error codes into auth.$ERROR_CODES", () => {
    const auth = betterAuth({ plugins: [crm()] });
    expectTypeOf(auth.$ERROR_CODES.INVALID_TRANSITION.code).toEqualTypeOf<"INVALID_TRANSITION">();
  });

  it("contextually types callbacks with and without lifecycle models", () => {
    crm({
      authorize: ({ session, action }) => {
        expectTypeOf(session.user.id).toEqualTypeOf<string>();
        expectTypeOf(action).toEqualTypeOf<CrmAction>();
        return true;
      },
    });
    crm({
      lifecycle: { models: { contact: { stages: ["lead", "customer"] } } },
      authorize: ({ action }) => action === "contact:read",
    });
  });

  it("exposes resource:action strings", () => {
    expectTypeOf<"deal:update">().toExtend<CrmAction>();
    // @ts-expect-error unknown action
    expectTypeOf<"note:explode">().toExtend<CrmAction>();
  });

  it("keeps hand-written entity types aligned with the schema", () => {
    type ContactFields = keyof ReturnType<
      typeof import("../../src/modules/contacts/schema").contactFields
    >;
    // `attributes` is not a column: custom attribute values live in
    // `crmAttributeValue` and are attached by the service (ADR 0033).
    expectTypeOf<ContactFields>().toEqualTypeOf<
      Exclude<keyof CrmContact<"x">, "id" | "attributes">
    >();
  });
});
