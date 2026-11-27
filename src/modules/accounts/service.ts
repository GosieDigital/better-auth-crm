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
import type { CrmAccountBase } from "./types";

/**
 * Account business logic. Every function takes a `CrmAccess` (session +
 * server-resolved scope), so authorization and scope isolation go through
 * `core/access.ts` — never through ids or scopes taken from the input.
 *
 * An account is an independent CRM entity: `scopeId` comes from the access
 * and never changes; `ownerUserId` is an operator assignment guarded by
 * `account:assign`. Nothing references Better Auth organizations.
 */

/** Stored account; `lifecycleStage` is present when an account lifecycle is configured. */
export type StoredAccount = CrmAccountBase & { lifecycleStage?: string };

interface AccountProfile {
  description?: string | undefined;
  domain?: string | undefined;
  industry?: string | undefined;
  website?: string | undefined;
  phone?: string | undefined;
}

export interface CreateAccountData extends AccountProfile {
  name: string;
  ownerUserId?: string | undefined;
  lifecycleStage?: string | undefined;
}

export type UpdateAccountData = {
  accountId: string;
  name?: string | undefined;
  ownerUserId?: string | null | undefined;
  lifecycleStage?: string | undefined;
} & { [K in keyof AccountProfile]?: string | null | undefined };

export interface ListAccountsData {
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

function asEventAccount(account: StoredAccount): CrmEventMap["account.created"]["account"] {
  return account as CrmEventMap["account.created"]["account"];
}

/** The authenticated CRM operator performing the change; `null` for trusted calls. */
function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

function lifecycleOf(access: CrmAccess): ResolvedLifecycleModel | undefined {
  return access.options.lifecycle.models.account;
}

async function emitStageChanged(
  access: CrmAccess,
  account: StoredAccount,
  from: string | null,
): Promise<void> {
  if (account.lifecycleStage === undefined) return;
  await emitCrmEvent(access.options.events, "lifecycle.stageChanged", {
    model: "account",
    entity: "account",
    recordId: account.id,
    from,
    to: account.lifecycleStage,
  });
}

/**
 * Creates an account in the access's scope. An optional `ownerUserId` must be
 * an existing user and needs `account:assign` (with `targetUserId`).
 */
export async function createAccount(
  access: CrmAccess,
  data: CreateAccountData,
): Promise<StoredAccount> {
  // Authorization before any read.
  await authorizeCrmAction(access, { action: "account:create" });
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, {
      action: "account:assign",
      targetUserId: data.ownerUserId,
    });
    await assertBetterAuthUser(access, data.ownerUserId);
  }

  const lifecycle = lifecycleOf(access);
  const stage = lifecycle ? (data.lifecycleStage ?? lifecycle.defaultStage) : undefined;
  const { lifecycleStage: _ignored, ...fields } = data;

  const account = await access.adapter.transaction(async (trx) => {
    const created = await trx.create<Record<string, unknown>, StoredAccount>({
      model: CRM_MODELS.account,
      data: {
        ...fields,
        scopeId: access.scopeId,
        ...(stage !== undefined ? { lifecycleStage: stage } : {}),
      },
    });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      accountId: created.id,
      type: CRM_ACTIVITY_TYPES.accountCreated,
      properties: { stage: stage ?? null },
      actorUserId: actorOf(access),
    });
    return created;
  });

  await emitCrmEvent(access.options.events, "account.created", {
    account: asEventAccount(account),
  });
  await emitStageChanged(access, account, null);
  return account;
}

/** By CRM id within the scope. Missing, out-of-scope and denied → `ACCOUNT_NOT_FOUND`. */
export async function getAccount(
  access: CrmAccess,
  data: { accountId: string },
): Promise<StoredAccount> {
  return findCrmRecord(access, { type: "account", id: data.accountId, action: "account:read" });
}

/** Lists the accounts of the scope, authorized once with `account:list`. */
export async function listAccounts(
  access: CrmAccess,
  data: ListAccountsData,
): Promise<CrmPage<StoredAccount>> {
  await authorizeCrmAction(access, { action: "account:list" });
  const ranges: Where[] = [];
  if (data.createdAfter) {
    ranges.push({ field: "createdAt", operator: "gte", value: data.createdAfter });
  }
  if (data.createdBefore) {
    ranges.push({ field: "createdAt", operator: "lt", value: data.createdBefore });
  }
  return findCrmScopedPage<StoredAccount>(access, {
    model: CRM_MODELS.account,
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

export async function updateAccount(
  access: CrmAccess,
  data: UpdateAccountData,
): Promise<StoredAccount> {
  const current: StoredAccount = await findCrmRecord(access, {
    type: "account",
    id: data.accountId,
    action: "account:update",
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
      action: "account:assign",
      entity: crmEntityRef("account", current),
      targetUserId: data.ownerUserId ?? null,
    });
    if (data.ownerUserId) await assertBetterAuthUser(access, data.ownerUserId);
    update.ownerUserId = data.ownerUserId;
  }

  const lifecycle = lifecycleOf(access);
  const from = current.lifecycleStage ?? null;
  let stageChanged = false;
  if (lifecycle && data.lifecycleStage !== undefined && from === null) {
    // Row predates the account lifecycle: initial placement, not a transition.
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
    const account = await trx.update<StoredAccount>({
      model: CRM_MODELS.account,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
      update,
    });
    if (!account) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.ACCOUNT_NOT_FOUND);
    const base = { scopeId: access.scopeId, accountId: account.id, actorUserId };
    const fields = changes.filter((field) => field !== "lifecycleStage");
    if (fields.length > 0) {
      await recordActivity(trx, access.options, {
        ...base,
        type: CRM_ACTIVITY_TYPES.accountUpdated,
        properties: { fields },
      });
    }
    if (ownerChanged) {
      await recordActivity(trx, access.options, {
        ...base,
        type: CRM_ACTIVITY_TYPES.accountOwnerChanged,
        properties: { from: ownerFrom, to: account.ownerUserId ?? null },
      });
    }
    if (stageChanged && access.options.lifecycle.recordTransitions) {
      await recordActivity(trx, access.options, {
        ...base,
        type: CRM_ACTIVITY_TYPES.lifecycleStageChanged,
        properties: { model: "account", from, to: data.lifecycleStage as string },
      });
    }
    return account;
  });

  await emitCrmEvent(access.options.events, "account.updated", {
    account: asEventAccount(updated),
    changes,
  });
  if (stageChanged) await emitStageChanged(access, updated, from);
  return updated;
}

/** Records that point at an account and are **detached** (not deleted) with it. */
function detachedModels(access: CrmAccess): string[] {
  const { modules } = access.options;
  return [
    ...(modules.contacts ? [CRM_MODELS.contact] : []),
    ...(modules.deals ? [CRM_MODELS.deal] : []),
  ];
}

/** Rows that belong to the account and are deleted with it. */
function dependentModels(access: CrmAccess): string[] {
  const { modules } = access.options;
  return [
    ...(modules.activities ? [CRM_MODELS.activity] : []),
    ...(modules.notes ? [CRM_MODELS.note] : []),
    ...(modules.tags ? [CRM_MODELS.accountTag] : []),
  ];
}

/**
 * Hard delete, in one transaction:
 * - contacts and deals of the account are **kept** and detached
 *   (`accountId = null`), restricted to the same scope;
 * - the account's own activities, notes and tag assignments are deleted;
 * - then the account itself.
 * Done explicitly rather than via `ON DELETE` rules, which the memory and
 * MongoDB adapters do not enforce. Better Auth users are untouched.
 */
export async function deleteAccount(
  access: CrmAccess,
  data: { accountId: string },
): Promise<{ success: true }> {
  const account = await findCrmRecord(access, {
    type: "account",
    id: data.accountId,
    action: "account:delete",
  });
  await access.adapter.transaction(async (trx: DBTransactionAdapter) => {
    for (const model of detachedModels(access)) {
      await trx.updateMany({
        model,
        where: [{ field: "accountId", value: account.id }, ...crmScopeWhere(access)],
        update: { accountId: null },
      });
    }
    for (const model of dependentModels(access)) {
      await trx.deleteMany({ model, where: [{ field: "accountId", value: account.id }] });
    }
    await trx.delete({
      model: CRM_MODELS.account,
      where: [{ field: "id", value: account.id }, ...crmScopeWhere(access)],
    });
  });
  await emitCrmEvent(access.options.events, "account.deleted", {
    accountId: account.id,
    scopeId: account.scopeId,
  });
  return { success: true };
}
