import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import {
  type CrmActivity,
  type CrmActivityProperties,
  type CrmEventHandlers,
  crm,
  type TrackActivityInput,
} from "../../src";
import { crmClient } from "../../src/client";

// Typed properties for an application event, as an application would declare them.
declare module "../../src" {
  interface CrmActivityTypeRegistry {
    type_test_invoice_paid: { invoiceId: string; amount: number };
  }
}

const auth = betterAuth({ plugins: [crm({ activities: true })] });

describe("crmTrackActivity types", () => {
  it("exists on auth.api only with a literal `activities: true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmTrackActivity" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmTrackActivity" extends keyof typeof auth.api ? true : false
    >().toEqualTypeOf<true>();
  });

  it("takes a body without headers and returns a timeline entry", async () => {
    const entry = await auth.api.crmTrackActivity({
      body: {
        scopeId: "workspace_1",
        contactId: "contact_1",
        type: "feature_used",
        properties: { feature: "analytics" },
        occurredAt: new Date(),
        actorUserId: "user_1",
      },
    });
    expectTypeOf(entry).toEqualTypeOf<CrmActivity>();
    auth.api.crmTrackActivity({
      body: { dealId: "d", type: "x", occurredAt: "2026-01-01T00:00:00Z" },
    });
    // @ts-expect-error `type` is required
    auth.api.crmTrackActivity({ body: { contactId: "c" } });
    // @ts-expect-error properties must be an object
    auth.api.crmTrackActivity({ body: { contactId: "c", type: "x", properties: "text" } });
  });

  it("types properties through CrmActivityTypeRegistry", () => {
    expectTypeOf<CrmActivityProperties<"type_test_invoice_paid">>().toEqualTypeOf<{
      invoiceId: string;
      amount: number;
    }>();
    const input = {
      companyId: "co_1",
      type: "type_test_invoice_paid",
      properties: { invoiceId: "inv_1", amount: 10 },
    } satisfies TrackActivityInput<"type_test_invoice_paid">;
    auth.api.crmTrackActivity({ body: input });
    const wrong = {
      companyId: "co_1",
      type: "type_test_invoice_paid",
      // @ts-expect-error amount must be a number
      properties: { invoiceId: "inv_1", amount: "10" },
    } satisfies TrackActivityInput<"type_test_invoice_paid">;
    void wrong;
    // Exactly one subject.
    // @ts-expect-error two subjects
    const two: TrackActivityInput = { contactId: "c", dealId: "d", type: "x" };
    void two;
  });

  it("declares the activity.tracked event", () => {
    type Handler = NonNullable<CrmEventHandlers["activity.tracked"]>;
    expectTypeOf<Parameters<Handler>[0]>().toEqualTypeOf<{ activity: CrmActivity }>();
  });

  it("is not exposed on the client", () => {
    const client = createAuthClient({
      plugins: [crmClient<Record<never, never>, { activities: true }>()],
    });
    expectTypeOf(client.crm.activity.create).toBeFunction();
    expectTypeOf<
      "track" extends keyof typeof client.crm.activity ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "trackActivity" extends keyof typeof client ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmTrackActivity" extends keyof typeof client ? true : false
    >().toEqualTypeOf<false>();
  });
});
