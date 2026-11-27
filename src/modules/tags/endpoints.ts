import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  assignTag,
  createTag,
  deleteTag,
  getTag,
  listRecordTags,
  listTaggedRecords,
  listTags,
  unassignTag,
  updateTag,
} from "./service";
import type { CrmTag, CrmTagAssignment } from "./types";
import {
  createTagInputSchema,
  deleteTagInputSchema,
  getTagInputSchema,
  listRecordTagsInputSchema,
  listTaggedRecordsInputSchema,
  listTagsInputSchema,
  tagAssignmentInputSchema,
  updateTagInputSchema,
} from "./validation";

/**
 * Tag endpoints — **HTTP** (session + server-resolved CRM scope + `authorize`
 * policy), also callable from server code through `auth.api.*` with the
 * caller's `headers`. Registered only with `tags: true`. Handlers are thin:
 * validated input → `crmSessionAccess` → service.
 */
export function createTagEndpoints(options: ResolvedCrmOptions) {
  return {
    crmCreateTag: createAuthEndpoint(
      crmPath("/tag/create"),
      { method: "POST", body: createTagInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmTag> => createTag(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmGetTag: createAuthEndpoint(
      crmPath("/tag/get"),
      { method: "GET", query: getTagInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmTag> => getTag(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListTags: createAuthEndpoint(
      crmPath("/tag/list"),
      { method: "GET", query: listTagsInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmTag>> =>
        listTags(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmUpdateTag: createAuthEndpoint(
      crmPath("/tag/update"),
      { method: "POST", body: updateTagInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmTag> => updateTag(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmDeleteTag: createAuthEndpoint(
      crmPath("/tag/delete"),
      { method: "POST", body: deleteTagInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteTag(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmAssignTag: createAuthEndpoint(
      crmPath("/tag/assign"),
      { method: "POST", body: tagAssignmentInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmTagAssignment> =>
        assignTag(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmUnassignTag: createAuthEndpoint(
      crmPath("/tag/unassign"),
      { method: "POST", body: tagAssignmentInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        unassignTag(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmListRecordTags: createAuthEndpoint(
      crmPath("/tag/record-tags"),
      { method: "GET", query: listRecordTagsInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmTag>> =>
        listRecordTags(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListTaggedRecords: createAuthEndpoint(
      crmPath("/tag/records"),
      { method: "GET", query: listTaggedRecordsInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmTagAssignment>> =>
        listTaggedRecords(await crmSessionAccess(ctx, options), ctx.query),
    ),
  };
}

export type CrmTagEndpoints = ReturnType<typeof createTagEndpoints>;
