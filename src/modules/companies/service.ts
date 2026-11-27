import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  assertBetterAuthUser,
  authorizeCrmAction,
  type CrmAccess,
  crmEntityRef,
  crmScopeWhere,
  findCrmRecord,
  findCrmScopedPage,
} from "../../core/access";
import { CRM_ACTIVITY_TYPES, recordActivity } from "../../core/activity-log";
import { CRM_ERROR_CODES } from "../../core/errors";
import { type CrmEventMap, emitCrmEvent } from "../../core/events";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { checkTransition } from "../../core/lifecycle/transitions";
import type { CrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import type { CrmCompanyBase } from "./types";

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
  name: string;
  ownerUserId?: string | undefined;
  lifecycleStage?: string | undefined;
}

export type UpdateCompanyData = {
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

async function emitStageChanged(
  access: CrmAccess,
  company: StoredCompany,
  from: string | null,
): Promise<void> {
  if (company.lifecycleStage === undefined) return;
  await emitCrmEvent(access.options.events, "lifecycle.stageChanged", {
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
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, {
      action: "company:assign",
      targetUserId: data.ownerUserId,
    });
    await assertBetterAuthUser(access, data.ownerUserId);
  }

  const lifecycle = lifecycleOf(access);
  const stage = lifecycle ? (data.lifecycleStage ?? lifecycle.defaultStage) : undefined;
  const { lifecycleStage: _ignored, ...fields } = data;

  const company = await access.adapter.transaction(async (trx) => {
    const created = await trx.create<Record<string, unknown>, StoredCompany>({
      model: CRM_MODELS.company,
      data: {
        ...fields,
        scopeId: access.scopeId,
        ...(stage !== undefined ? { lifecycleStage: stage } : {}),
      },
    });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      companyId: created.id,
      type: CRM_ACTIVITY_TYPES.companyCreated,
      properties: { stage: stage ?? null },
      actorUserId: actorOf(access),
    });
    return created;
  });

  await emitCrmEvent(access.options.events, "company.created", {
    company: asEventCompany(company),
  });
  await emitStageChanged(access, company, null);
  return company;
}

/** By CRM id within the scope. Missing, out-of-scope and denied → `COMPANY_NOT_FOUND`. */
export async function getCompany(
  access: CrmAccess,
  data: { companyId: string },
): Promise<StoredCompany> {
  return findCrmRecord(access, { type: "company", id: data.companyId, action: "company:read" });
}

/** Lists the companies of the scope, authorized once with `company:list`. */
export async function listCompanies(
  access: CrmAccess,
  data: ListCompaniesData,
): Promise<CrmPage<StoredCompany>> {
  await authorizeCrmAction(access, { action: "company:list" });
  const ranges: Where[] = [];
  if (data.createdAfter) {
    ranges.push({ field: "createdAt", operator: "gte", value: data.createdAfter });
  }
  if (data.createdBefore) {
    ranges.push({ field: "createdAt", operator: "lt", value: data.createdBefore });
  }
  return findCrmScopedPage<StoredCompany>(access, {
    model: CRM_MODELS.company,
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
    if (data.ownerUserId) await assertBetterAuthUser(access, data.ownerUserId);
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

  const changes = Object.keys(update);
  if (changes.length === 0) return current; // idempotent no-op

  const actorUserId = actorOf(access);
  const updated = await access.adapter.transaction(async (trx) => {
    const company = await trx.update<StoredCompany>({
      model: CRM_MODELS.company,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
      update,
    });
    if (!company) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.COMPANY_NOT_FOUND);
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
    return company;
  });

  await emitCrmEvent(access.options.events, "company.updated", {
    company: asEventCompany(updated),
    changes,
  });
  if (stageChanged) await emitStageChanged(access, updated, from);
  return updated;
}

/** Records that point at a company and are **detached** (not deleted) with it. */
function detachedModels(access: CrmAccess): string[] {
  const { modules } = access.options;
  return [
    ...(modules.contacts ? [CRM_MODELS.contact] : []),
    ...(modules.deals ? [CRM_MODELS.deal] : []),
  ];
}

/** Rows that belong to the company and are deleted with it. */
function dependentModels(access: CrmAccess): string[] {
  const { modules } = access.options;
  return [
    ...(modules.activities ? [CRM_MODELS.activity] : []),
    ...(modules.notes ? [CRM_MODELS.note] : []),
    ...(modules.tags ? [CRM_MODELS.companyTag] : []),
  ];
}

/**
 * Hard delete, in one transaction:
 * - contacts and deals of the company are **kept** and detached
 *   (`companyId = null`), restricted to the same scope;
 * - the company's own activities, notes and tag assignments are deleted;
 * - then the company itself.
 * Done explicitly rather than via `ON DELETE` rules, which the memory and
 * MongoDB adapters do not enforce. Better Auth users are untouched.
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
  await access.adapter.transaction(async (trx: DBTransactionAdapter) => {
    for (const model of detachedModels(access)) {
      await trx.updateMany({
        model,
        where: [{ field: "companyId", value: company.id }, ...crmScopeWhere(access)],
        update: { companyId: null },
      });
    }
    for (const model of dependentModels(access)) {
      await trx.deleteMany({ model, where: [{ field: "companyId", value: company.id }] });
    }
    await trx.delete({
      model: CRM_MODELS.company,
      where: [{ field: "id", value: company.id }, ...crmScopeWhere(access)],
    });
  });
  await emitCrmEvent(access.options.events, "company.deleted", {
    companyId: company.id,
    scopeId: company.scopeId,
  });
  return { success: true };
}
