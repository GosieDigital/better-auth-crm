import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  authorizeCrmAction,
  type CrmAccess,
  findCrmRecord,
  findCrmSubjectRecord,
} from "../../core/access";
import { CRM_ACTIVITY_TYPES, recordActivity } from "../../core/activity-log";
import { CRM_ERROR_CODES } from "../../core/errors";
import { type CrmEventMap, emitCrmEvent } from "../../core/events";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { checkTransition } from "../../core/lifecycle/transitions";
import { type CrmPage, crmListWhere, findCrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import type { CrmContactBase } from "./types";

/**
 * Contact business logic. Every function takes a `CrmAccess` (built by the
 * endpoint from the session), so authorization and tenant scoping are applied
 * here through `core/access.ts` — never by trusting ids from the input.
 *
 * Tenant of a contact = its `userId`. It is set once at creation and is not
 * part of the update schema.
 */

/** Stored contact; `lifecycleStage` is present when a contact lifecycle is configured. */
export type StoredContact = CrmContactBase & { lifecycleStage?: string };

export interface CreateContactData {
  userId: string;
  ownerUserId?: string | undefined;
  jobTitle?: string | undefined;
  phone?: string | undefined;
  description?: string | undefined;
  lifecycleStage?: string | undefined;
}

export interface UpdateContactData {
  contactId: string;
  ownerUserId?: string | null | undefined;
  jobTitle?: string | null | undefined;
  phone?: string | null | undefined;
  description?: string | null | undefined;
  lifecycleStage?: string | undefined;
}

export interface ListContactsData {
  limit?: number | undefined;
  cursor?: string | undefined;
  ownerUserId?: string | undefined;
  lifecycleStage?: string | undefined;
  createdAfter?: Date | undefined;
  createdBefore?: Date | undefined;
}

/** Fields an update may change. Anything else is stripped by the schema. */
const MUTABLE_FIELDS = ["ownerUserId", "jobTitle", "phone", "description"] as const;

/**
 * Internally events are untyped over the models (see `ResolvedCrmOptions.events`);
 * the stored row has `lifecycleStage` exactly when a contact lifecycle exists.
 */
function asEventContact(contact: StoredContact): CrmEventMap["contact.created"]["contact"] {
  return contact as CrmEventMap["contact.created"]["contact"];
}

function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

function lifecycleOf(access: CrmAccess): ResolvedLifecycleModel | undefined {
  return access.options.lifecycle.models.contact;
}

/** A referenced Better Auth user must exist; otherwise `INVALID_REFERENCE`. */
async function assertUserExists(access: CrmAccess, userId: string): Promise<void> {
  const user = await access.adapter.findOne<{ id: string }>({
    model: "user",
    where: [{ field: "id", value: userId }],
  });
  if (!user) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
}

async function emitStageChanged(
  access: CrmAccess,
  contact: StoredContact,
  from: string | null,
): Promise<void> {
  if (contact.lifecycleStage === undefined) return;
  await emitCrmEvent(access.options.events, "lifecycle.stageChanged", {
    model: "contact",
    entity: "contact",
    recordId: contact.id,
    from,
    to: contact.lifecycleStage,
  });
}

export async function createContact(
  access: CrmAccess,
  data: CreateContactData,
): Promise<StoredContact> {
  const subject = { userId: data.userId };
  // Authorization before any read: the response never reveals whether the
  // user or a contact exists unless the caller may create one for them.
  await authorizeCrmAction(access, { action: "contact:create", subject });
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, { action: "contact:assign", subject });
  }

  await assertUserExists(access, data.userId);
  if (data.ownerUserId !== undefined && data.ownerUserId !== data.userId) {
    await assertUserExists(access, data.ownerUserId);
  }
  // The unique index on `userId` is the final guard against races.
  const existing = await access.adapter.findOne<{ id: string }>({
    model: CRM_MODELS.contact,
    where: [{ field: "userId", value: data.userId }],
  });
  if (existing) throw APIError.from("CONFLICT", CRM_ERROR_CODES.CONTACT_ALREADY_EXISTS);

  const lifecycle = lifecycleOf(access);
  const stage = lifecycle ? (data.lifecycleStage ?? lifecycle.defaultStage) : undefined;
  const { lifecycleStage: _ignored, ...fields } = data;

  const contact = await access.adapter.transaction(async (trx) => {
    const created = await trx.create<Record<string, unknown>, StoredContact>({
      model: CRM_MODELS.contact,
      data: { ...fields, ...(stage !== undefined ? { lifecycleStage: stage } : {}) },
    });
    await recordActivity(trx, access.options, {
      contactId: created.id,
      type: CRM_ACTIVITY_TYPES.contactCreated,
      properties: { stage: stage ?? null },
      actorUserId: actorOf(access),
    });
    return created;
  });

  await emitCrmEvent(access.options.events, "contact.created", {
    contact: asEventContact(contact),
  });
  await emitStageChanged(access, contact, null);
  return contact;
}

/** By CRM id (missing and denied both → `CONTACT_NOT_FOUND`) or by user (`FORBIDDEN` first). */
export async function getContact(
  access: CrmAccess,
  data: { contactId?: string | undefined; userId?: string | undefined },
): Promise<StoredContact> {
  if (data.contactId !== undefined) {
    return findCrmRecord(access, { type: "contact", id: data.contactId, action: "contact:read" });
  }
  if (data.userId === undefined) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_SUBJECT);
  }
  return findCrmSubjectRecord(access, {
    subject: { userId: data.userId },
    action: "contact:read",
  }) as Promise<StoredContact>;
}

/**
 * Operator-wide list, authorized once with `contact:list` (no subject: a
 * contact's tenant is a single user, so there is no narrower list scope).
 * Filters can only narrow it.
 */
export async function listContacts(
  access: CrmAccess,
  data: ListContactsData,
): Promise<CrmPage<StoredContact>> {
  await authorizeCrmAction(access, { action: "contact:list" });
  const where = crmListWhere([], {
    ownerUserId: data.ownerUserId,
    lifecycleStage: lifecycleOf(access) ? data.lifecycleStage : undefined,
  });
  const ranges: Where[] = [];
  if (data.createdAfter) {
    ranges.push({
      field: "createdAt",
      operator: "gte",
      value: data.createdAfter,
      connector: "AND",
    });
  }
  if (data.createdBefore) {
    ranges.push({
      field: "createdAt",
      operator: "lt",
      value: data.createdBefore,
      connector: "AND",
    });
  }
  return findCrmPage<StoredContact>(access.adapter, {
    model: CRM_MODELS.contact,
    where: [...where, ...ranges],
    sortBy: { field: "createdAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
}

export async function updateContact(
  access: CrmAccess,
  data: UpdateContactData,
): Promise<StoredContact> {
  const current: StoredContact = await findCrmRecord(access, {
    type: "contact",
    id: data.contactId,
    action: "contact:update",
  });
  const subject = { userId: current.userId };

  const update: Record<string, unknown> = {};
  for (const field of MUTABLE_FIELDS) {
    const value = data[field];
    if (value !== undefined && value !== (current[field] ?? null)) update[field] = value;
  }
  if ("ownerUserId" in update) {
    await authorizeCrmAction(access, { action: "contact:assign", subject });
    if (update.ownerUserId !== null) await assertUserExists(access, update.ownerUserId as string);
  }

  const lifecycle = lifecycleOf(access);
  const from = current.lifecycleStage ?? null;
  let stageChanged = false;
  if (lifecycle && data.lifecycleStage !== undefined && from === null) {
    // Row predates the contact lifecycle: initial placement, not a transition.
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

  const updated = await access.adapter.transaction(async (trx) => {
    const contact = await trx.update<StoredContact>({
      model: CRM_MODELS.contact,
      where: [{ field: "id", value: current.id }],
      update,
    });
    if (!contact) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.CONTACT_NOT_FOUND);
    const fields = changes.filter((field) => field !== "lifecycleStage");
    if (fields.length > 0) {
      await recordActivity(trx, access.options, {
        contactId: contact.id,
        type: CRM_ACTIVITY_TYPES.contactUpdated,
        properties: { fields },
        actorUserId: actorOf(access),
      });
    }
    if (stageChanged && access.options.lifecycle.recordTransitions) {
      await recordActivity(trx, access.options, {
        contactId: contact.id,
        type: CRM_ACTIVITY_TYPES.lifecycleStageChanged,
        properties: { model: "contact", from, to: data.lifecycleStage as string },
        actorUserId: actorOf(access),
      });
    }
    return contact;
  });

  await emitCrmEvent(access.options.events, "contact.updated", {
    contact: asEventContact(updated),
    changes,
  });
  if (stageChanged) await emitStageChanged(access, updated, from);
  return updated;
}

/** Rows that reference a contact, per enabled module. */
function dependentModels(access: CrmAccess): { model: string; field: string }[] {
  const { modules } = access.options;
  return [
    ...(modules.activities ? [{ model: CRM_MODELS.activity, field: "contactId" }] : []),
    ...(modules.notes ? [{ model: CRM_MODELS.note, field: "contactId" }] : []),
    ...(modules.tags ? [{ model: CRM_MODELS.contactTag, field: "contactId" }] : []),
    ...(modules.deals ? [{ model: CRM_MODELS.dealContact, field: "contactId" }] : []),
  ];
}

/**
 * Hard delete. Dependent rows (activities, notes, tag assignments, deal
 * links) are deleted explicitly in the same transaction, so the result does
 * not depend on the database enforcing `ON DELETE CASCADE` (memory and
 * MongoDB adapters do not). The Better Auth user is untouched.
 */
export async function deleteContact(
  access: CrmAccess,
  data: { contactId: string },
): Promise<{ success: true }> {
  const contact = await findCrmRecord(access, {
    type: "contact",
    id: data.contactId,
    action: "contact:delete",
  });
  await access.adapter.transaction(async (trx: DBTransactionAdapter) => {
    for (const { model, field } of dependentModels(access)) {
      await trx.deleteMany({ model, where: [{ field, value: contact.id }] });
    }
    await trx.delete({ model: CRM_MODELS.contact, where: [{ field: "id", value: contact.id }] });
  });
  await emitCrmEvent(access.options.events, "contact.deleted", {
    contactId: contact.id,
    userId: contact.userId,
  });
  return { success: true };
}
