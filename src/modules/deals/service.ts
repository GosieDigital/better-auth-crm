import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  assertCrmRecordInScope,
  assertCrmReference,
  assertCrmRelationshipAbsent,
  assertCrmScopeUser,
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmEntityRef,
  crmScopeWhere,
  findCrmRecord,
  findCrmRelatedPage,
  findCrmScopedPage,
} from "../../core/access";
import { CRM_ACTIVITY_TYPES, recordActivity } from "../../core/activity-log";
import {
  assertCrmRecordUnchanged,
  crmUnchangedSinceWhere,
  updateCrmRecordIf,
} from "../../core/compare-and-set";
import { CRM_ERROR_CODES } from "../../core/errors";
import { type CrmEventWriter, crmEventWriter } from "../../core/event-writer";
import {
  crmBeforeCreate,
  crmBeforeDelete,
  crmBeforeUpdate,
  crmHookGuard,
  hasCrmHook,
  runCrmAfterHooks,
  runCrmVetoHooks,
} from "../../core/hooks";
import { getStage, type ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { checkTransition } from "../../core/lifecycle/transitions";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { queryCrmRecords } from "../../core/query/engine";
import type { CrmQueryInput } from "../../core/query/types";
import { withExplicitNulls } from "../../core/record-shape";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import {
  attachAttributes,
  attachRecordAttributes,
  attributeConflict,
  diffAttributeWrite,
  isWriteConflict,
  prepareAttributeWrite,
  writeAttributes,
} from "../custom-attributes/service";
import type { CrmDeal, CrmDealContact, DealStatus } from "./types";
import { createDealInputSchema, updateDealInputSchema } from "./validation";

/**
 * Deal business logic. No HTTP concepts beyond `APIError` (Better Auth's
 * error type, which endpoints rethrow unchanged). Every function takes a
 * `CrmAccess` (session + server-resolved scope), so authorization and scope
 * isolation go through `core/access.ts`.
 *
 * Relationships (docs/architecture/relationships.md):
 * - `companyId` (0..1) must reference a company of the same scope the caller
 *   may read (`company:read`); re-checked inside the write transaction.
 * - contacts relate through the `crmDealContact` join table (n..m); linking
 *   needs `deal:update` on the deal and `contact:read` on the contact.
 * - `ownerUserId` is an operator assignment guarded by `deal:assign`.
 * - Deleting a deal applies the schema's declared actions
 *   (`applyCrmDeleteActions`): links, tag assignments, timeline entries and
 *   notes of the deal are removed; activity records linked to it are kept
 *   and detached; contacts and companies are untouched.
 */

export interface CreateDealData {
  name: string;
  pipeline?: string;
  stage?: string;
  amount?: number;
  currency?: string;
  expectedCloseDate?: Date;
  description?: string;
  ownerUserId?: string;
  companyId?: string;
  attributes?: Readonly<Record<string, unknown>> | undefined;
}

export interface MoveDealStageData {
  dealId: string;
  stage: string;
  pipeline?: string;
}

export interface UpdateDealData {
  dealId: string;
  name?: string | undefined;
  amount?: number | null | undefined;
  currency?: string | null | undefined;
  expectedCloseDate?: Date | null | undefined;
  description?: string | null | undefined;
  ownerUserId?: string | null | undefined;
  companyId?: string | null | undefined;
  attributes?: Readonly<Record<string, unknown>> | undefined;
}

export interface ListDealsData {
  limit?: number | undefined;
  cursor?: string | undefined;
  pipeline?: string | undefined;
  stage?: string | undefined;
  status?: DealStatus | undefined;
  ownerUserId?: string | undefined;
  companyId?: string | undefined;
  createdAfter?: Date | undefined;
  createdBefore?: Date | undefined;
}

/** Fields `crmUpdateDeal` may change besides the guarded owner and company. */
const PROFILE_FIELDS = ["name", "amount", "currency", "expectedCloseDate", "description"] as const;

function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

function statusOf(model: ResolvedLifecycleModel, stage: string): DealStatus {
  return getStage(model, stage)?.outcome ?? "open";
}

function pipelineModel(options: ResolvedCrmOptions, pipeline: string): ResolvedLifecycleModel {
  const model = options.lifecycle.models[pipeline];
  if (model?.entity !== "deal") {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.PIPELINE_NOT_CONFIGURED);
  }
  return model;
}

/** Compares stored and input values; dates by time, everything else strictly. */
function sameValue(stored: unknown, input: unknown): boolean {
  if (stored instanceof Date || input instanceof Date) {
    const a = stored == null ? null : new Date(stored as Date).getTime();
    const b = input == null ? null : new Date(input as Date).getTime();
    return a === b;
  }
  return (stored ?? null) === (input ?? null);
}

async function recordDealEvents(
  events: CrmEventWriter,
  trx: DBTransactionAdapter,
  deal: CrmDeal,
  from: string | null,
  created: boolean,
): Promise<void> {
  if (created) await events.record(trx, "deal.created", { deal });
  await events.record(trx, "lifecycle.stageChanged", {
    model: deal.pipeline,
    entity: "deal",
    recordId: deal.id,
    from,
    to: deal.stage,
  });
  if (deal.status === "won") await events.record(trx, "deal.won", { deal });
  if (deal.status === "lost") await events.record(trx, "deal.lost", { deal });
}

/**
 * Creates a deal in the access's scope, in the given (or the first) pipeline
 * and stage. `ownerUserId` needs `deal:assign` and an existing user;
 * `companyId` needs a readable company of the same scope.
 */
export async function createDeal(access: CrmAccess, data: CreateDealData): Promise<CrmDeal> {
  // Authorization before any read.
  await authorizeCrmAction(access, { action: "deal:create" });
  data = await crmBeforeCreate(access, "deal", data, () =>
    createDealInputSchema(access.options.lifecycle),
  );
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, { action: "deal:assign", targetUserId: data.ownerUserId });
  }
  const pipeline = data.pipeline ?? access.options.lifecycle.pipelines[0];
  if (!pipeline) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.PIPELINE_NOT_CONFIGURED);
  const model = pipelineModel(access.options, pipeline);
  const stage = data.stage ?? model.defaultStage;
  if (!getStage(model, stage)) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_STAGE);
  const status = statusOf(model, stage);

  if (data.ownerUserId !== undefined)
    await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
  if (data.companyId !== undefined) {
    await assertCrmReference(access, {
      type: "company",
      id: data.companyId,
      action: "company:read",
    });
  }

  const attributes = await prepareAttributeWrite(access, "deal", data.attributes);
  const { attributes: _attributes, ...fields } = data;

  const events = crmEventWriter(access);
  const deal = await events.transaction(async (trx) => {
    // Re-check references inside the write (concurrent deletes).
    if (data.ownerUserId !== undefined)
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
    if (data.companyId !== undefined) {
      await assertCrmRecordInScope(trx, access, { type: "company", id: data.companyId });
    }
    const created = await trx.create<Record<string, unknown>, CrmDeal>({
      model: CRM_MODELS.deal,
      data: withExplicitNulls(access.options, CRM_MODELS.deal, {
        ...fields,
        scopeId: access.scopeId,
        pipeline,
        stage,
        status,
        closedAt: status === "open" ? null : new Date(),
      }),
    });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      dealId: created.id,
      type: CRM_ACTIVITY_TYPES.dealCreated,
      properties: { pipeline, stage },
      actorUserId: actorOf(access),
    });
    // After the row: its creation is what serializes attribute writes.
    await writeAttributes(trx, access, created.id, attributes);
    const deal = await attachRecordAttributes(access, "deal", created, trx);
    await recordDealEvents(events, trx, deal, null, true);
    return deal;
  });
  await runCrmAfterHooks(access, "deal", "afterCreate", { deal });
  await events.emit();
  return deal;
}

/** By id within the scope. Missing, out-of-scope and denied → `DEAL_NOT_FOUND`. */
export async function getDeal(access: CrmAccess, data: { dealId: string }): Promise<CrmDeal> {
  const deal = (await findCrmRecord(access, {
    type: "deal",
    id: data.dealId,
    action: "deal:read",
  })) as CrmDeal;
  return attachRecordAttributes(access, "deal", deal);
}

/**
 * Lists the deals of the scope: `deal:list` (with the policy's list
 * constraint) and `deal:read` on every returned deal (ADR 0025).
 */
export async function listDeals(access: CrmAccess, data: ListDealsData): Promise<CrmPage<CrmDeal>> {
  const grant = await authorizeCrmList(access, "deal");
  // Without the companies module no deal has a company: the filter must match
  // nothing (dropping it would widen the result).
  if (data.companyId !== undefined && !access.options.modules.companies) {
    return { items: [], nextCursor: null };
  }
  const ranges: Where[] = [];
  if (data.createdAfter) {
    ranges.push({ field: "createdAt", operator: "gte", value: data.createdAfter });
  }
  if (data.createdBefore) {
    ranges.push({ field: "createdAt", operator: "lt", value: data.createdBefore });
  }
  const page = await findCrmScopedPage<"deal", CrmDeal>(access, grant, {
    filters: {
      pipeline: data.pipeline,
      stage: data.stage,
      status: data.status,
      ownerUserId: data.ownerUserId,
      companyId: data.companyId,
    },
    where: ranges,
    sortBy: { field: "createdAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  return { ...page, items: await attachAttributes(access, "deal", page.items) };
}

/**
 * Updates every field except pipeline and stage (see `moveDealStage`).
 * Owner changes need `deal:assign`; company changes need a readable company
 * of the same scope (clearing needs only `deal:update`).
 */
export async function updateDeal(access: CrmAccess, data: UpdateDealData): Promise<CrmDeal> {
  const current = (await findCrmRecord(access, {
    type: "deal",
    id: data.dealId,
    action: "deal:update",
  })) as CrmDeal;
  // Hooks see the record with its custom attributes, loaded only for them.
  const previous =
    hasCrmHook(access, "deal", "beforeUpdate") || hasCrmHook(access, "deal", "afterUpdate")
      ? await attachRecordAttributes(access, "deal", current)
      : current;
  data = await crmBeforeUpdate(access, "deal", previous, data, "dealId", updateDealInputSchema);

  const update: Record<string, unknown> = {};
  for (const field of PROFILE_FIELDS) {
    const value = data[field];
    if (value !== undefined && !sameValue(current[field], value)) update[field] = value;
  }
  const ownerFrom = current.ownerUserId ?? null;
  const ownerChanged = data.ownerUserId !== undefined && data.ownerUserId !== ownerFrom;
  if (ownerChanged) {
    await authorizeCrmAction(access, {
      action: "deal:assign",
      entity: crmEntityRef("deal", current),
      targetUserId: data.ownerUserId ?? null,
    });
    if (data.ownerUserId)
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
    update.ownerUserId = data.ownerUserId;
  }
  const companyFrom = current.companyId ?? null;
  const companyChanged = data.companyId !== undefined && data.companyId !== companyFrom;
  if (companyChanged) {
    if (data.companyId) {
      await assertCrmReference(access, {
        type: "company",
        id: data.companyId,
        action: "company:read",
      });
    }
    update.companyId = data.companyId;
  }

  // Attributes (see contacts/service.ts › updateContact).
  const prepared = await prepareAttributeWrite(access, "deal", data.attributes);
  const stored = prepared
    ? ((await attachRecordAttributes(access, "deal", current)).attributes ?? {})
    : {};
  const { write: attributeWrite, changes: attributeChanges } = diffAttributeWrite(prepared, stored);

  const changes = [...Object.keys(update), ...attributeChanges];
  if (changes.length === 0) return attachRecordAttributes(access, "deal", current); // no-op
  if (Object.keys(update).length === 0) update.updatedAt = new Date(); // row lock

  const actorUserId = actorOf(access);
  const events = crmEventWriter(access);
  const updated = await events
    .transaction(async (trx) => {
      // Re-check newly referenced records inside the write (concurrent deletes).
      if (ownerChanged && data.ownerUserId) {
        await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
      }
      if (companyChanged && data.companyId) {
        await assertCrmRecordInScope(trx, access, { type: "company", id: data.companyId });
      }
      const deal = await updateCrmRecordIf<CrmDeal>(trx, {
        model: CRM_MODELS.deal,
        where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
        update,
        unchangedSince: crmHookGuard(access, "deal", "beforeUpdate", current),
        notFound: CRM_ERROR_CODES.DEAL_NOT_FOUND,
      });
      const base = { scopeId: access.scopeId, dealId: deal.id, actorUserId };
      await recordActivity(trx, access.options, {
        ...base,
        type: CRM_ACTIVITY_TYPES.dealUpdated,
        properties: { fields: changes },
      });
      if (ownerChanged) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.dealOwnerChanged,
          properties: { from: ownerFrom, to: deal.ownerUserId ?? null },
        });
      }
      if (companyChanged) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.dealCompanyChanged,
          properties: { from: companyFrom, to: deal.companyId ?? null },
        });
      }
      await writeAttributes(trx, access, deal.id, attributeWrite);
      const updated = await attachRecordAttributes(access, "deal", deal, trx);
      await events.record(trx, "deal.updated", { deal: updated, changes });
      return updated;
    })
    .catch((error: unknown) => {
      if (attributeWrite && isWriteConflict(error)) throw attributeConflict();
      throw error;
    });
  await runCrmAfterHooks(access, "deal", "afterUpdate", { deal: updated, previous, changes });
  await events.emit();
  return updated;
}

export async function moveDealStage(access: CrmAccess, data: MoveDealStageData): Promise<CrmDeal> {
  const current = (await findCrmRecord(access, {
    type: "deal",
    id: data.dealId,
    action: "deal:update",
  })) as CrmDeal;
  if (data.pipeline !== undefined && data.pipeline !== current.pipeline) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.PIPELINE_MISMATCH);
  }
  const model = pipelineModel(access.options, current.pipeline);

  const check = checkTransition(model, current.stage, data.stage);
  if (!check.allowed) {
    if (check.reason === "same_stage") return attachRecordAttributes(access, "deal", current);
    if (check.reason === "unknown_stage") {
      throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_STAGE);
    }
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_TRANSITION);
  }

  const status = statusOf(model, data.stage);
  const from = current.stage;
  const hooked =
    hasCrmHook(access, "deal", "beforeMoveStage") || hasCrmHook(access, "deal", "afterMoveStage");
  const previous = hooked ? await attachRecordAttributes(access, "deal", current) : current;
  await runCrmVetoHooks(access, "deal", "beforeMoveStage", {
    deal: previous,
    from,
    to: data.stage,
  });
  const unchangedSince = crmHookGuard(access, "deal", "beforeMoveStage", current);
  const byId: Where[] = [{ field: "id", value: current.id }, ...crmScopeWhere(access)];
  const stamp = new Date();
  const events = crmEventWriter(access);
  const updated = await events.transaction(async (trx) => {
    // Compare-and-set: the transition was validated against `from`, so the
    // write applies only while the deal is still in `from` (and its
    // pipeline). One conditional UPDATE is atomic, so of two concurrent moves
    // from the same stage at most one is written — a final stage reached by
    // one request cannot be left by the other.
    //
    // The result is checked by content, not only for null: `update` returns
    // null when nothing matched on most adapters, but Better Auth 1.6's MySQL
    // adapter re-selects the row by id regardless of the match. A returned
    // row that is not in the requested stage therefore also means "not
    // written". (`updateMany` counts are not portable either: 1.6.0 reports 0
    // on SQLite and returns a record on the memory adapter.)
    const written = await trx.update<CrmDeal>({
      model: CRM_MODELS.deal,
      where: [
        ...byId,
        { field: "pipeline", value: current.pipeline },
        { field: "stage", value: from },
        // With a `beforeMoveStage` hook: also unchanged since the hook saw it.
        ...crmUnchangedSinceWhere(unchangedSince),
      ],
      update: {
        stage: data.stage,
        status,
        closedAt: status === "open" ? null : new Date(),
        ...(unchangedSince ? { updatedAt: stamp } : {}),
      },
    });
    if (
      !written ||
      written.stage !== data.stage ||
      written.pipeline !== current.pipeline ||
      (unchangedSince && new Date(written.updatedAt).getTime() !== stamp.getTime())
    ) {
      // Deleted meanwhile → the usual concealed 404; otherwise the stage
      // moved under us. The caller was authorized for `deal:update` on this
      // in-scope deal, so neither answer reveals anything new.
      const latest = await trx.findOne<{ id: string; stage: string; pipeline: string }>({
        model: CRM_MODELS.deal,
        where: byId,
      });
      if (!latest) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.DEAL_NOT_FOUND);
      if (unchangedSince && latest.stage === from && latest.pipeline === current.pipeline) {
        throw APIError.from("CONFLICT", CRM_ERROR_CODES.RECORD_CONFLICT);
      }
      throw APIError.from("CONFLICT", CRM_ERROR_CODES.STAGE_CONFLICT);
    }
    const deal = written;
    if (access.options.lifecycle.recordTransitions) {
      await recordActivity(trx, access.options, {
        scopeId: access.scopeId,
        dealId: deal.id,
        type: CRM_ACTIVITY_TYPES.lifecycleStageChanged,
        properties: { model: deal.pipeline, from, to: deal.stage },
        actorUserId: actorOf(access),
      });
    }
    if (status !== "open") {
      await recordActivity(trx, access.options, {
        scopeId: access.scopeId,
        dealId: deal.id,
        type: status === "won" ? CRM_ACTIVITY_TYPES.dealWon : CRM_ACTIVITY_TYPES.dealLost,
        properties: { pipeline: deal.pipeline, stage: deal.stage },
        actorUserId: actorOf(access),
      });
    }
    const updated = await attachRecordAttributes(access, "deal", deal, trx);
    await recordDealEvents(events, trx, updated, from, false);
    return updated;
  });
  await runCrmAfterHooks(access, "deal", "afterMoveStage", {
    deal: updated,
    previous,
    from,
    to: data.stage,
  });
  await events.emit();
  return updated;
}

/**
 * Hard delete in one transaction: the schema's declared actions for deals
 * (`applyCrmDeleteActions`) remove the deal's contact links, tag
 * assignments, timeline entries and notes, and detach linked activity
 * records (`set null`); then the deal. Contacts, companies and Better Auth
 * users are untouched.
 */
export async function deleteDeal(
  access: CrmAccess,
  data: { dealId: string },
): Promise<{ success: true }> {
  const deal = await findCrmRecord(access, {
    type: "deal",
    id: data.dealId,
    action: "deal:delete",
  });
  // Loaded before the delete: the attribute values are deleted with it.
  const deleted =
    hasCrmHook(access, "deal", "beforeDelete") || hasCrmHook(access, "deal", "afterDelete")
      ? await attachRecordAttributes(access, "deal", deal as CrmDeal)
      : deal;
  await crmBeforeDelete(access, "deal", deleted);
  const unchangedSince = crmHookGuard(access, "deal", "beforeDelete", deal);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: deal.id }, ...crmScopeWhere(access)],
      unchangedSince,
      notFound: CRM_ERROR_CODES.DEAL_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.deal,
      id: deal.id,
      scopeId: deal.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: deal.id }, ...crmScopeWhere(access)],
    });
    await events.record(trx, "deal.deleted", { dealId: deal.id, scopeId: deal.scopeId });
  });
  await runCrmAfterHooks(access, "deal", "afterDelete", { deal: deleted });
  await events.emit();
  return { success: true };
}

function requireContactsModule(access: CrmAccess): void {
  // The join table exists only with contacts; a contact id cannot be valid.
  if (!access.options.modules.contacts) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
  }
}

/**
 * Links a contact to a deal (`crmDealContact`). Needs `deal:update` on the
 * deal (else `DEAL_NOT_FOUND`) and `contact:read` on a contact of the same
 * scope (else `INVALID_REFERENCE`). A second link of the same pair is
 * `409 DUPLICATE_RELATIONSHIP`. Both records are re-checked inside the write:
 * a deal already deleted at the re-check is `404 DEAL_NOT_FOUND` and nothing
 * is written. A delete committing after the re-check remains a race (see
 * `assertCrmRecordInScope`).
 */
export async function linkDealContact(
  access: CrmAccess,
  data: { dealId: string; contactId: string; role?: string | undefined },
): Promise<CrmDealContact> {
  const deal = await findCrmRecord(access, {
    type: "deal",
    id: data.dealId,
    action: "deal:update",
  });
  requireContactsModule(access);
  await assertCrmReference(access, { type: "contact", id: data.contactId, action: "contact:read" });
  const hooked =
    hasCrmHook(access, "deal", "beforeLinkContact") ||
    hasCrmHook(access, "deal", "afterLinkContact");
  const subject = hooked ? await attachRecordAttributes(access, "deal", deal as CrmDeal) : deal;
  await runCrmVetoHooks(access, "deal", "beforeLinkContact", {
    deal: subject,
    contactId: data.contactId,
    role: data.role ?? null,
  });

  const events = crmEventWriter(access);
  const link = await events.transaction(async (trx) => {
    // Both ends are re-checked inside the write: a deal (or contact) deleted
    // before this point is rejected and nothing is written. These are plain
    // reads, not locks; a delete committing between here and the insert can
    // still leave an orphaned link and timeline entry on MySQL (no foreign
    // keys) and fails with a raw foreign-key error on PostgreSQL.
    const current = await trx.findOne<{ id: string }>({
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: deal.id }, ...crmScopeWhere(access)],
    });
    if (!current) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.DEAL_NOT_FOUND);
    await assertCrmRecordInScope(trx, access, { type: "contact", id: data.contactId });
    await assertCrmRelationshipAbsent(trx, {
      model: CRM_MODELS.dealContact,
      where: [
        { field: "dealId", value: deal.id },
        { field: "contactId", value: data.contactId },
      ],
    });
    const created = await trx.create<Record<string, unknown>, CrmDealContact>({
      model: CRM_MODELS.dealContact,
      data: {
        dealId: deal.id,
        contactId: data.contactId,
        ...(data.role !== undefined ? { role: data.role } : {}),
      },
    });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      dealId: deal.id,
      type: CRM_ACTIVITY_TYPES.dealContactLinked,
      properties: { contactId: data.contactId },
      actorUserId: actorOf(access),
    });
    await events.record(trx, "deal.contactLinked", { dealId: deal.id, contactId: data.contactId });
    return created;
  });
  await runCrmAfterHooks(access, "deal", "afterLinkContact", {
    deal: subject,
    contactId: data.contactId,
    link,
  });
  await events.emit();
  return link;
}

/**
 * Removes a contact link. Needs `deal:update` on the deal; the contact itself
 * is not read (like clearing a 0..1 reference). Unlinking a pair that is not
 * linked is a no-op.
 */
export async function unlinkDealContact(
  access: CrmAccess,
  data: { dealId: string; contactId: string },
): Promise<{ success: true }> {
  const deal = await findCrmRecord(access, {
    type: "deal",
    id: data.dealId,
    action: "deal:update",
  });
  requireContactsModule(access);
  const where: Where[] = [
    { field: "dealId", value: deal.id },
    { field: "contactId", value: data.contactId },
  ];
  const hooked =
    hasCrmHook(access, "deal", "beforeUnlinkContact") ||
    hasCrmHook(access, "deal", "afterUnlinkContact");
  const subject = hooked ? await attachRecordAttributes(access, "deal", deal as CrmDeal) : deal;
  await runCrmVetoHooks(access, "deal", "beforeUnlinkContact", {
    deal: subject,
    contactId: data.contactId,
  });
  const events = crmEventWriter(access);
  const removed = await events.transaction(async (trx) => {
    const existing = await trx.findOne<{ id: string }>({ model: CRM_MODELS.dealContact, where });
    if (!existing) return false;
    await trx.deleteMany({ model: CRM_MODELS.dealContact, where });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      dealId: deal.id,
      type: CRM_ACTIVITY_TYPES.dealContactUnlinked,
      properties: { contactId: data.contactId },
      actorUserId: actorOf(access),
    });
    await events.record(trx, "deal.contactUnlinked", {
      dealId: deal.id,
      contactId: data.contactId,
    });
    return true;
  });
  if (removed) {
    await runCrmAfterHooks(access, "deal", "afterUnlinkContact", {
      deal: subject,
      contactId: data.contactId,
    });
  }
  await events.emit();
  return { success: true };
}

/**
 * The contact links of one deal (`crmDealContact` rows: contact ids and
 * roles), oldest first. Listing a deal's contacts enumerates contacts, so it
 * needs `contact:list` (authorized first, with the policy's list constraint
 * applied to the linked contacts) and `deal:read` on the deal (else
 * `DEAL_NOT_FOUND`); every listed contact must pass `contact:read`
 * (ADR 0025). The join table has no `scopeId`: the deal and the contacts are
 * loaded in the access's scope.
 */
export async function listDealContacts(
  access: CrmAccess,
  data: { dealId: string; limit?: number | undefined; cursor?: string | undefined },
): Promise<CrmPage<CrmDealContact>> {
  const contactsEnabled = access.options.modules.contacts;
  const grant = contactsEnabled ? await authorizeCrmList(access, "contact") : null;
  const deal = await findCrmRecord(access, { type: "deal", id: data.dealId, action: "deal:read" });
  if (!grant) return { items: [], nextCursor: null };
  const page = await findCrmRelatedPage<"contact", CrmDealContact>(access, grant, {
    model: CRM_MODELS.dealContact,
    where: [{ field: "dealId", value: deal.id }],
    targetField: "contactId",
    limit: data.limit,
    cursor: data.cursor,
  });
  return { items: page.items.map((item) => item.row), nextCursor: page.nextCursor };
}

/**
 * The deal links of one contact (`crmDealContact` rows: deal ids and roles),
 * oldest first — the reverse of `listDealContacts`. Listing a contact's
 * deals enumerates deals, so it needs `deal:list` (authorized first, with
 * the policy's list constraint applied to the linked deals) and
 * `contact:read` on the contact (else `CONTACT_NOT_FOUND`); every listed
 * deal must pass `deal:read` (ADR 0025). The join table has no `scopeId`:
 * the contact and the deals are loaded in the access's scope. Registered
 * only when the contacts and deals modules are both enabled.
 */
export async function listContactDeals(
  access: CrmAccess,
  data: { contactId: string; limit?: number | undefined; cursor?: string | undefined },
): Promise<CrmPage<CrmDealContact>> {
  const grant = await authorizeCrmList(access, "deal");
  const contact = await findCrmRecord(access, {
    type: "contact",
    id: data.contactId,
    action: "contact:read",
  });
  const page = await findCrmRelatedPage<"deal", CrmDealContact>(access, grant, {
    model: CRM_MODELS.dealContact,
    where: [{ field: "contactId", value: contact.id }],
    targetField: "dealId",
    limit: data.limit,
    cursor: data.cursor,
  });
  // Defense in depth: never return a link of another contact, even if an
  // adapter ignored a clause (deals are re-checked by findCrmRelatedPage).
  if (page.items.some((item) => item.row.contactId !== contact.id)) {
    throw new Error("listContactDeals: adapter returned a link of another contact");
  }
  return { items: page.items.map((item) => item.row), nextCursor: page.nextCursor };
}

/**
 * Query model (ADR 0033): deals matching a validated filter over standard
 * fields and custom attributes, one page. Same authorization as
 * `listDeals`: `deal:list` (with the policy's list constraint) and
 * `deal:read` on every returned deal.
 */
export async function queryDeals(
  access: CrmAccess,
  input: CrmQueryInput,
): Promise<CrmPage<CrmDeal>> {
  const page = await queryCrmRecords(access, "deal", input);
  const items = page.items as CrmDeal[];
  return { ...page, items: await attachAttributes(access, "deal", items) };
}
