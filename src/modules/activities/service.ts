import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  assertCrmRecordInScope,
  assertCrmReference,
  assertCrmScopeUser,
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmEntityRef,
  crmScopeWhere,
  findCrmRecord,
  findCrmScopedPage,
} from "../../core/access";
import { assertCrmRecordUnchanged, crmUnchangedSinceWhere } from "../../core/compare-and-set";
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
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import type { CrmEntityType } from "../../permissions/authorize";
import type { CrmActivityRecord, CrmActivityRecordType, CrmTaskStatus } from "./types";
import { createActivityInputSchema, updateActivityInputSchema } from "./validation";

/**
 * Activity record business logic (calls, meetings, emails, tasks). Every
 * function takes a `CrmAccess` (session + server-resolved scope), so
 * authorization and scope isolation go through `core/access.ts`.
 *
 * Integrity rules (ADR 0023, docs/architecture/activities.md):
 * - Links (`contactId`, `companyId`, `dealId`) are optional and independent.
 *   A new link needs read access to a record of the same scope
 *   (`assertCrmReference`) and is re-checked inside the write transaction
 *   (`assertCrmRecordInScope`). Clearing a link needs only `activity:update`.
 * - Deleting a linked record keeps the activity and clears the link: the
 *   references are declared `set null`, so `applyCrmDeleteActions` in every
 *   contact, company and deal delete handles it on every adapter.
 * - Updates write only the fields that changed, so an update never restores
 *   a link that a concurrent delete has just cleared.
 * - `completedAt` is server-managed and always written together with
 *   `status`; status changes are compare-and-set on the status that was read.
 */

export interface CreateActivityData {
  type: CrmActivityRecordType;
  title: string;
  description?: string | undefined;
  occurredAt?: Date | undefined;
  status?: CrmTaskStatus | undefined;
  dueAt?: Date | undefined;
  ownerUserId?: string | undefined;
  contactId?: string | undefined;
  companyId?: string | undefined;
  dealId?: string | undefined;
}

export interface UpdateActivityData {
  activityId: string;
  title?: string | undefined;
  description?: string | null | undefined;
  occurredAt?: Date | undefined;
  status?: CrmTaskStatus | undefined;
  dueAt?: Date | null | undefined;
  ownerUserId?: string | null | undefined;
  contactId?: string | null | undefined;
  companyId?: string | null | undefined;
  dealId?: string | null | undefined;
}

export interface ListActivitiesData {
  limit?: number | undefined;
  cursor?: string | undefined;
  type?: CrmActivityRecordType | undefined;
  status?: CrmTaskStatus | undefined;
  ownerUserId?: string | undefined;
  contactId?: string | undefined;
  companyId?: string | undefined;
  dealId?: string | undefined;
  occurredAfter?: Date | undefined;
  occurredBefore?: Date | undefined;
  dueAfter?: Date | undefined;
  dueBefore?: Date | undefined;
  sortBy?: "createdAt" | "occurredAt" | undefined;
  sortDirection?: "asc" | "desc" | undefined;
}

type LinkField = "contactId" | "companyId" | "dealId";

/** Each link: the field, the linked entity, the read action it needs, its module. */
const LINKS: readonly {
  field: LinkField;
  type: Exclude<CrmEntityType, "activity">;
  action: "contact:read" | "company:read" | "deal:read";
  module: CrmModuleId;
}[] = [
  { field: "contactId", type: "contact", action: "contact:read", module: "contacts" },
  { field: "companyId", type: "company", action: "company:read", module: "companies" },
  { field: "dealId", type: "deal", action: "deal:read", module: "deals" },
];

/** Plain fields an update may change (besides owner, links and status). */
const PROFILE_FIELDS = ["title", "description", "occurredAt", "dueAt"] as const;

/** Compares stored and input values; dates by time, everything else strictly. */
function sameValue(stored: unknown, input: unknown): boolean {
  if (stored instanceof Date || input instanceof Date) {
    const a = stored == null ? null : new Date(stored as Date).getTime();
    const b = input == null ? null : new Date(input as Date).getTime();
    return a === b;
  }
  return (stored ?? null) === (input ?? null);
}

/** `completedAt` that belongs to `status`: set exactly when completed. */
function completedAtFor(status: CrmTaskStatus): Date | null {
  return status === "completed" ? new Date() : null;
}

/** Rejects task-only fields on other activity types. */
function assertTaskFields(
  type: CrmActivityRecordType,
  data: { status?: unknown; dueAt?: unknown },
): void {
  if (type === "task") return;
  // `dueAt: null` on a non-task is a harmless no-op (it is always null).
  if (data.status !== undefined || (data.dueAt !== undefined && data.dueAt !== null)) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.TASK_ONLY_FIELD);
  }
}

/**
 * Validates every **new** link with the linked entity's read action, in the
 * access's scope. Missing, other-scope, unreadable or module-disabled →
 * `INVALID_REFERENCE` (the same error for every case).
 */
async function assertLinks(
  access: CrmAccess,
  links: Partial<Record<LinkField, string | null | undefined>>,
): Promise<void> {
  for (const link of LINKS) {
    const id = links[link.field];
    if (!id) continue;
    await assertCrmReference(access, { type: link.type, id, action: link.action });
  }
}

/** Re-checks new links inside the write transaction (concurrent deletes). */
async function recheckLinks(
  trx: DBTransactionAdapter,
  access: CrmAccess,
  links: Partial<Record<LinkField, string | null | undefined>>,
): Promise<void> {
  for (const link of LINKS) {
    const id = links[link.field];
    if (id) await assertCrmRecordInScope(trx, access, { type: link.type, id });
  }
}

/**
 * Creates an activity record in the access's scope. Needs `activity:create`;
 * an `ownerUserId` also needs `activity:assign` and an existing user; each
 * link needs read access to a record of the same scope.
 */
export async function createActivity(
  access: CrmAccess,
  data: CreateActivityData,
): Promise<CrmActivityRecord> {
  // Authorization before any read.
  await authorizeCrmAction(access, { action: "activity:create" });
  data = await crmBeforeCreate(access, "activity", data, createActivityInputSchema);
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, {
      action: "activity:assign",
      targetUserId: data.ownerUserId,
    });
  }
  assertTaskFields(data.type, data);
  if (data.ownerUserId !== undefined)
    await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
  await assertLinks(access, data);

  const isTask = data.type === "task";
  const status: CrmTaskStatus | null = isTask ? (data.status ?? "open") : null;
  const events = crmEventWriter(access);
  const activity = await events.transaction(async (trx) => {
    // Re-check references inside the write (concurrent deletes).
    if (data.ownerUserId !== undefined)
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
    await recheckLinks(trx, access, data);
    const activity = await trx.create<Record<string, unknown>, CrmActivityRecord>({
      model: CRM_MODELS.activityRecord,
      data: {
        scopeId: access.scopeId,
        type: data.type,
        title: data.title,
        description: data.description ?? null,
        occurredAt: data.occurredAt ?? new Date(),
        status,
        dueAt: isTask ? (data.dueAt ?? null) : null,
        completedAt: status ? completedAtFor(status) : null,
        ownerUserId: data.ownerUserId ?? null,
        // Every link column of an enabled module is written, `null` when
        // unset, so records look the same on every adapter.
        ...Object.fromEntries(
          LINKS.filter((link) => access.options.modules[link.module]).map((link) => [
            link.field,
            data[link.field] ?? null,
          ]),
        ),
      },
    });
    await events.record(trx, "activity.created", { activity });
    return activity;
  });
  await runCrmAfterHooks(access, "activity", "afterCreate", { activity });
  await events.emit();
  return activity;
}

/** By id within the scope. Missing, out-of-scope and denied → `ACTIVITY_NOT_FOUND`. */
export async function getActivity(
  access: CrmAccess,
  data: { activityId: string },
): Promise<CrmActivityRecord> {
  return findCrmRecord(access, { type: "activity", id: data.activityId, action: "activity:read" });
}

/**
 * Lists the activity records of the scope: `activity:list` (with the
 * policy's list constraint) and `activity:read` on every returned record
 * (ADR 0025).
 */
export async function listActivities(
  access: CrmAccess,
  data: ListActivitiesData,
): Promise<CrmPage<CrmActivityRecord>> {
  const grant = await authorizeCrmList(access, "activity");
  // A link filter for a disabled module must match nothing (dropping it
  // would widen the result).
  for (const link of LINKS) {
    if (data[link.field] !== undefined && !access.options.modules[link.module]) {
      return { items: [], nextCursor: null };
    }
  }
  const ranges: Where[] = [];
  const range = (field: string, operator: "gte" | "lt", value: Date | undefined) => {
    if (value) ranges.push({ field, operator, value });
  };
  range("occurredAt", "gte", data.occurredAfter);
  range("occurredAt", "lt", data.occurredBefore);
  range("dueAt", "gte", data.dueAfter);
  range("dueAt", "lt", data.dueBefore);
  if (data.dueAfter || data.dueBefore) {
    // Activities without a due date never match a due-date range. Explicit,
    // because adapters disagree on `null < date` (true in the memory
    // adapter's JavaScript comparison, unknown in SQL).
    ranges.push({ field: "dueAt", operator: "ne", value: null });
  }
  return findCrmScopedPage<"activity">(access, grant, {
    filters: {
      type: data.type,
      status: data.status,
      ownerUserId: data.ownerUserId,
      contactId: data.contactId,
      companyId: data.companyId,
      dealId: data.dealId,
    },
    where: ranges,
    sortBy: { field: data.sortBy ?? "createdAt", direction: data.sortDirection ?? "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
}

/**
 * Updates the given fields. Needs `activity:update`; owner changes need
 * `activity:assign`; new links need read access to the linked record.
 * `type` never changes. A status change sets or clears `completedAt` and is
 * compare-and-set: if the status changed since it was read, nothing is
 * written and the result is `409 STATUS_CONFLICT`.
 */
export async function updateActivity(
  access: CrmAccess,
  data: UpdateActivityData,
): Promise<CrmActivityRecord> {
  const current = await findCrmRecord(access, {
    type: "activity",
    id: data.activityId,
    action: "activity:update",
  });
  data = await crmBeforeUpdate(
    access,
    "activity",
    current,
    data,
    "activityId",
    updateActivityInputSchema,
  );
  assertTaskFields(current.type, data);

  const update: Record<string, unknown> = {};
  for (const field of PROFILE_FIELDS) {
    const value = data[field];
    if (value !== undefined && !sameValue(current[field], value)) update[field] = value;
  }

  const ownerFrom = current.ownerUserId ?? null;
  const ownerChanged = data.ownerUserId !== undefined && data.ownerUserId !== ownerFrom;
  if (ownerChanged) {
    await authorizeCrmAction(access, {
      action: "activity:assign",
      entity: crmEntityRef("activity", current),
      targetUserId: data.ownerUserId ?? null,
    });
    if (data.ownerUserId)
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
    update.ownerUserId = data.ownerUserId;
  }

  const newLinks: Partial<Record<LinkField, string>> = {};
  for (const link of LINKS) {
    const value = data[link.field];
    if (value === undefined || value === (current[link.field] ?? null)) continue;
    update[link.field] = value;
    if (value !== null) newLinks[link.field] = value;
  }
  await assertLinks(access, newLinks);

  const statusFrom = current.status ?? null;
  const statusChanged = data.status !== undefined && data.status !== statusFrom;
  if (statusChanged && data.status !== undefined) {
    update.status = data.status;
    update.completedAt = completedAtFor(data.status);
  }

  const changes = Object.keys(update).filter((field) => field !== "completedAt");
  if (changes.length === 0) return current; // idempotent no-op
  const unchangedSince = crmHookGuard(access, "activity", "beforeUpdate", current);
  if (unchangedSince) update.updatedAt = new Date();

  const byId: Where[] = [{ field: "id", value: current.id }, ...crmScopeWhere(access)];
  const events = crmEventWriter(access);
  const updated = await events.transaction(async (trx) => {
    // Re-check newly referenced records inside the write (concurrent deletes).
    if (ownerChanged && data.ownerUserId) {
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
    }
    await recheckLinks(trx, access, newLinks);
    const written = await trx.update<CrmActivityRecord>({
      model: CRM_MODELS.activityRecord,
      // A status change applies only while the task is still in the status
      // it was validated against (compare-and-set, as for deal stages).
      where: [
        ...(statusChanged ? [...byId, { field: "status", value: statusFrom }] : byId),
        ...crmUnchangedSinceWhere(unchangedSince),
      ],
      update,
    });
    // Checked by content, not only for null: Better Auth 1.6's MySQL adapter
    // re-selects the row by id even when the conditional update matched
    // nothing (see deals/service.ts › moveDealStage).
    const applied =
      written &&
      (!statusChanged || written.status === data.status) &&
      (!unchangedSince ||
        new Date(written.updatedAt).getTime() === (update.updatedAt as Date).getTime());
    if (written && applied) {
      await events.record(trx, "activity.updated", { activity: written, changes });
      return written;
    }
    const latest = await trx.findOne<{ id: string; status?: string | null }>({
      model: CRM_MODELS.activityRecord,
      where: byId,
    });
    if (!latest) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.ACTIVITY_NOT_FOUND);
    if (unchangedSince && (!statusChanged || (latest.status ?? null) === statusFrom)) {
      throw APIError.from("CONFLICT", CRM_ERROR_CODES.RECORD_CONFLICT);
    }
    throw APIError.from("CONFLICT", CRM_ERROR_CODES.STATUS_CONFLICT);
  });

  await runCrmAfterHooks(access, "activity", "afterUpdate", {
    activity: updated,
    previous: current,
    changes,
  });
  await events.emit();
  return updated;
}

/**
 * Hard delete of one activity record. Needs `activity:delete`. Linked
 * contacts, companies and deals are untouched (an activity never owns them).
 * The record's own declared delete actions run first — none today; the call
 * keeps future references to activity records correct automatically.
 */
export async function deleteActivity(
  access: CrmAccess,
  data: { activityId: string },
): Promise<{ success: true }> {
  const activity = await findCrmRecord(access, {
    type: "activity",
    id: data.activityId,
    action: "activity:delete",
  });
  await crmBeforeDelete(access, "activity", activity);
  const unchangedSince = crmHookGuard(access, "activity", "beforeDelete", activity);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.activityRecord,
      where: [{ field: "id", value: activity.id }, ...crmScopeWhere(access)],
      unchangedSince,
      notFound: CRM_ERROR_CODES.ACTIVITY_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.activityRecord,
      id: activity.id,
      scopeId: activity.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.activityRecord,
      where: [{ field: "id", value: activity.id }, ...crmScopeWhere(access)],
    });
    await events.record(trx, "activity.deleted", {
      activityId: activity.id,
      scopeId: activity.scopeId,
    });
  });
  await runCrmAfterHooks(access, "activity", "afterDelete", { activity });
  await events.emit();
  return { success: true };
}
