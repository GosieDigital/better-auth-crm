import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import {
  CRM_ACTIVITY_RECORD_TYPES,
  CRM_TASK_STATUSES,
  type CrmActivity,
  type CrmActivityRecord,
  type CrmActivityRecordType,
  type CrmPage,
  type CrmTaskStatus,
  crm,
  type ListTimelineInput,
} from "../../src";
import { crmClient } from "../../src/client";

const auth = betterAuth({ plugins: [crm({ activities: true })] });
const headers = new Headers();

describe("activity endpoint types", () => {
  it("exist only when activities are enabled with a literal `true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateActivity" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmCreateActivity" extends keyof typeof auth.api ? true : false
    >().toEqualTypeOf<true>();
    // Combined with the other literal toggles.
    const all = betterAuth({
      plugins: [crm({ contacts: false, companies: true, activities: true })],
    });
    expectTypeOf<
      "crmListActivities" extends keyof typeof all.api ? true : false
    >().toEqualTypeOf<true>();
    expectTypeOf<
      "crmListCompanies" extends keyof typeof all.api ? true : false
    >().toEqualTypeOf<true>();
    expectTypeOf<
      "crmCreateContact" extends keyof typeof all.api ? true : false
    >().toEqualTypeOf<false>();
    const withModels = betterAuth({
      plugins: [
        crm({
          deals: true,
          activities: true,
          lifecycle: { models: { deal: { stages: ["open", "won"] } } },
        }),
      ],
    });
    expectTypeOf<
      "crmUpdateActivity" extends keyof typeof withModels.api ? true : false
    >().toEqualTypeOf<true>();
    expectTypeOf<
      "crmCreateDeal" extends keyof typeof withModels.api ? true : false
    >().toEqualTypeOf<true>();
  });

  it("types inputs and protects server fields", () => {
    auth.api.crmCreateActivity({
      body: { type: "task", title: "Follow up", dueAt: "2026-12-01T09:00:00Z", contactId: "c" },
      headers,
    });
    auth.api.crmCreateActivity({
      body: { type: "call", title: "x", occurredAt: new Date() },
      headers,
    });
    // @ts-expect-error unknown activity type
    auth.api.crmCreateActivity({ body: { type: "lunch", title: "x" }, headers });
    // @ts-expect-error unknown task status
    auth.api.crmCreateActivity({ body: { type: "task", title: "x", status: "done" }, headers });
    // @ts-expect-error the scope is resolved server-side
    auth.api.crmCreateActivity({ body: { type: "call", title: "x", scopeId: "s" }, headers });
    // @ts-expect-error completion time is server-managed
    auth.api.crmUpdateActivity({ body: { activityId: "a", completedAt: new Date() }, headers });
    // @ts-expect-error the type cannot change
    auth.api.crmUpdateActivity({ body: { activityId: "a", type: "call" }, headers });
    auth.api.crmUpdateActivity({
      body: {
        activityId: "a",
        status: "completed",
        dueAt: null,
        contactId: null,
        ownerUserId: null,
      },
      headers,
    });
    auth.api.crmListActivities({
      query: {
        type: "task",
        status: "open",
        sortBy: "occurredAt",
        sortDirection: "asc",
        limit: "10",
      },
      headers,
    });
    // @ts-expect-error only createdAt and occurredAt are sortable
    auth.api.crmListActivities({ query: { sortBy: "dueAt" }, headers });
  });

  it("returns activity records", async () => {
    const activity = await auth.api.crmGetActivity({ query: { activityId: "a" }, headers });
    expectTypeOf(activity).toEqualTypeOf<CrmActivityRecord>();
    expectTypeOf(activity.type).toEqualTypeOf<CrmActivityRecordType>();
    expectTypeOf(activity.status).toEqualTypeOf<CrmTaskStatus | null | undefined>();
    const page = await auth.api.crmListActivities({ query: {}, headers });
    expectTypeOf(page).toEqualTypeOf<CrmPage<CrmActivityRecord>>();
    expectTypeOf(CRM_ACTIVITY_RECORD_TYPES).toEqualTypeOf<
      readonly ["call", "meeting", "email", "task"]
    >();
    expectTypeOf(CRM_TASK_STATUSES).toEqualTypeOf<readonly ["open", "completed", "cancelled"]>();
  });

  it("exposes activity endpoints on the client when the server enables them", () => {
    const client = createAuthClient({
      plugins: [crmClient<Record<never, never>, { activities: true }>()],
    });
    expectTypeOf(client.crm.activity.create).toBeFunction();
    expectTypeOf(client.crm.activity.list).toBeFunction();
    expectTypeOf(client.crm.timeline.list).toBeFunction();
    client.crm.timeline.list({ query: { dealId: "d", type: "crm.deal.won", limit: 10 } });
    client.crm.activity.create({ type: "meeting", title: "Kick-off" });
    // @ts-expect-error unknown activity type
    client.crm.activity.create({ type: "lunch", title: "x" });
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<
      "activity" extends keyof typeof defaults.crm ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "timeline" extends keyof typeof defaults.crm ? true : false
    >().toEqualTypeOf<false>();
  });
});

describe("timeline endpoint types", () => {
  it("exists only when activities are enabled with a literal `true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmListTimeline" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "crmListTimeline" extends keyof typeof auth.api ? true : false
    >().toEqualTypeOf<true>();
  });

  it("types the query and returns pages of timeline entries", async () => {
    const page = await auth.api.crmListTimeline({
      query: { contactId: "c", type: "crm.contact.updated", limit: "10", cursor: "x" },
      headers,
    });
    expectTypeOf(page).toEqualTypeOf<CrmPage<CrmActivity>>();
    expectTypeOf(page.items[0]?.occurredAt).toEqualTypeOf<Date | undefined>();
    // @ts-expect-error the scope is resolved server-side
    auth.api.crmListTimeline({ query: { contactId: "c", scopeId: "s" }, headers });
    // @ts-expect-error limit must be a number or a numeric string
    auth.api.crmListTimeline({ query: { contactId: "c", limit: true }, headers });
  });

  it("documents exactly one subject in ListTimelineInput", () => {
    expectTypeOf<{ contactId: "c" }>().toMatchTypeOf<ListTimelineInput>();
    expectTypeOf<{ dealId: "d"; type: "x"; limit: 5 }>().toMatchTypeOf<ListTimelineInput>();
    expectTypeOf<{ type: "x" }>().not.toMatchTypeOf<ListTimelineInput>();
    expectTypeOf<{ contactId: "c"; dealId: "d" }>().not.toMatchTypeOf<ListTimelineInput>();
  });
});
