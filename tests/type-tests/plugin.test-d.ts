import type { BetterAuthPlugin } from "better-auth";
import { betterAuth } from "better-auth";
import type { BetterAuthClientPlugin } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { type CrmAction, type CrmContact, crm } from "../../src";
import { crmClient } from "../../src/client";

describe("crm() types", () => {
  it("is a valid Better Auth plugin", () => {
    expectTypeOf(crm()).toExtend<BetterAuthPlugin>();
    expectTypeOf(crmClient()).toExtend<BetterAuthClientPlugin>();
  });

  it("infers lifecycle stages from options", () => {
    const plugin = crm({ lifecycle: { stages: ["lead", "customer"] } });
    expectTypeOf(plugin.$Infer.LifecycleStage).toEqualTypeOf<"lead" | "customer">();
    expectTypeOf(plugin.$Infer.Contact.lifecycleStage).toEqualTypeOf<"lead" | "customer">();
  });

  it("falls back to the default stages", () => {
    expectTypeOf(crm().$Infer.LifecycleStage).toEqualTypeOf<
      "new" | "active" | "customer" | "churned"
    >();
  });

  it("only allows configured stages as defaultStage", () => {
    // @ts-expect-error "vip" is not a configured stage
    crm({ lifecycle: { stages: ["lead", "customer"], defaultStage: "vip" } });
  });

  it("contextually types callbacks in options", () => {
    crm({
      lifecycle: { stages: ["lead", "customer"] },
      authorize: ({ session, action }) => {
        expectTypeOf(session.user.id).toEqualTypeOf<string>();
        expectTypeOf(action).toEqualTypeOf<CrmAction>();
        return true;
      },
    });
  });

  it("surfaces $Infer on the Better Auth instance", () => {
    const auth = betterAuth({ plugins: [crm({ lifecycle: { stages: ["lead", "customer"] } })] });
    expectTypeOf<(typeof auth.$Infer)["LifecycleStage"]>().toEqualTypeOf<"lead" | "customer">();
  });

  it("merges CRM error codes into auth.$ERROR_CODES", () => {
    const auth = betterAuth({ plugins: [crm()] });
    expectTypeOf(auth.$ERROR_CODES.INVALID_SUBJECT.code).toEqualTypeOf<"INVALID_SUBJECT">();
  });

  it("exposes resource:action strings", () => {
    expectTypeOf<"note:create">().toExtend<CrmAction>();
    // @ts-expect-error unknown action
    expectTypeOf<"note:explode">().toExtend<CrmAction>();
  });

  it("keeps hand-written entity types aligned with the schema", () => {
    type ContactFields = keyof ReturnType<
      typeof import("../../src/modules/contacts/schema").contactFields
    >;
    expectTypeOf<ContactFields>().toEqualTypeOf<Exclude<keyof CrmContact, "id">>();
  });
});
