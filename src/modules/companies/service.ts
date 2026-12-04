import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  assertCrmScopeUser,
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmEntityRef,
  crmScopeWhere,
  findCrmRecord,
  findCrmScopedPage,
} from "../../core/access";
import { CRM_ACTIVITY_TYPES, recordActivity } from "../../core/activity-log";
import { assertCrmRecordUnchanged, updateCrmRecordIf } from "../../core/compare-and-set";
import { CRM_ERROR_CODES } from "../../core/errors";
import { type CrmEventWriter, crmEventWriter } from "../../core/event-writer";
import type { CrmEventMap } from "../../core/events";
import {
  crmBeforeCreate,
  crmBeforeDelete,
  crmBeforeUpdate,
  crmHookGuard,
  hasCrmHook,
  runCrmAfterHooks,
} from "../../core/hooks";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { checkTransition } from "../../core/lifecycle/transitions";
import type { CrmPage } from "../../core/listing";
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
import type { CrmCompanyBase } from "./types";
import { createCompanyInputSchema, updateCompanyInputSchema } from "./validation";

/**
 * Company business logic. Every function takes a `CrmAccess` (session +
 * server-resolved scope), so authorization and scope isolation go through
 * `core/access.ts` — never through ids or scopes taken from the input.
 *
 * A company is an independent CRM entity: `scopeId` comes from the access
 * and never changes; `ownerUserId` is an operator assignment guarded by
 * `company:assign`. Nothing references Better Auth organizations.
 */

/** Stored company; `lifecycleStage` is present when a company lifecycle is configured. */
export type StoredCompany = CrmCompanyBase & { lifecycleStage?: string };

interface CompanyProfile {
  description?: string | undefined;
  domain?: string | undefined;
  industry?: string | undefined;
  website?: string | undefined;
  phone?: string | undefined;
}

export interface CreateCompanyData extends CompanyProfile {
  attributes?: Readonly<Record<string, unknown>> | undefined;
  name: string;
  ownerUserId?: string | undefined;
  lifecycleStage?: string | undefined;
}

export type UpdateCompanyData = {
  attributes?: Readonly<Record<string, unknown>> | undefined;
  companyId: string;
  name?: string | undefined;
  ownerUserId?: string | null | undefined;
  lifecycleStage?: string | undefined;
} & { [K in keyof CompanyProfile]?: string | null | undefined };

export interface ListCompaniesData {
  limit?: number | undefined;
  cursor?: string | undefined;
  ownerUserId?: string | undefined;
  domain?: string | undefined;
  industry?: string | undefined;
  lifecycleStage?: string | undefined;
  createdAfter?: Date | undefined;
  createdBefore?: Date | undefined;
}

/** Fields an update may change (besides the guarded `ownerUserId` and the stage). */
const PROFILE_FIELDS = ["name", "description", "domain", "industry", "website", "phone"] as const;

function asEventCompany(company: StoredCompany): CrmEventMap["company.created"]["company"] {
  return company as CrmEventMap["company.created"]["company"];
}

/** The authenticated CRM operator performing the change; `null` for trusted calls. */
function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

function lifecycleOf(access: CrmAccess): ResolvedLifecycleModel | undefined {
  return access.options.lifecycle.models.company;
}

async function recordStageChanged(
  events: CrmEventWriter,
  trx: DBTransactionAdapter,
  company: StoredCompany,
  from: string | null,
): Promise<void> {
  if (company.lifecycleStage === undefined) return;
  await events.record(trx, "lifecycle.stageChanged", {
    model: "company",
    entity: "company",
    recordId: company.id,
    from,
    to: company.lifecycleStage,
  });
}

/**
 * Creates a company in the access's scope. An optional `ownerUserId` must be
 * an existing user and needs `company:assign` (with `targetUserId`).
 */
export async function createCompany(
  access: CrmAccess,
  data: CreateCompanyData,
): Promise<StoredCompany> {
  // Authorization before any read.
  await authorizeCrmAction(access, { action: "company:create" });
  data = await crmBeforeCreate(access, "company", data, () =>
    createCompanyInputSchema(lifecycleOf(access)),
  );
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, {
      action: "company:assign",
      targetUserId: data.ownerUserId,
    });
    await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
  }

  const attributes = await prepareAttributeWrite(access, "company", data.attributes);

  const lifecycle = lifecycleOf(access);
  const stage = lifecycle ? (data.lifecycleStage ?? lifecycle.defaultStage) : undefined;
  const { lifecycleStage: _ignored, attributes: _attributes, ...fields } = data;

  const events = crmEventWriter(access);
  const company = await events.transaction(async (trx) => {
    // Re-check the owner inside the write (concurrent user deletion).
    if (data.ownerUserId !== undefined)
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
    const created = await trx.create<Record<string, unknown>, StoredCompany>({
      model: CRM_MODELS.company,
      data: withExplicitNulls(access.options, CRM_MODELS.company, {
        ...fields,
        scopeId: access.scopeId,
        ...(stage !== undefined ? { lifecycleStage: stage } : {}),
      }),
    });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      companyId: created.id,
      type: CRM_ACTIVITY_TYPES.companyCreated,
      properties: { stage: stage ?? null },
      actorUserId: actorOf(access),
    });
    // After the row: its creation is what serializes attribute writes.
    await writeAttributes(trx, access, created.id, attributes);
    const company = await attachRecordAttributes(access, "company", created, trx);
    await events.record(trx, "company.created", { company: asEventCompany(company) });
    await recordStageChanged(events, trx, company, null);
    return company;
  });
  await runCrmAfterHooks(access, "company", "afterCreate", { company });
  await events.emit();
  return company;
}

/** By CRM id within the scope. Missing, out-of-scope and denied → `COMPANY_NOT_FOUND`. */
export async function getCompany(
  access: CrmAccess,
  data: { companyId: string },
): Promise<StoredCompany> {
  const company = await findCrmRecord(access, {
    type: "company",
    id: data.companyId,
    action: "company:read",
  });
  return attachRecordAttributes(access, "company", company);
}

/**
 * Lists the companies of the scope: `company:list` (with the policy's list
 * constraint) and `company:read` on every returned company (ADR 0025).
 */
export async function listCompanies(
  access: CrmAccess,
  data: ListCompaniesData,
): Promise<CrmPage<StoredCompany>> {
  const grant = await authorizeCrmList(access, "company");
  const ranges: Where[] = [];
  if (data.createdAfter) {
    ranges.push({ field: "createdAt", operator: "gte", value: data.createdAfter });
  }
  if (data.createdBefore) {
    ranges.push({ field: "createdAt", operator: "lt", value: data.createdBefore });
  }
  const page = await findCrmScopedPage<"company", StoredCompany>(access, grant, {
    filters: {
      ownerUserId: data.ownerUserId,
      domain: data.domain,
      industry: data.industry,
      lifecycleStage: lifecycleOf(access) ? data.lifecycleStage : undefined,
    },
    where: ranges,
    sortBy: { field: "createdAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  return { ...page, items: await attachAttributes(access, "company", page.items) };
}

export async function updateCompany(
  access: CrmAccess,
  data: UpdateCompanyData,
): Promise<StoredCompany> {
  const current: StoredCompany = await findCrmRecord(access, {
    type: "company",
    id: data.companyId,
    action: "company:update",
  });
  // Hooks see the record with its custom attributes, loaded only for them.
  const previous =
    hasCrmHook(access, "company", "beforeUpdate") || hasCrmHook(access, "company", "afterUpdate")
      ? await attachRecordAttributes(access, "company", current)
      : current;
  data = await crmBeforeUpdate(access, "company", previous, data, "companyId", () =>
    updateCompanyInputSchema(lifecycleOf(access)),
  );

  const update: Record<string, unknown> = {};
  for (const field of PROFILE_FIELDS) {
    const value = data[field];
    if (value !== undefined && value !== (current[field] ?? null)) update[field] = value;
  }
  const ownerFrom = current.ownerUserId ?? null;
  const ownerChanged = data.ownerUserId !== undefined && data.ownerUserId !== ownerFrom;
  if (ownerChanged) {
    await authorizeCrmAction(access, {
      action: "company:assign",
      entity: crmEntityRef("company", current),
      targetUserId: data.ownerUserId ?? null,
    });
    if (data.ownerUserId)
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
    update.ownerUserId = data.ownerUserId;
  }

  const lifecycle = lifecycleOf(access);
  const from = current.lifecycleStage ?? null;
  let stageChanged = false;
  if (lifecycle && data.lifecycleStage !== undefined && from === null) {
    // Row predates the company lifecycle: initial placement, not a transition.
    update.lifecycleStage = data.lifecycleStage;
    stageChanged = true;
  } else if (lifecycle && data.lifecycleStage !== undefined && from !== null) {
    const check = checkTransition(lifecycle, from, data.lifecycleStage);
    if (check.allowed) {
      update.lifecycleStage = data.lifecycleStage;
      stageChanged = true;
    } else if (check.reason === "unknown_stage") {
      throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_STAGE);
    } else if (check.reason !== "same_stage") {
      throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_TRANSITION);
    }
  }

  // Attributes (see contacts/service.ts › updateContact).
  const prepared = await prepareAttributeWrite(access, "company", data.attributes);
  const stored = prepared
    ? ((await attachRecordAttributes(access, "company", current)).attributes ?? {})
    : {};
  const { write: attributeWrite, changes: attributeChanges } = diffAttributeWrite(prepared, stored);

  const changes = [...Object.keys(update), ...attributeChanges];
  if (changes.length === 0) return attachRecordAttributes(access, "company", current); // no-op
  if (Object.keys(update).length === 0) update.updatedAt = new Date(); // row lock

  const actorUserId = actorOf(access);
  const events = crmEventWriter(access);
  const updated = await events
    .transaction(async (trx) => {
      // Re-check a new owner inside the write (concurrent user deletion).
      if (ownerChanged && data.ownerUserId) {
        await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
      }
      // A stage change is compare-and-set (see contacts/service.ts › updateContact).
      const company = await updateCrmRecordIf<StoredCompany>(trx, {
        model: CRM_MODELS.company,
        where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
        update,
        guard: stageChanged ? { field: "lifecycleStage", expected: from } : undefined,
        expected: crmHookGuard(access, "company", "beforeUpdate", current),
        loaded: current,
        notFound: CRM_ERROR_CODES.COMPANY_NOT_FOUND,
        conflict: CRM_ERROR_CODES.STAGE_CONFLICT,
      });
      const base = { scopeId: access.scopeId, companyId: company.id, actorUserId };
      const fields = changes.filter((field) => field !== "lifecycleStage");
      if (fields.length > 0) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.companyUpdated,
          properties: { fields },
        });
      }
      if (ownerChanged) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.companyOwnerChanged,
          properties: { from: ownerFrom, to: company.ownerUserId ?? null },
        });
      }
      if (stageChanged && access.options.lifecycle.recordTransitions) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.lifecycleStageChanged,
          properties: { model: "company", from, to: data.lifecycleStage as string },
        });
      }
      await writeAttributes(trx, access, company.id, attributeWrite);
      const updated = await attachRecordAttributes(access, "company", company, trx);
      await events.record(trx, "company.updated", { company: asEventCompany(updated), changes });
      if (stageChanged) await recordStageChanged(events, trx, updated, from);
      return updated;
    })
    .catch((error: unknown) => {
      if (attributeWrite && isWriteConflict(error)) throw attributeConflict();
      throw error;
    });
  await runCrmAfterHooks(access, "company", "afterUpdate", {
    company: updated,
    previous,
    changes,
  });
  await events.emit();
  return updated;
}

/**
 * Hard delete, in one transaction, applying the schema's declared `onDelete`
 * actions for companies (`applyCrmDeleteActions`):
 * - contacts and deals of the company are **kept** and detached
 *   (`companyId`: `set null`), restricted to the same scope;
 * - the company's own timeline entries, notes and tag assignments are
 *   deleted (`cascade`);
 * - activity records linked to it are **kept** and detached (`set null`);
 * - then the company itself.
 * Done explicitly rather than relying on the database's foreign keys, which
 * the memory and MongoDB adapters do not enforce. Better Auth users are
 * untouched.
 */
export async function deleteCompany(
  access: CrmAccess,
  data: { companyId: string },
): Promise<{ success: true }> {
  const company = await findCrmRecord(access, {
    type: "company",
    id: data.companyId,
    action: "company:delete",
  });
  // Loaded before the delete: the attribute values are deleted with it.
  const deleted =
    hasCrmHook(access, "company", "beforeDelete") || hasCrmHook(access, "company", "afterDelete")
      ? await attachRecordAttributes(access, "company", company)
      : company;
  await crmBeforeDelete(access, "company", deleted);
  const expected = crmHookGuard(access, "company", "beforeDelete", company);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.company,
      where: [{ field: "id", value: company.id }, ...crmScopeWhere(access)],
      expected,
      notFound: CRM_ERROR_CODES.COMPANY_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.company,
      id: company.id,
      scopeId: company.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.company,
      where: [{ field: "id", value: company.id }, ...crmScopeWhere(access)],
    });
    await events.record(trx, "company.deleted", {
      companyId: company.id,
      scopeId: company.scopeId,
    });
  });
  await runCrmAfterHooks(access, "company", "afterDelete", { company: deleted });
  await events.emit();
  return { success: true };
}

/**
 * Query model (ADR 0033): companys matching a validated filter over standard
 * fields and custom attributes, one page. Same authorization as
 * `listCompanies`: `company:list` (with the policy's list constraint) and
 * `company:read` on every returned company.
 */
export async function queryCompanies(
  access: CrmAccess,
  input: CrmQueryInput,
): Promise<CrmPage<StoredCompany>> {
  const page = await queryCrmRecords(access, "company", input);
  const items = page.items as StoredCompany[];
  return { ...page, items: await attachAttributes(access, "company", items) };
}
