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
  findCrmRecordWhere,
  findCrmScopedPage,
} from "../../core/access";
import { CRM_ACTIVITY_TYPES, recordActivity } from "../../core/activity-log";
import {
  assertCrmRecordUnchanged,
  type CrmVersionGuard,
  updateCrmRecordIf,
  writeCrmRecordIf,
} from "../../core/compare-and-set";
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
  runCrmVetoHooks,
} from "../../core/hooks";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { checkTransition } from "../../core/lifecycle/transitions";
import type { CrmPage } from "../../core/listing";
import { queryCrmRecords } from "../../core/query/engine";
import type { CrmQueryInput } from "../../core/query/types";
import { withExplicitNulls } from "../../core/record-shape";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import type { CrmUserReferenceKind } from "../../core/scope";
import {
  CRM_ERASE_ACTIVITY_RECORDS_DEFAULT,
  type CrmContactActivityRecordErasure,
  type CrmEraseActivityRecords,
  crmContactActivityRecordErasure,
} from "../activities/erasure";
import {
  attachAttributes,
  attachRecordAttributes,
  attributeConflict,
  diffAttributeWrite,
  isWriteConflict,
  prepareAttributeWrite,
  writeAttributes,
} from "../custom-attributes/service";
import { crmContactEventErasure, findCrmContactDeletedEvent } from "../webhooks/erasure";
import type { CrmContactBase } from "./types";
import {
  createContactInputSchema,
  hasContactIdentifier,
  updateContactInputSchema,
} from "./validation";

/**
 * Contact business logic. Every function takes a `CrmAccess` (built by the
 * endpoint from the session and the server-resolved scope), so authorization
 * and scope isolation are applied through `core/access.ts` — never by
 * trusting ids from the input.
 *
 * A contact is independent of Better Auth identity:
 * - `scopeId` comes from the access, is set once and is never updatable;
 * - `ownerUserId` (assignment) and `linkedUserId` (identity link) are
 *   separate, optional, and each guarded by its own action;
 * - `companyId` (0..1) must reference a company of the same scope that the
 *   caller may read (`company:read`), in addition to the contact action.
 */

/** Stored contact; `lifecycleStage` is present when a contact lifecycle is configured. */
export type StoredContact = CrmContactBase & { lifecycleStage?: string };

interface ContactFields {
  firstName?: string | undefined;
  lastName?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  jobTitle?: string | undefined;
  description?: string | undefined;
}

export interface CreateContactData extends ContactFields {
  attributes?: Readonly<Record<string, unknown>> | undefined;
  ownerUserId?: string | undefined;
  linkedUserId?: string | undefined;
  companyId?: string | undefined;
  lifecycleStage?: string | undefined;
}

export type UpdateContactData = {
  contactId: string;
  ownerUserId?: string | null | undefined;
  companyId?: string | null | undefined;
  lifecycleStage?: string | undefined;
  attributes?: Readonly<Record<string, unknown>> | undefined;
} & { [K in keyof ContactFields]?: string | null | undefined };

export interface ListContactsData {
  limit?: number | undefined;
  cursor?: string | undefined;
  ownerUserId?: string | undefined;
  linkedUserId?: string | undefined;
  email?: string | undefined;
  companyId?: string | undefined;
  lifecycleStage?: string | undefined;
  createdAfter?: Date | undefined;
  createdBefore?: Date | undefined;
}

/** CRM fields an update may change (besides the guarded `ownerUserId`). */
const PROFILE_FIELDS = [
  "firstName",
  "lastName",
  "email",
  "phone",
  "jobTitle",
  "description",
] as const;

/**
 * Internally events are untyped over the models (see `ResolvedCrmOptions.events`);
 * the stored row has `lifecycleStage` exactly when a contact lifecycle exists.
 */
function asEventContact(contact: StoredContact): CrmEventMap["contact.created"]["contact"] {
  return contact as CrmEventMap["contact.created"]["contact"];
}

/** The authenticated CRM operator performing the change; `null` for trusted calls. */
function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

function lifecycleOf(access: CrmAccess): ResolvedLifecycleModel | undefined {
  return access.options.lifecycle.models.contact;
}

/** The Better Auth user references a contact create would store. */
function userReferences(
  data: Pick<CreateContactData, "ownerUserId" | "linkedUserId">,
): { userId: string; reference: CrmUserReferenceKind }[] {
  const users: { userId: string; reference: CrmUserReferenceKind }[] = [];
  if (data.ownerUserId !== undefined) users.push({ userId: data.ownerUserId, reference: "owner" });
  if (data.linkedUserId !== undefined) {
    users.push({ userId: data.linkedUserId, reference: "linkedUser" });
  }
  return users;
}

const userAlreadyLinked = () => APIError.from("CONFLICT", CRM_ERROR_CODES.USER_ALREADY_LINKED);

/**
 * `CONFLICT` / `USER_ALREADY_LINKED` if a contact in the scope is linked to
 * `userId`. Called before the write and again with the write's transaction
 * adapter: where transactions serialize writes (SQLite), the in-transaction
 * re-check excludes a concurrent link. Elsewhere it narrows the window, and
 * `isOnlyLinkedContact` settles the race after commit (roadmap P-15).
 */
async function assertUserNotLinked(
  access: CrmAccess,
  userId: string,
  adapter: Pick<DBTransactionAdapter, "findOne"> = access.adapter,
): Promise<void> {
  const existing = await adapter.findOne<{ id: string }>({
    model: CRM_MODELS.contact,
    where: [{ field: "linkedUserId", value: userId }, ...crmScopeWhere(access)],
  });
  if (existing) throw userAlreadyLinked();
}

/**
 * Post-commit guard of "one linked contact per user per scope" (roadmap
 * P-15). No portable unique index can express it (see `contacts/schema.ts`),
 * and on PostgreSQL and MySQL two transactions that each checked
 * "not linked" can both commit. So after its link committed, a request reads
 * the scope's contacts linked to `userId`: `false` if any other contact
 * holds the link, and the request must then undo its own write and answer
 * `409 USER_ALREADY_LINKED`.
 *
 * Of two racing links, the one that commits second always sees the first
 * here, so a duplicate never survives. If both see each other, both undo and
 * neither link remains: safe, and the caller can retry. A request only ever
 * undoes its own write, never another request's.
 */
async function isOnlyLinkedContact(
  access: CrmAccess,
  contactId: string,
  userId: string,
): Promise<boolean> {
  const linked = await access.adapter.findMany<{ id: string }>({
    model: CRM_MODELS.contact,
    where: [{ field: "linkedUserId", value: userId }, ...crmScopeWhere(access)],
    limit: 2,
  });
  return linked.every((contact) => contact.id === contactId);
}

/**
 * A company a contact is attached to must exist in the same scope and be
 * readable by the caller; otherwise `400 INVALID_REFERENCE` (also when the
 * companies module is disabled).
 */
async function assertCompanyReference(access: CrmAccess, companyId: string): Promise<void> {
  await assertCrmReference(access, { type: "company", id: companyId, action: "company:read" });
}

function assertIdentifiable(contact: Parameters<typeof hasContactIdentifier>[0]): void {
  if (!hasContactIdentifier(contact)) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.CONTACT_NAME_OR_EMAIL_REQUIRED);
  }
}

async function recordStageChanged(
  events: CrmEventWriter,
  trx: DBTransactionAdapter,
  contact: StoredContact,
  from: string | null,
): Promise<void> {
  if (contact.lifecycleStage === undefined) return;
  await events.record(trx, "lifecycle.stageChanged", {
    model: "contact",
    entity: "contact",
    recordId: contact.id,
    from,
    to: contact.lifecycleStage,
  });
}

/**
 * Sets a contact's `linkedUserId` to `to`, only while it still holds
 * `from` (the value the link or unlink was authorized against) and, with
 * `expected` (a hook saw the contact), is otherwise unchanged.
 * Deleted meanwhile → `404 CONTACT_NOT_FOUND`; changed → `409 LINK_CONFLICT`.
 */
function setLinkedUserIf(
  trx: Pick<DBTransactionAdapter, "update" | "findOne">,
  access: CrmAccess,
  loaded: StoredContact,
  from: string | null,
  to: string | null,
  expected?: CrmVersionGuard,
): Promise<StoredContact> {
  return updateCrmRecordIf<StoredContact>(trx, {
    model: CRM_MODELS.contact,
    where: [{ field: "id", value: loaded.id }, ...crmScopeWhere(access)],
    update: { linkedUserId: to },
    guard: { field: "linkedUserId", expected: from },
    expected,
    loaded,
    notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
    conflict: CRM_ERROR_CODES.LINK_CONFLICT,
  });
}

/**
 * Creates a standalone contact in the access's scope. No Better Auth user is
 * created, required or modified. Optional `ownerUserId` / `linkedUserId` must
 * reference existing users of the scope and need `contact:assign` /
 * `contact:link`.
 */
export async function createContact(
  access: CrmAccess,
  data: CreateContactData,
): Promise<StoredContact> {
  // Authorization before any read: nothing about users or contacts is
  // revealed unless the caller may create contacts in this scope.
  await authorizeCrmAction(access, { action: "contact:create" });
  // Before the assign / link checks, so a hook's replacement is authorized.
  data = await crmBeforeCreate(access, "contact", data, () =>
    createContactInputSchema(lifecycleOf(access)),
  );
  if (data.ownerUserId !== undefined) {
    await authorizeCrmAction(access, {
      action: "contact:assign",
      targetUserId: data.ownerUserId,
    });
  }
  if (data.linkedUserId !== undefined) {
    await authorizeCrmAction(access, { action: "contact:link", targetUserId: data.linkedUserId });
  }
  assertIdentifiable(data);

  // Owner and linked user must exist and belong to the scope (ADR 0026);
  // each reference is checked on its own (a scope may treat them differently).
  const users = userReferences(data);
  for (const user of users) await assertCrmScopeUser(access, user);
  if (data.linkedUserId !== undefined) await assertUserNotLinked(access, data.linkedUserId);
  if (data.companyId !== undefined) await assertCompanyReference(access, data.companyId);
  const attributes = await prepareAttributeWrite(access, "contact", data.attributes);

  const lifecycle = lifecycleOf(access);
  const stage = lifecycle ? (data.lifecycleStage ?? lifecycle.defaultStage) : undefined;
  const { lifecycleStage: _ignored, attributes: _attributes, ...fields } = data;

  // With a linked user, the write may still be undone after its commit (P-15
  // check below): its events are held until then (core/event-writer.ts).
  const events = crmEventWriter(access, { hold: data.linkedUserId !== undefined });
  const contact = await events.transaction(async (trx) => {
    // Re-check every referenced record inside the write (concurrent deletes).
    for (const user of users) await assertCrmScopeUser(access, user, trx);
    if (data.linkedUserId !== undefined) await assertUserNotLinked(access, data.linkedUserId, trx);
    if (data.companyId !== undefined) {
      await assertCrmRecordInScope(trx, access, { type: "company", id: data.companyId });
    }
    const created = await trx.create<Record<string, unknown>, StoredContact>({
      model: CRM_MODELS.contact,
      data: withExplicitNulls(access.options, CRM_MODELS.contact, {
        ...fields,
        // Stored explicitly, `null` when unlinked: linking compare-and-sets
        // on `linkedUserId = null`, which some adapters (Better Auth 1.6's
        // memory adapter) do not match against a missing field.
        linkedUserId: data.linkedUserId ?? null,
        scopeId: access.scopeId,
        ...(stage !== undefined ? { lifecycleStage: stage } : {}),
      }),
    });
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      contactId: created.id,
      type: CRM_ACTIVITY_TYPES.contactCreated,
      properties: { stage: stage ?? null },
      actorUserId: actorOf(access),
    });
    if (created.linkedUserId) {
      await recordActivity(trx, access.options, {
        scopeId: access.scopeId,
        contactId: created.id,
        type: CRM_ACTIVITY_TYPES.contactLinked,
        properties: { userId: created.linkedUserId },
        actorUserId: actorOf(access),
      });
    }
    // After the row: its creation is what serializes attribute writes.
    await writeAttributes(trx, access, created.id, attributes);
    const contact = await attachRecordAttributes(access, "contact", created, trx);
    await events.record(trx, "contact.created", { contact: asEventContact(contact) });
    if (contact.linkedUserId) {
      await events.record(trx, "contact.linked", {
        contact: asEventContact(contact),
        userId: contact.linkedUserId,
      });
    }
    await recordStageChanged(events, trx, contact, null);
    return contact;
  });

  if (
    contact.linkedUserId &&
    !(await isOnlyLinkedContact(access, contact.id, contact.linkedUserId))
  ) {
    // A concurrent request linked the same user (P-15): undo this create
    // entirely, so the failed request leaves nothing behind. No event was
    // emitted or dispatched: its outbox rows are still held, and go with the
    // contact. The id was never returned.
    await access.adapter.transaction(async (trx: DBTransactionAdapter) => {
      await events.discard(trx);
      await applyCrmDeleteActions(trx, access.options, {
        model: CRM_MODELS.contact,
        id: contact.id,
        scopeId: contact.scopeId,
      });
      await trx.delete({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }, ...crmScopeWhere(access)],
      });
    });
    throw userAlreadyLinked();
  }

  await events.release();
  await runCrmAfterHooks(access, "contact", "afterCreate", { contact });
  await events.emit();
  return contact;
}

/**
 * By CRM id, or by the Better Auth user the contact is linked to — both
 * within the access's scope. Missing, out-of-scope and denied all produce
 * `CONTACT_NOT_FOUND`.
 */
export async function getContact(
  access: CrmAccess,
  data: { contactId?: string | undefined; linkedUserId?: string | undefined },
): Promise<StoredContact> {
  if (data.contactId !== undefined) {
    const contact = await findCrmRecord(access, {
      type: "contact",
      id: data.contactId,
      action: "contact:read",
    });
    return attachRecordAttributes(access, "contact", contact);
  }
  if (data.linkedUserId === undefined) {
    throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.CONTACT_NOT_FOUND);
  }
  const contact = await findCrmRecordWhere(access, {
    type: "contact",
    action: "contact:read",
    where: [{ field: "linkedUserId", value: data.linkedUserId }],
  });
  return attachRecordAttributes(access, "contact", contact);
}

/**
 * Lists the contacts of the access's scope. `contact:list` is authorized
 * first; the policy's list constraint and the filters are AND-ed with the
 * scope (they can only narrow it), and every returned contact must pass
 * `contact:read` (ADR 0025).
 */
export async function listContacts(
  access: CrmAccess,
  data: ListContactsData,
): Promise<CrmPage<StoredContact>> {
  const grant = await authorizeCrmList(access, "contact");
  // Without the companies module no contact has a company: the filter matches
  // nothing (it must never be dropped, which would widen the result).
  if (data.companyId !== undefined && !access.options.modules.companies) {
    return { items: [], nextCursor: null };
  }
  const filters = {
    ownerUserId: data.ownerUserId,
    linkedUserId: data.linkedUserId,
    email: data.email,
    companyId: data.companyId,
    lifecycleStage: lifecycleOf(access) ? data.lifecycleStage : undefined,
  };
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
  const page = await findCrmScopedPage<"contact", StoredContact>(access, grant, {
    filters,
    where: ranges,
    sortBy: { field: "createdAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  return { ...page, items: await attachAttributes(access, "contact", page.items) };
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
  // Hooks see the record with its custom attributes, loaded only for them.
  const previous =
    hasCrmHook(access, "contact", "beforeUpdate") || hasCrmHook(access, "contact", "afterUpdate")
      ? await attachRecordAttributes(access, "contact", current)
      : current;
  data = await crmBeforeUpdate(access, "contact", previous, data, "contactId", () =>
    updateContactInputSchema(lifecycleOf(access)),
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
      action: "contact:assign",
      entity: crmEntityRef("contact", current),
      targetUserId: data.ownerUserId ?? null,
    });
    if (data.ownerUserId) {
      await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" });
    }
    update.ownerUserId = data.ownerUserId;
  }
  const companyFrom = current.companyId ?? null;
  const companyChanged = data.companyId !== undefined && data.companyId !== companyFrom;
  if (companyChanged) {
    if (data.companyId) await assertCompanyReference(access, data.companyId);
    update.companyId = data.companyId;
  }
  assertIdentifiable({ ...current, ...update });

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

  // Attributes: validated against the scope's definitions; only values that
  // differ from the stored ones are written.
  const prepared = await prepareAttributeWrite(access, "contact", data.attributes);
  const stored = prepared
    ? ((await attachRecordAttributes(access, "contact", current)).attributes ?? {})
    : {};
  const { write: attributeWrite, changes: attributeChanges } = diffAttributeWrite(prepared, stored);

  const changes = [...Object.keys(update), ...attributeChanges];
  if (changes.length === 0) return attachRecordAttributes(access, "contact", current); // no-op
  // Attribute-only change: still write the row, which serializes concurrent
  // attribute writes to this contact (see writeAttributes).
  if (Object.keys(update).length === 0) update.updatedAt = new Date();

  const actorUserId = actorOf(access);
  const events = crmEventWriter(access);
  const updated = await events
    .transaction(async (trx) => {
      // Re-check every newly referenced record inside the write (concurrent deletes).
      if (ownerChanged && data.ownerUserId) {
        await assertCrmScopeUser(access, { userId: data.ownerUserId, reference: "owner" }, trx);
      }
      if (companyChanged && data.companyId) {
        await assertCrmRecordInScope(trx, access, { type: "company", id: data.companyId });
      }
      // A stage change is compare-and-set: the transition was validated against
      // `from`, so the whole update applies only while the contact is still in
      // `from` — a final stage reached by a concurrent request is never left,
      // and nothing of this request is written (409 STAGE_CONFLICT).
      const contact = await updateCrmRecordIf<StoredContact>(trx, {
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
        update,
        guard: stageChanged ? { field: "lifecycleStage", expected: from } : undefined,
        expected: crmHookGuard(access, "contact", "beforeUpdate", current),
        loaded: current,
        notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
        conflict: CRM_ERROR_CODES.STAGE_CONFLICT,
      });
      const base = { scopeId: access.scopeId, contactId: contact.id, actorUserId };
      const fields = changes.filter((field) => field !== "lifecycleStage");
      if (fields.length > 0) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.contactUpdated,
          properties: { fields },
        });
      }
      if (ownerChanged) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.contactOwnerChanged,
          properties: { from: ownerFrom, to: contact.ownerUserId ?? null },
        });
      }
      if (companyChanged) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.contactCompanyChanged,
          properties: { from: companyFrom, to: contact.companyId ?? null },
        });
      }
      if (stageChanged && access.options.lifecycle.recordTransitions) {
        await recordActivity(trx, access.options, {
          ...base,
          type: CRM_ACTIVITY_TYPES.lifecycleStageChanged,
          properties: { model: "contact", from, to: data.lifecycleStage as string },
        });
      }
      await writeAttributes(trx, access, contact.id, attributeWrite);
      const updated = await attachRecordAttributes(access, "contact", contact, trx);
      await events.record(trx, "contact.updated", { contact: asEventContact(updated), changes });
      if (stageChanged) await recordStageChanged(events, trx, updated, from);
      return updated;
    })
    .catch((error: unknown) => {
      if (attributeWrite && isWriteConflict(error)) throw attributeConflict();
      throw error;
    });
  await runCrmAfterHooks(access, "contact", "afterUpdate", {
    contact: updated,
    previous,
    changes,
  });
  await events.emit();
  return updated;
}

/**
 * Links a contact to an existing Better Auth user. Needs `contact:update` on
 * the contact (else `CONTACT_NOT_FOUND`) and `contact:link` with the target
 * user (else `FORBIDDEN`); the user must exist and belong to the scope (else
 * `INVALID_REFERENCE`). Only the contact row changes: the user's data is
 * read for existence only and never modified. Linking the same user again
 * is a no-op; re-linking to a different user requires unlinking first.
 * Compare-and-set: a link made concurrently is never overwritten
 * (`409 LINK_CONFLICT`); unlinking likewise only clears the link it read.
 */
export async function linkContactUser(
  access: CrmAccess,
  data: { contactId: string; userId: string },
): Promise<StoredContact> {
  const current: StoredContact = await findCrmRecord(access, {
    type: "contact",
    id: data.contactId,
    action: "contact:update",
  });
  await authorizeCrmAction(access, {
    action: "contact:link",
    entity: crmEntityRef("contact", current),
    targetUserId: data.userId,
  });
  if (current.linkedUserId === data.userId) {
    return attachRecordAttributes(access, "contact", current);
  }
  if (current.linkedUserId) {
    throw APIError.from("CONFLICT", CRM_ERROR_CODES.CONTACT_ALREADY_LINKED);
  }
  const linkedUser = { userId: data.userId, reference: "linkedUser" } as const;
  await assertCrmScopeUser(access, linkedUser);
  await assertUserNotLinked(access, data.userId);
  const hooked =
    hasCrmHook(access, "contact", "beforeLinkUser") ||
    hasCrmHook(access, "contact", "afterLinkUser");
  const before = hooked ? await attachRecordAttributes(access, "contact", current) : current;
  await runCrmVetoHooks(access, "contact", "beforeLinkUser", {
    contact: before,
    userId: data.userId,
  });
  const expected = crmHookGuard(access, "contact", "beforeLinkUser", current);

  // The link may still be undone after its commit (P-15 check below): its
  // events are held until then (core/event-writer.ts).
  const events = crmEventWriter(access, { hold: true });
  const { contact: linked, entry } = await events.transaction(async (trx) => {
    // Re-checked at the write: concurrent user deletion or membership removal,
    // and a concurrent link of the same user to another contact.
    await assertCrmScopeUser(access, linkedUser, trx);
    await assertUserNotLinked(access, data.userId, trx);
    // Compare-and-set: the link was authorized against an unlinked contact,
    // so it applies only while the contact is still unlinked — a concurrent
    // link is never overwritten (409 LINK_CONFLICT).
    const contact = await setLinkedUserIf(trx, access, current, null, data.userId, expected);
    const entry = await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      contactId: contact.id,
      type: CRM_ACTIVITY_TYPES.contactLinked,
      properties: { userId: data.userId },
      actorUserId: actorOf(access),
    });
    // The timeline entry is kept for the post-commit P-15 check below, which
    // deletes it again if this link has to be undone.
    const linked = await attachRecordAttributes(access, "contact", contact, trx);
    await events.record(trx, "contact.linked", {
      contact: asEventContact(linked),
      userId: data.userId,
    });
    return { contact: linked, entry };
  });

  if (!(await isOnlyLinkedContact(access, linked.id, data.userId))) {
    // A concurrent request linked the same user to another contact (P-15):
    // undo this link, its timeline entry and its (still held) events, while
    // it is still in place.
    const undone = await access.adapter.transaction(async (trx) => {
      const byId = [{ field: "id", value: linked.id }, ...crmScopeWhere(access)];
      const latest = await trx.findOne<{ linkedUserId: string | null; version?: unknown }>({
        model: CRM_MODELS.contact,
        where: byId,
      });
      if (latest?.linkedUserId !== data.userId) {
        // Already changed or deleted: this link's event stays recorded.
        return false;
      }
      await events.discard(trx);
      // Clears only this request's link, and counts as a write (version).
      await writeCrmRecordIf(trx, {
        model: CRM_MODELS.contact,
        where: byId,
        update: { linkedUserId: null },
        guard: { field: "linkedUserId", expected: data.userId },
        loaded: latest,
      });
      if (entry) {
        await trx.delete({
          model: CRM_MODELS.activity,
          where: [{ field: "id", value: entry.id }, ...crmScopeWhere(access)],
        });
      }
      return true;
    });
    // Not undone (the link already changed): its events are final.
    if (!undone) await events.release();
    throw userAlreadyLinked();
  }

  await events.release();
  await runCrmAfterHooks(access, "contact", "afterLinkUser", {
    contact: linked,
    userId: data.userId,
  });
  await events.emit();
  return linked;
}

/**
 * Removes a contact's link to its Better Auth user. Same authorization as
 * linking (`targetUserId: null`). The user and the contact both remain.
 * Unlinking an unlinked contact is a no-op.
 */
export async function unlinkContactUser(
  access: CrmAccess,
  data: { contactId: string },
): Promise<StoredContact> {
  const current: StoredContact = await findCrmRecord(access, {
    type: "contact",
    id: data.contactId,
    action: "contact:update",
  });
  await authorizeCrmAction(access, {
    action: "contact:link",
    entity: crmEntityRef("contact", current),
    targetUserId: null,
  });
  const previous = current.linkedUserId;
  if (!previous) return attachRecordAttributes(access, "contact", current);
  const hooked =
    hasCrmHook(access, "contact", "beforeUnlinkUser") ||
    hasCrmHook(access, "contact", "afterUnlinkUser");
  const before = hooked ? await attachRecordAttributes(access, "contact", current) : current;
  await runCrmVetoHooks(access, "contact", "beforeUnlinkUser", {
    contact: before,
    userId: previous,
  });
  const expected = crmHookGuard(access, "contact", "beforeUnlinkUser", current);

  const events = crmEventWriter(access);
  const unlinked = await events.transaction(async (trx) => {
    // Compare-and-set: unlinking was authorized against the link to
    // `previous`; a link changed meanwhile (e.g. to another user) is never
    // cleared by this request (409 LINK_CONFLICT).
    const contact = await setLinkedUserIf(trx, access, current, previous, null, expected);
    await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      contactId: contact.id,
      type: CRM_ACTIVITY_TYPES.contactUnlinked,
      properties: { userId: previous },
      actorUserId: actorOf(access),
    });
    const unlinked = await attachRecordAttributes(access, "contact", contact, trx);
    await events.record(trx, "contact.unlinked", {
      contact: asEventContact(unlinked),
      userId: previous,
    });
    return unlinked;
  });
  await runCrmAfterHooks(access, "contact", "afterUnlinkUser", {
    contact: unlinked,
    userId: previous,
  });
  await events.emit();
  return unlinked;
}

/**
 * Runs one step of the outbox erasure. A failure is reported as the fixed
 * `500 CONTACT_ERASURE_FAILED`: a database error can quote stored values
 * (payload data), so its message never reaches the caller, and only its
 * class name and code are logged. The deletion is never reported as
 * successful after a failed step (legal §16.2 point 3).
 */
async function erasing<T>(
  access: CrmAccess,
  step: () => Promise<T> | undefined,
): Promise<T | undefined> {
  try {
    return await step();
  } catch (error) {
    if (error instanceof APIError) throw error;
    const name = error instanceof Error ? error.name : typeof error;
    const code = (error as { code?: unknown } | null)?.code;
    access.logger?.error?.(
      `[crm] contacts: erasing a deleted contact's webhook events failed (${name}${
        typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? ` ${code}` : ""
      })`,
    );
    throw APIError.from("INTERNAL_SERVER_ERROR", CRM_ERROR_CODES.CONTACT_ERASURE_FAILED);
  }
}

/**
 * Hard delete. The schema's declared `onDelete` actions for contacts
 * (timeline entries, notes, tag assignments and deal links: `cascade`;
 * linked activity records are kept and detached: `set null`) are applied
 * explicitly in the same transaction (`applyCrmDeleteActions`), so the result
 * does not depend on the database enforcing foreign keys (memory and MongoDB
 * adapters do not). Deals, tags, companies, the scope and any linked
 * or owning Better Auth user are untouched.
 *
 * With webhooks enabled, the contact's stored webhook events (R-01:
 * `contact.created/updated/linked/unlinked`, and notes and activities about
 * the contact) are erased: their payload is replaced by a marker holding
 * only the contact id and their pending deliveries are canceled
 * (`webhooks/erasure.ts`). In the `"transactional"` outbox mode this happens
 * in the delete's transaction; in `"best-effort"` mode before and after it,
 * and any failure is reported, never a partial success. A failure after the
 * delete has committed is reported only after the after-delete hooks and
 * the in-process event handlers have run.
 */
export async function deleteContact(
  access: CrmAccess,
  data: { contactId: string },
): Promise<{ success: true }> {
  await deleteContactErasing(access, data);
  return { success: true };
}

/**
 * `deleteContact`, reporting how many stored events matched the erasure and
 * whether `contact.deleted` was written to the outbox.
 */
async function deleteContactErasing(
  access: CrmAccess,
  data: { contactId: string },
  activities?: CrmContactActivityRecordErasure,
  /** `"erasure"` only from `crmEraseContact` (Q-03 D); never from `crmDeleteContact`. */
  reason?: "erasure",
): Promise<{ eventsErased: number; deletedEventRecorded: boolean }> {
  const contact = await findCrmRecord(access, {
    type: "contact",
    id: data.contactId,
    action: "contact:delete",
  });
  // Loaded before the delete: the attribute values are deleted with it.
  const deleted =
    hasCrmHook(access, "contact", "beforeDelete") || hasCrmHook(access, "contact", "afterDelete")
      ? await attachRecordAttributes(access, "contact", contact)
      : contact;
  await crmBeforeDelete(access, "contact", deleted);
  const expected = crmHookGuard(access, "contact", "beforeDelete", contact);
  const events = crmEventWriter(access);
  const webhooks = access.options.webhooks;
  // R-01: the contact's stored webhook events are erased with it.
  const erasure = webhooks
    ? crmContactEventErasure(
        access.adapter,
        { scopeId: contact.scopeId, contactId: contact.id },
        webhooks,
      )
    : undefined;
  const bestEffort = webhooks?.outbox === "best-effort";
  let deletedEventRecorded = false;
  /** A failure after the contact was deleted for good (reported as a 500). */
  let failure: unknown;
  // `crmEraseContact` only (IMP-05): a veto of an activity-record hook
  // fails the call before anything is written.
  await activities?.prepare();
  await erasing(access, () => erasure?.discover());
  if (bestEffort) await erasing(access, () => erasure?.redactDiscovered());
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.contact,
      where: [{ field: "id", value: contact.id }, ...crmScopeWhere(access)],
      expected,
      notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
    });
    // `crmEraseContact` only: while the records still name the contact.
    await activities?.inTransaction(trx, events);
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.contact,
      id: contact.id,
      scopeId: contact.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.contact,
      where: [{ field: "id", value: contact.id }, ...crmScopeWhere(access)],
    });
    const afterRowDelete = async () => {
      deletedEventRecorded = await events.record(trx, "contact.deleted", {
        contactId: contact.id,
        scopeId: contact.scopeId,
        ...(reason === undefined ? {} : { reason }),
      });
      // After the contact row is gone (AUD-015-A01 (b)): with enforced
      // foreign keys, a concurrent writer of an event about the contact waits
      // for this transaction and then fails.
      await erasing(access, () => erasure?.eraseIn(trx));
    };
    // A real transaction rolls the delete back on a failure. An adapter
    // without transactions (Better Auth passes the adapter itself; only the
    // best-effort outbox allows one) has deleted the contact for good: the
    // failure is kept, the callback returns so the recorded event is kept,
    // and the hooks and handlers below still run before the 500 (IMP-20,
    // legal §38).
    if ((trx as unknown) !== access.adapter) return afterRowDelete();
    try {
      await erasing(access, afterRowDelete);
    } catch (error) {
      failure = error;
    }
  });
  // Best-effort mode: rows written while the delete ran (30 §3.5).
  if (bestEffort) {
    try {
      await erasing(access, () => erasure?.finalPass());
    } catch (error) {
      failure ??= error;
    }
  }
  await activities?.afterCommit();
  if (failure === undefined) {
    await runCrmAfterHooks(access, "contact", "afterDelete", { contact: deleted });
    await events.emit();
    return { eventsErased: erasure?.erasedCount ?? 0, deletedEventRecorded };
  }
  // The delete is final: after-delete hooks and in-process handlers still
  // learn of it (`contact.deleted`, legal §18.3 H-1, §38) before the
  // incomplete erasure is reported. A `contact.deleted` whose recording
  // failed was never queued, so no handler receives it (legal §38.4). The
  // recovery (`crmEraseContact`) finds the recorded `contact.deleted` and
  // does not emit it again.
  try {
    await runCrmAfterHooks(access, "contact", "afterDelete", { contact: deleted });
  } catch (error) {
    // The erasure failure is what the caller must act on; the hook's error
    // is logged by class name only (no personal data).
    access.logger?.error?.(
      `[crm] contacts: an afterDelete hook failed after an incomplete erasure (${
        error instanceof Error ? error.name : typeof error
      })`,
    );
  }
  await events.emit();
  throw failure;
}

/** Result of `crmEraseContact`. */
export interface CrmEraseContactResult {
  success: true;
  /** The contact existed in the scope and was deleted by this call. */
  contactDeleted: boolean;
  /**
   * How many of the scope's stored webhook events about the contact id this
   * call matched (and left holding the erasure marker), including events
   * already erased by an earlier call. `0` with webhooks disabled.
   */
  eventsErased: number;
  /**
   * This call stored a `contact.deleted` event (with `reason: "erasure"`)
   * in the webhook outbox. The outbox stores it only when an enabled
   * webhook of the scope subscribes to `contact.deleted` (or `"*"`);
   * `false` otherwise, when the outbox already held one with
   * `reason: "erasure"` for the id, or with webhooks disabled. In-process
   * `events` handlers are notified by the delete itself, never by a
   * recovery call.
   */
  deletedEventRecorded: boolean;
  /**
   * Activity records this call deleted: those whose only subject was the
   * contact (`activityRecords: "erase"`). `0` with `"keep"`, when the
   * contact did not exist, or without the activities module.
   */
  activityRecordsDeleted: number;
  /**
   * Activity records this call kept for their company or deal link, with
   * their free text replaced and the contact link cleared.
   */
  activityRecordsRedacted: number;
  /**
   * The `activityRecords` mode the call ran with (AQ-04): `"keep"` is a
   * retention exception, not an erasure of the records' text. On a call
   * that finds no contact, `0`/`0` means the records could not be found,
   * not that none existed.
   */
  activityRecords: CrmEraseActivityRecords;
}

/**
 * Server-only erasure of a contact (`crmEraseContact`; R-01, legal §16.2,
 * §17.6). Trusted code names the scope; the `authorize` policy is not
 * consulted.
 *
 * - **The contact exists in the scope:** it is deleted exactly as by
 *   `crmDeleteContact` (dependent rows, outbox erasure, `contact.deleted`),
 *   and the event carries `reason: "erasure"`.
 *   Its activity records follow `activityRecords` (R-06, legal §15 Q-L-01;
 *   `modules/activities/erasure.ts`): with `"erase"` (the default) a record
 *   whose only subject is the contact is deleted, and a record also linked
 *   to a company or deal keeps those links with its free text replaced and
 *   its contact link cleared; with `"keep"` they are kept and detached, as
 *   by `crmDeleteContact` (a retention exception, AQ-04). Their stored
 *   webhook events are erased in both cases.
 * - **No such contact in the scope** (already deleted, for example by a
 *   `crmDeleteContact` that failed with `CONTACT_ERASURE_FAILED` after the
 *   delete, or by a version before 0.1.5): the scope's stored webhook events
 *   about that contact id are erased, and `contact.deleted` with
 *   `reason: "erasure"` is written to the outbox if the scope's outbox
 *   holds none with that reason for the id and an enabled webhook
 *   subscribes to it (a duplicate is possible, a missing one is not). A
 *   `contact.deleted` from an earlier `crmDeleteContact` has no `reason`,
 *   so receivers then get two events for the contact (D-105). In-process
 *   handlers are not called again. Only rows of the given scope are read or
 *   changed. Activity records are not changed: the
 *   earlier delete already detached them from the contact, so they can no
 *   longer be found by it.
 *
 * Idempotent; a failure (`500 CONTACT_ERASURE_FAILED`, `409
 * RECORD_CONFLICT`, a hook's veto) is never success, and a repeat
 * completes the erasure. In the `"best-effort"` outbox mode the stored
 * events are erased before the delete transaction, so a call that fails
 * after the hook pre-check (e.g. `409 RECORD_CONFLICT` on the contact or an
 * activity record) can leave the contact in place with its stored events
 * already erased and their pending deliveries canceled (AUD-015-A08; audit
 * probe 3 in `tests/audit/imp05-activity-erasure-probes.test.ts`). A veto
 * fails before anything is written.
 *
 * The result says what was found (legal §18.5): success for an id that
 * matches nothing (`contactDeleted: false`, `eventsErased: 0`) does not
 * prove that the intended person was erased.
 */
export async function eraseContact(
  access: CrmAccess,
  data: { contactId: string; activityRecords?: CrmEraseActivityRecords | undefined },
): Promise<CrmEraseContactResult> {
  const where = [{ field: "id", value: data.contactId }, ...crmScopeWhere(access)];
  const existing = await access.adapter.findOne<StoredContact>({
    model: CRM_MODELS.contact,
    where,
  });
  const activityRecords = data.activityRecords ?? CRM_ERASE_ACTIVITY_RECORDS_DEFAULT;
  if (existing && existing.scopeId === access.scopeId) {
    const activities =
      activityRecords === "erase" && access.options.modules.activities
        ? crmContactActivityRecordErasure(access, {
            scopeId: existing.scopeId,
            contactId: existing.id,
          })
        : undefined;
    try {
      const { eventsErased, deletedEventRecorded } = await deleteContactErasing(
        access,
        { contactId: data.contactId },
        activities,
        "erasure",
      );
      return {
        success: true,
        contactDeleted: true,
        eventsErased,
        deletedEventRecorded,
        activityRecordsDeleted: activities?.deletedCount ?? 0,
        activityRecordsRedacted: activities?.redactedCount ?? 0,
        activityRecords,
      };
    } catch (error) {
      // Deleted concurrently: continue with the erasure of what is left.
      const code = (error as { body?: { code?: string } } | null)?.body?.code;
      if (!(error instanceof APIError) || code !== "CONTACT_NOT_FOUND") throw error;
    }
  }
  const webhooks = access.options.webhooks;
  if (!webhooks) {
    return {
      success: true,
      contactDeleted: false,
      eventsErased: 0,
      deletedEventRecorded: false,
      activityRecordsDeleted: 0,
      activityRecordsRedacted: 0,
      activityRecords,
    };
  }
  const subject = { scopeId: access.scopeId, contactId: data.contactId };
  const erasure = crmContactEventErasure(access.adapter, subject, webhooks);
  await erasing(access, () => erasure.discover());
  await erasing(access, () => erasure.redactDiscovered());
  // Recorded unless an erasure event is already stored. A `contact.deleted`
  // from an earlier `crmDeleteContact` (no `reason`) does not count: the
  // receivers then get a second one, with `reason: "erasure"` (D-105).
  const stored = await erasing(access, () =>
    findCrmContactDeletedEvent(access.adapter, subject, "erasure"),
  );
  let deletedEventRecorded = false;
  if (!stored) {
    // Written to the outbox only when an enabled webhook of the scope
    // subscribes to `contact.deleted` (or "*"). In-process handlers are
    // not called: the delete itself notified them (once, also after a
    // failed final pass), so a recovery never notifies them again.
    const events = crmEventWriter(access);
    await erasing(access, () =>
      events.transaction(async (trx: DBTransactionAdapter) => {
        deletedEventRecorded = await events.record(trx, "contact.deleted", {
          ...subject,
          reason: "erasure",
        });
      }),
    );
  }
  return {
    success: true,
    contactDeleted: false,
    eventsErased: erasure.erasedCount,
    deletedEventRecorded,
    activityRecordsDeleted: 0,
    activityRecordsRedacted: 0,
    activityRecords,
  };
}

/**
 * Query model (ADR 0033): contacts matching a validated filter over standard
 * fields and custom attributes, one page. Same authorization as
 * `listContacts`: `contact:list` (with the policy's list constraint) and
 * `contact:read` on every returned contact.
 */
export async function queryContacts(
  access: CrmAccess,
  input: CrmQueryInput,
): Promise<CrmPage<StoredContact>> {
  const page = await queryCrmRecords(access, "contact", input);
  const items = page.items as StoredContact[];
  return { ...page, items: await attachAttributes(access, "contact", items) };
}
