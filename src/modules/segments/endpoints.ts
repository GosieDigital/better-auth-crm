import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import type { CrmCompany } from "../companies/types";
import type { CrmContact } from "../contacts/types";
import type { CrmDeal } from "../deals/types";
import {
  createSegment,
  deleteSegment,
  getSegment,
  listSegmentMembers,
  listSegments,
  updateSegment,
} from "./service";
import type { CrmSegment, CrmSegmentEntity } from "./types";
import {
  createSegmentInputSchema,
  deleteSegmentInputSchema,
  getSegmentInputSchema,
  listSegmentMembersInputSchema,
  listSegmentsInputSchema,
  updateSegmentInputSchema,
} from "./validation";

/** A page of a segment's members, with the record type they have. */
export type CrmSegmentMembersPage = CrmPage<CrmContact | CrmCompany | CrmDeal> & {
  entityType: CrmSegmentEntity;
};

/**
 * Segment endpoints (ADR 0033) — HTTP (session + server-resolved CRM scope +
 * `authorize` policy), also callable from server code through `auth.api.*`.
 * Registered only with `segments: true`.
 */
export function createSegmentEndpoints(options: ResolvedCrmOptions) {
  return {
    crmCreateSegment: createAuthEndpoint(
      crmPath("/segment/create"),
      { method: "POST", body: createSegmentInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmSegment> =>
        createSegment(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmGetSegment: createAuthEndpoint(
      crmPath("/segment/get"),
      { method: "GET", query: getSegmentInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmSegment> =>
        getSegment(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListSegments: createAuthEndpoint(
      crmPath("/segment/list"),
      { method: "GET", query: listSegmentsInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmSegment>> =>
        listSegments(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmUpdateSegment: createAuthEndpoint(
      crmPath("/segment/update"),
      { method: "POST", body: updateSegmentInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmSegment> =>
        updateSegment(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmDeleteSegment: createAuthEndpoint(
      crmPath("/segment/delete"),
      { method: "POST", body: deleteSegmentInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteSegment(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmListSegmentMembers: createAuthEndpoint(
      crmPath("/segment/members"),
      { method: "POST", body: listSegmentMembersInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmSegmentMembersPage> => {
        const page = await listSegmentMembers(await crmSessionAccess(ctx, options), ctx.body);
        return page as unknown as CrmSegmentMembersPage;
      },
    ),
  };
}

export type CrmSegmentEndpoints = ReturnType<typeof createSegmentEndpoints>;
