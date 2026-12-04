import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmScopeWhere,
  findCrmRecord,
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
} from "../../core/hooks";
import type { CrmPage } from "../../core/listing";
import type { CrmModuleId } from "../../core/module";
import { queryCrmRecords, validateCrmFilter } from "../../core/query/engine";
import type { CrmQueryFilter, CrmQuerySort } from "../../core/query/types";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import { attachAttributes } from "../custom-attributes/service";
import type { CrmSegment, CrmSegmentEntity } from "./types";
import {
  CRM_SEGMENT_LIMITS,
  createSegmentInputSchema,
  updateSegmentInputSchema,
} from "./validation";

/**
 * Segment business logic (ADR 0033, docs/architecture/segments.md).
 *
 * A segment stores a query-model filter; it never stores members. Reading
 * members runs the query model with the stored filter, so a segment needs
 * `segment:read` **and** everything the record type's list needs
 * (`<entity>:list` with the policy's constraint, `<entity>:read` per
 * record): a segment can never show a record its reader could not list.
 */

const ENTITY_MODULE: Record<CrmSegmentEntity, CrmModuleId> = {
  contact: "contacts",
  company: "companies",
  deal: "deals",
};

/** Version of the stored filter envelope; bumped on incompatible grammar changes. */
const FILTER_VERSION = 1;

interface StoredSegment extends Omit<CrmSegment, "filter"> {
  filter: unknown;
}

function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

/** The filter of a stored segment, or `null` if the envelope is not one this version reads. */
function storedFilter(row: StoredSegment): CrmQueryFilter | null {
  const raw = typeof row.filter === "string" ? (JSON.parse(row.filter) as unknown) : row.filter;
  if (typeof raw !== "object" || raw === null) return null;
  const { version, filter } = raw as { version?: unknown; filter?: unknown };
  if (version !== FILTER_VERSION || typeof filter !== "object" || filter === null) return null;
  return filter as CrmQueryFilter;
}

function toSegment(row: StoredSegment): CrmSegment {
  const filter = storedFilter(row);
  if (!filter) throw new Error("crm: stored segment filter has an unsupported format");
  return { ...row, filter, description: row.description ?? null };
}

function assertEntityEnabled(access: CrmAccess, entity: CrmSegmentEntity): void {
  if (!access.options.modules[ENTITY_MODULE[entity]]) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_SEGMENT);
  }
}

/**
 * Creates a segment. Needs `segment:create`. The filter is validated now
 * against the record type's fields and the scope's custom attributes
 * (`400 INVALID_QUERY`); at most `CRM_SEGMENT_LIMITS.maxSegments` per scope.
 */
export async function createSegment(
  access: CrmAccess,
  data: {
    entityType: CrmSegmentEntity;
    name: string;
    description?: string | undefined;
    filter: CrmQueryFilter;
  },
): Promise<CrmSegment> {
  await authorizeCrmAction(access, { action: "segment:create" });
  data = await crmBeforeCreate(access, "segment", data, createSegmentInputSchema);
  assertEntityEnabled(access, data.entityType);
  await validateCrmFilter(access, data.entityType, data.filter);
  const events = crmEventWriter(access);
  const segment = await events.transaction(async (trx) => {
    const count = await trx.count({ model: CRM_MODELS.segment, where: crmScopeWhere(access) });
    if (count >= CRM_SEGMENT_LIMITS.maxSegments) {
      throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.SEGMENT_LIMIT_REACHED);
    }
    const row = await trx.create<Record<string, unknown>, StoredSegment>({
      model: CRM_MODELS.segment,
      data: {
        scopeId: access.scopeId,
        entityType: data.entityType,
        name: data.name,
        description: data.description ?? null,
        filter: { version: FILTER_VERSION, filter: data.filter },
        createdByUserId: actorOf(access),
      },
    });
    const segment = toSegment(row);
    await events.record(trx, "segment.created", { segment });
    return segment;
  });
  await runCrmAfterHooks(access, "segment", "afterCreate", { segment });
  await events.emit();
  return segment;
}

/** By id within the scope. Missing, out-of-scope and denied → `SEGMENT_NOT_FOUND`. */
export async function getSegment(
  access: CrmAccess,
  data: { segmentId: string },
): Promise<CrmSegment> {
  const row = await findCrmRecord(access, {
    type: "segment",
    id: data.segmentId,
    action: "segment:read",
  });
  return toSegment(row as StoredSegment);
}

/**
 * The scope's segments, oldest first, optionally of one record type. Needs
 * `segment:list` (with the policy's list constraint) and `segment:read` on
 * every returned segment (ADR 0025).
 */
export async function listSegments(
  access: CrmAccess,
  data: {
    entityType?: CrmSegmentEntity | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<CrmSegment>> {
  const grant = await authorizeCrmList(access, "segment");
  const page = await findCrmScopedPage(access, grant, {
    filters: { entityType: data.entityType },
    sortBy: { field: "createdAt", direction: "asc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  return { ...page, items: page.items.map((row) => toSegment(row as StoredSegment)) };
}

/**
 * Renames, re-describes or re-filters a segment. Needs `segment:update`. A
 * new filter is validated like on create. `entityType` never changes.
 */
export async function updateSegment(
  access: CrmAccess,
  data: {
    segmentId: string;
    name?: string | undefined;
    description?: string | null | undefined;
    filter?: CrmQueryFilter | undefined;
  },
): Promise<CrmSegment> {
  const current = toSegment(
    (await findCrmRecord(access, {
      type: "segment",
      id: data.segmentId,
      action: "segment:update",
    })) as StoredSegment,
  );
  data = await crmBeforeUpdate(
    access,
    "segment",
    current,
    data,
    "segmentId",
    updateSegmentInputSchema,
  );
  const update: Record<string, unknown> = {};
  if (data.name !== undefined && data.name !== current.name) update.name = data.name;
  if (data.description !== undefined && data.description !== current.description) {
    update.description = data.description;
  }
  if (data.filter !== undefined && JSON.stringify(data.filter) !== JSON.stringify(current.filter)) {
    await validateCrmFilter(access, current.entityType, data.filter);
    update.filter = { version: FILTER_VERSION, filter: data.filter };
  }
  const changes = Object.keys(update);
  if (changes.length === 0) return current;
  const unchangedSince = crmHookGuard(access, "segment", "beforeUpdate", current);
  const events = crmEventWriter(access);
  const segment = await events.transaction(async (trx) => {
    const row = await updateCrmRecordIf<StoredSegment>(trx, {
      model: CRM_MODELS.segment,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
      update,
      unchangedSince,
      notFound: CRM_ERROR_CODES.SEGMENT_NOT_FOUND,
    });
    const segment = toSegment(row);
    await events.record(trx, "segment.updated", { segment, changes });
    return segment;
  });
  await runCrmAfterHooks(access, "segment", "afterUpdate", {
    segment,
    previous: current,
    changes,
  });
  await events.emit();
  return segment;
}

/** Deletes a segment (never its members). Needs `segment:delete`. */
export async function deleteSegment(
  access: CrmAccess,
  data: { segmentId: string },
): Promise<{ success: true }> {
  const segment = await findCrmRecord(access, {
    type: "segment",
    id: data.segmentId,
    action: "segment:delete",
  });
  const deleted = toSegment(segment as StoredSegment);
  await crmBeforeDelete(access, "segment", deleted);
  const unchangedSince = crmHookGuard(access, "segment", "beforeDelete", deleted);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.segment,
      where: [{ field: "id", value: segment.id }, ...crmScopeWhere(access)],
      unchangedSince,
      notFound: CRM_ERROR_CODES.SEGMENT_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.segment,
      id: segment.id,
      scopeId: segment.scopeId,
    });
    const where: Where[] = [{ field: "id", value: segment.id }, ...crmScopeWhere(access)];
    await trx.delete({ model: CRM_MODELS.segment, where });
    await events.record(trx, "segment.deleted", {
      segmentId: segment.id,
      scopeId: segment.scopeId,
    });
  });
  await runCrmAfterHooks(access, "segment", "afterDelete", { segment: deleted });
  await events.emit();
  return { success: true };
}

/**
 * One page of a segment's current members: the query model run with the
 * stored filter. Needs `segment:read` on the segment (else
 * `404 SEGMENT_NOT_FOUND`), then exactly what the record type's list needs.
 * A stored filter that no longer validates, e.g. because a custom attribute
 * it uses was deleted, is `409 SEGMENT_INVALID`, never evaluated without the
 * condition (which would widen it).
 */
export async function listSegmentMembers(
  access: CrmAccess,
  data: {
    segmentId: string;
    sortBy?: CrmQuerySort | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<{ id: string } & Record<string, unknown>> & { entityType: CrmSegmentEntity }> {
  const row = (await findCrmRecord(access, {
    type: "segment",
    id: data.segmentId,
    action: "segment:read",
  })) as StoredSegment;
  const filter = storedFilter(row);
  if (!filter) throw APIError.from("CONFLICT", CRM_ERROR_CODES.SEGMENT_INVALID);
  const entity = row.entityType;
  if (!access.options.modules[ENTITY_MODULE[entity]]) {
    throw APIError.from("CONFLICT", CRM_ERROR_CODES.SEGMENT_INVALID);
  }
  const isInvalidQuery = (error: unknown) =>
    error instanceof APIError && error.body?.code === CRM_ERROR_CODES.INVALID_QUERY.code;
  // The query authorizes `<entity>:list` before reading anything, including
  // the definitions the stored filter is resolved against.
  const page = await queryCrmRecords(access, entity, {
    filter,
    ...(data.sortBy ? { sortBy: data.sortBy } : {}),
    ...(data.limit !== undefined ? { limit: data.limit } : {}),
    ...(data.cursor !== undefined ? { cursor: data.cursor } : {}),
  }).catch(async (error: unknown) => {
    if (!isInvalidQuery(error)) throw error;
    // The stored filter no longer validates → the segment is stale (409);
    // otherwise the caller's sort was invalid (400, as thrown).
    const stale = await validateCrmFilter(access, entity, filter).then(
      () => false,
      (validation: unknown) => {
        if (isInvalidQuery(validation)) return true;
        throw validation;
      },
    );
    if (stale) throw APIError.from("CONFLICT", CRM_ERROR_CODES.SEGMENT_INVALID);
    throw error;
  });
  const items = await attachAttributes(access, entity, page.items as { id: string }[]);
  return { entityType: entity, items, nextCursor: page.nextCursor };
}
