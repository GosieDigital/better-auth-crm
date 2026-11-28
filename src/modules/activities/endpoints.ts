import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  createActivity,
  deleteActivity,
  getActivity,
  listActivities,
  updateActivity,
} from "./service";
import { listTimeline } from "./timeline";
import type { CrmActivity, CrmActivityRecord } from "./types";
import {
  createActivityInputSchema,
  deleteActivityInputSchema,
  getActivityInputSchema,
  listActivitiesInputSchema,
  listTimelineInputSchema,
  updateActivityInputSchema,
} from "./validation";

/**
 * Activity record endpoints and the timeline read endpoint — **HTTP**
 * (session + server-resolved CRM scope + `authorize` policy), also callable
 * from server code through `auth.api.*` with the caller's `headers`.
 * Registered only with `activities: true`.
 * Handlers are thin: validated input → `crmSessionAccess` → service. The
 * schemas do not depend on configuration, so no type assertions are needed.
 */
export function createActivityEndpoints(options: ResolvedCrmOptions) {
  return {
    crmCreateActivity: createAuthEndpoint(
      crmPath("/activity/create"),
      { method: "POST", body: createActivityInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmActivityRecord> =>
        createActivity(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmGetActivity: createAuthEndpoint(
      crmPath("/activity/get"),
      { method: "GET", query: getActivityInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmActivityRecord> =>
        getActivity(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListActivities: createAuthEndpoint(
      crmPath("/activity/list"),
      { method: "GET", query: listActivitiesInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmActivityRecord>> =>
        listActivities(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmUpdateActivity: createAuthEndpoint(
      crmPath("/activity/update"),
      { method: "POST", body: updateActivityInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmActivityRecord> =>
        updateActivity(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmDeleteActivity: createAuthEndpoint(
      crmPath("/activity/delete"),
      { method: "POST", body: deleteActivityInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteActivity(await crmSessionAccess(ctx, options), ctx.body),
    ),
    // Timeline entries (`crmActivity`) of one contact, company or deal.
    crmListTimeline: createAuthEndpoint(
      crmPath("/timeline/list"),
      { method: "GET", query: listTimelineInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmActivity>> =>
        listTimeline(await crmSessionAccess(ctx, options), ctx.query),
    ),
  };
}

export type CrmActivityEndpoints = ReturnType<typeof createActivityEndpoints>;
