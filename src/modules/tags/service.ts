import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  assertCrmRecordInScope,
  assertCrmReference,
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmScopeWhere,
  findCrmRecord,
  findCrmRelatedPage,
  findCrmScopedPage,
} from "../../core/access";
import { assertCrmRecordUnchanged, updateCrmRecordIf } from "../../core/compare-and-set";
import { CRM_ERROR_CODES } from "../../core/errors";
import { crmEventWriter } from "../../core/event-writer";
import {
  crmBeforeCreate,
  crmBeforeDelete,
  crmBeforeUpdate,
  crmHookGuard,
  runCrmAfterHooks,
  runCrmVetoHooks,
} from "../../core/hooks";
import type { CrmPage } from "../../core/listing";
import type { CrmModuleId } from "../../core/module";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import type { CrmAction } from "../../permissions/statements";
import type { CrmTag, CrmTagAssignment, CrmTaggableType } from "./types";
import { createTagInputSchema, crmTagSlug, updateTagInputSchema } from "./validation";

/**
 * Tag business logic (ADR 0024, docs/architecture/tags.md). Every function
 * takes a `CrmAccess` (session + server-resolved scope), so authorization and
 * scope isolation go through `core/access.ts`.
 *
 * - Tags are shared by the scope, never owned by a user. A tag's identity in
 *   its scope is `slug`, the normalized name; a duplicate is
 *   `409 DUPLICATE_TAG`.
 * - Assignments live in one join table per record type. Adding a tag needs
 *   `tag:assign` on the tag and `<entity>:update` on a record of the same
 *   scope; both are re-checked inside the write transaction. Assigning twice
 *   is a no-op that returns the existing assignment.
 * - Deleting a tag or a tagged record removes its assignments through the
 *   relationship engine (`cascade`), never the other side.
 * - Uniqueness of slugs and assignments is checked in the write transaction
 *   and, on Better Auth ≥ 1.7, also enforced by compound unique indexes. A
 *   write that loses to a concurrent duplicate re-reads the winner instead of
 *   failing with a database error.
 */

/** How each taggable record type is stored and authorized. */
const TARGETS: Record<
  CrmTaggableType,
  {
    model: string;
    field: string;
    module: CrmModuleId;
    read: CrmAction;
    update: CrmAction;
  }
> = {
  contact: {
    model: CRM_MODELS.contactTag,
    field: "contactId",
    module: "contacts",
    read: "contact:read",
    update: "contact:update",
  },
  company: {
    model: CRM_MODELS.companyTag,
    field: "companyId",
    module: "companies",
    read: "company:read",
    update: "company:update",
  },
  deal: {
    model: CRM_MODELS.dealTag,
    field: "dealId",
    module: "deals",
    read: "deal:read",
    update: "deal:update",
  },
  activity: {
    model: CRM_MODELS.activityRecordTag,
    field: "activityId",
    module: "activities",
    read: "activity:read",
    update: "activity:update",
  },
};

type JoinRow = { id: string; tagId: string; createdAt: Date } & Record<string, unknown>;

function toAssignment(entityType: CrmTaggableType, row: JoinRow): CrmTagAssignment {
  return {
    id: row.id,
    tagId: row.tagId,
    entityType,
    entityId: row[TARGETS[entityType].field] as string,
    createdAt: row.createdAt,
  };
}

function assignmentWhere(entityType: CrmTaggableType, tagId: string, entityId: string): Where[] {
  return [
    { field: TARGETS[entityType].field, value: entityId },
    { field: "tagId", value: tagId },
  ];
}

/** `409 DUPLICATE_TAG` if another tag of the scope already has `slug`. */
async function assertSlugFree(
  adapter: Pick<DBTransactionAdapter, "findOne">,
  access: CrmAccess,
  slug: string,
  exceptId?: string,
): Promise<void> {
  const existing = await adapter.findOne<{ id: string }>({
    model: CRM_MODELS.tag,
    where: [{ field: "slug", value: slug }, ...crmScopeWhere(access)],
  });
  if (existing && existing.id !== exceptId) {
    throw APIError.from("CONFLICT", CRM_ERROR_CODES.DUPLICATE_TAG);
  }
}

/**
 * Runs a write that may lose a race against a concurrent write. Errors
 * raised by the CRM (`APIError`) pass through. Any other error (e.g. a unique
 * index violation on Better Auth ≥ 1.7, or a foreign-key violation after a
 * concurrent delete) is handed to `onDuplicate()`, which runs outside the
 * failed transaction: it returns the winner's result, throws the CRM error
 * that explains the failure, or returns `undefined` to rethrow the original.
 */
async function guardDuplicate<T>(
  write: () => Promise<T>,
  onDuplicate: () => Promise<T | undefined>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof APIError) throw error;
    const resolved = await onDuplicate();
    if (resolved === undefined) throw error;
    return resolved;
  }
}

async function slugTaken(access: CrmAccess, slug: string, exceptId?: string): Promise<boolean> {
  const existing = await access.adapter.findOne<{ id: string }>({
    model: CRM_MODELS.tag,
    where: [{ field: "slug", value: slug }, ...crmScopeWhere(access)],
  });
  return !!existing && existing.id !== exceptId;
}

const duplicateTag = () => APIError.from("CONFLICT", CRM_ERROR_CODES.DUPLICATE_TAG);

/** Creates a tag in the access's scope. Needs `tag:create`. */
export async function createTag(
  access: CrmAccess,
  data: { name: string; color?: string | undefined; description?: string | undefined },
): Promise<CrmTag> {
  await authorizeCrmAction(access, { action: "tag:create" });
  data = await crmBeforeCreate(access, "tag", data, createTagInputSchema);
  const slug = crmTagSlug(data.name);
  const events = crmEventWriter(access);
  const tag = await guardDuplicate(
    () =>
      events.transaction(async (trx) => {
        await assertSlugFree(trx, access, slug);
        const tag = await trx.create<Record<string, unknown>, CrmTag>({
          model: CRM_MODELS.tag,
          data: {
            scopeId: access.scopeId,
            name: data.name,
            slug,
            color: data.color ?? null,
            description: data.description ?? null,
          },
        });
        await events.record(trx, "tag.created", { tag });
        return tag;
      }),
    async () => {
      if (await slugTaken(access, slug)) throw duplicateTag();
      return undefined;
    },
  );
  await runCrmAfterHooks(access, "tag", "afterCreate", { tag });
  await events.emit();
  return tag;
}

/** By id within the scope. Missing, out-of-scope and denied → `TAG_NOT_FOUND`. */
export async function getTag(access: CrmAccess, data: { tagId: string }): Promise<CrmTag> {
  return findCrmRecord(access, { type: "tag", id: data.tagId, action: "tag:read" });
}

/**
 * Lists the scope's tags by slug (alphabetical, case-insensitive). `name`
 * matches the normalized name exactly (a lookup by name). Needs `tag:list`
 * (with the policy's list constraint) and `tag:read` on every returned tag
 * (ADR 0025).
 */
export async function listTags(
  access: CrmAccess,
  data: { name?: string | undefined; limit?: number | undefined; cursor?: string | undefined },
): Promise<CrmPage<CrmTag>> {
  const grant = await authorizeCrmList(access, "tag");
  return findCrmScopedPage(access, grant, {
    filters: { slug: data.name === undefined ? undefined : crmTagSlug(data.name) },
    sortBy: { field: "slug", direction: "asc", type: "string" },
    limit: data.limit,
    cursor: data.cursor,
  });
}

/**
 * Renames or edits a tag. Needs `tag:update`. A rename recomputes the slug;
 * a name taken by another tag of the scope is `409 DUPLICATE_TAG`. Changing
 * only the case or spacing of a name keeps the slug.
 */
export async function updateTag(
  access: CrmAccess,
  data: {
    tagId: string;
    name?: string | undefined;
    color?: string | null | undefined;
    description?: string | null | undefined;
  },
): Promise<CrmTag> {
  const current = await findCrmRecord(access, {
    type: "tag",
    id: data.tagId,
    action: "tag:update",
  });
  data = await crmBeforeUpdate(access, "tag", current, data, "tagId", updateTagInputSchema);
  const expected = crmHookGuard(access, "tag", "beforeUpdate", current);
  const update: Record<string, unknown> = {};
  for (const field of ["name", "color", "description"] as const) {
    const value = data[field];
    if (value !== undefined && value !== (current[field] ?? null)) update[field] = value;
  }
  const slug = data.name === undefined ? current.slug : crmTagSlug(data.name);
  if (slug !== current.slug) update.slug = slug;
  const changes = Object.keys(update).filter((field) => field !== "slug");
  if (changes.length === 0) return current; // idempotent no-op

  const byId: Where[] = [{ field: "id", value: current.id }, ...crmScopeWhere(access)];
  const events = crmEventWriter(access);
  const updated = await guardDuplicate(
    () =>
      events.transaction(async (trx) => {
        if (update.slug !== undefined) await assertSlugFree(trx, access, slug, current.id);
        const tag = await updateCrmRecordIf<CrmTag>(trx, {
          model: CRM_MODELS.tag,
          where: byId,
          update,
          expected,
          loaded: current,
          notFound: CRM_ERROR_CODES.TAG_NOT_FOUND,
        });
        await events.record(trx, "tag.updated", { tag, changes });
        return tag;
      }),
    async () => {
      if (update.slug !== undefined && (await slugTaken(access, slug, current.id))) {
        throw duplicateTag();
      }
      return undefined;
    },
  );
  await runCrmAfterHooks(access, "tag", "afterUpdate", {
    tag: updated,
    previous: current,
    changes,
  });
  await events.emit();
  return updated;
}

/**
 * Deletes a tag and, in the same transaction, all of its assignments (the
 * join tables' declared `cascade`, applied by the relationship engine).
 * Tagged records are untouched. Needs `tag:delete`.
 */
export async function deleteTag(
  access: CrmAccess,
  data: { tagId: string },
): Promise<{ success: true }> {
  const tag = await findCrmRecord(access, { type: "tag", id: data.tagId, action: "tag:delete" });
  await crmBeforeDelete(access, "tag", tag);
  const expected = crmHookGuard(access, "tag", "beforeDelete", tag);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.tag,
      where: [{ field: "id", value: tag.id }, ...crmScopeWhere(access)],
      expected,
      notFound: CRM_ERROR_CODES.TAG_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.tag,
      id: tag.id,
      scopeId: tag.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.tag,
      where: [{ field: "id", value: tag.id }, ...crmScopeWhere(access)],
    });
    await events.record(trx, "tag.deleted", { tagId: tag.id, scopeId: tag.scopeId });
  });
  await runCrmAfterHooks(access, "tag", "afterDelete", { tag });
  await events.emit();
  return { success: true };
}

/**
 * Loads the tag (`tag:assign`, else `404 TAG_NOT_FOUND`) and validates the
 * record: same scope, its module enabled and `<entity>:update` allowed, else
 * `400 INVALID_REFERENCE`.
 */
async function loadAssignment(
  access: CrmAccess,
  data: { tagId: string; entityType: CrmTaggableType; entityId: string },
): Promise<CrmTag> {
  const tag = await findCrmRecord(access, { type: "tag", id: data.tagId, action: "tag:assign" });
  await assertCrmReference(access, {
    type: data.entityType,
    id: data.entityId,
    action: TARGETS[data.entityType].update,
  });
  return tag;
}

/**
 * Adds a tag to a record. Needs `tag:assign` on the tag and `<entity>:update`
 * on the record. Both are re-checked inside the write (concurrent deletes).
 * Idempotent: if the record already has the tag, the existing assignment is
 * returned and no event is emitted.
 */
export async function assignTag(
  access: CrmAccess,
  data: { tagId: string; entityType: CrmTaggableType; entityId: string },
): Promise<CrmTagAssignment> {
  const tag = await loadAssignment(access, data);
  const target = TARGETS[data.entityType];
  const where = assignmentWhere(data.entityType, tag.id, data.entityId);
  const subject = { tag, entityType: data.entityType, entityId: data.entityId };
  await runCrmVetoHooks(access, "tag", "beforeAssign", subject);
  const events = crmEventWriter(access);
  const result = await guardDuplicate(
    () =>
      events.transaction(async (trx) => {
        await assertCrmRecordInScope(trx, access, { type: "tag", id: tag.id });
        await assertCrmRecordInScope(trx, access, { type: data.entityType, id: data.entityId });
        const existing = await trx.findOne<JoinRow>({ model: target.model, where });
        if (existing) return { row: existing, created: false };
        const row = await trx.create<Record<string, unknown>, JoinRow>({
          model: target.model,
          data: { [target.field]: data.entityId, tagId: tag.id },
        });
        await events.record(trx, "tag.assigned", {
          tag,
          entityType: data.entityType,
          entityId: data.entityId,
        });
        return { row, created: true };
      }),
    async () => {
      const row = await access.adapter.findOne<JoinRow>({ model: target.model, where });
      if (row) return { row, created: false };
      // No duplicate: the insert may have hit a foreign key because the tag
      // or the record was deleted concurrently → `400 INVALID_REFERENCE`.
      await assertCrmRecordInScope(access.adapter, access, { type: "tag", id: tag.id });
      await assertCrmRecordInScope(access.adapter, access, {
        type: data.entityType,
        id: data.entityId,
      });
      return undefined;
    },
  );
  const assignment = toAssignment(data.entityType, result.row);
  if (result.created) {
    await runCrmAfterHooks(access, "tag", "afterAssign", { ...subject, assignment });
  }
  await events.emit();
  return assignment;
}

/**
 * Removes a tag from a record. Same permissions as `assignTag`. The tag and
 * the record are kept. Removing a tag the record does not have is a no-op.
 */
export async function unassignTag(
  access: CrmAccess,
  data: { tagId: string; entityType: CrmTaggableType; entityId: string },
): Promise<{ success: true }> {
  const tag = await loadAssignment(access, data);
  const target = TARGETS[data.entityType];
  const where = assignmentWhere(data.entityType, tag.id, data.entityId);
  const subject = { tag, entityType: data.entityType, entityId: data.entityId };
  await runCrmVetoHooks(access, "tag", "beforeUnassign", subject);
  const events = crmEventWriter(access);
  const removed = await events.transaction(async (trx) => {
    const existing = await trx.findOne<{ id: string }>({ model: target.model, where });
    if (!existing) return false;
    await trx.deleteMany({ model: target.model, where });
    await events.record(trx, "tag.unassigned", {
      tag,
      entityType: data.entityType,
      entityId: data.entityId,
    });
    return true;
  });
  if (removed) await runCrmAfterHooks(access, "tag", "afterUnassign", subject);
  await events.emit();
  return { success: true };
}

/**
 * The tags of one record, in the order they were added. Needs `tag:list`
 * (authorized first; its list constraint applies to the tags) and
 * `<entity>:read` on the record (else `404 <ENTITY>_NOT_FOUND`); every
 * listed tag must pass `tag:read` (ADR 0025).
 */
export async function listRecordTags(
  access: CrmAccess,
  data: {
    entityType: CrmTaggableType;
    entityId: string;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<CrmTag>> {
  const grant = await authorizeCrmList(access, "tag");
  const target = TARGETS[data.entityType];
  const record = await findCrmRecord(access, {
    type: data.entityType,
    id: data.entityId,
    action: target.read,
  });
  const page = await findCrmRelatedPage<"tag", JoinRow>(access, grant, {
    model: target.model,
    where: [{ field: target.field, value: record.id }],
    targetField: "tagId",
    limit: data.limit,
    cursor: data.cursor,
  });
  return { items: page.items.map((item) => item.record), nextCursor: page.nextCursor };
}

/**
 * The records of one type that carry a tag, oldest assignment first, as
 * assignments (record ids). Needs `<entity>:list` (authorized first, like
 * the record type's own list endpoint; its list constraint applies to the
 * tagged records) and `tag:read` on the tag (else `404 TAG_NOT_FOUND`);
 * every listed record must pass `<entity>:read` (ADR 0025). A record type
 * whose module is disabled has no assignments.
 */
export async function listTaggedRecords(
  access: CrmAccess,
  data: {
    tagId: string;
    entityType: CrmTaggableType;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<CrmTagAssignment>> {
  const target = TARGETS[data.entityType];
  const grant = await authorizeCrmList(access, data.entityType);
  const tag = await findCrmRecord(access, { type: "tag", id: data.tagId, action: "tag:read" });
  if (!access.options.modules[target.module]) return { items: [], nextCursor: null };
  const page = await findCrmRelatedPage<CrmTaggableType, JoinRow>(access, grant, {
    model: target.model,
    where: [{ field: "tagId", value: tag.id }],
    targetField: target.field,
    limit: data.limit,
    cursor: data.cursor,
  });
  return {
    items: page.items.map((item) => toAssignment(data.entityType, item.row)),
    nextCursor: page.nextCursor,
  };
}
