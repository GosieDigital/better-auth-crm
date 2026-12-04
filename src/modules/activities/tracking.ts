import { APIError } from "better-auth/api";
import type { DBAdapter } from "better-auth/types";
import { assertCrmRecordInScope, assertCrmReference, type CrmAccess } from "../../core/access";
import { recordActivity } from "../../core/activity-log";
import { CRM_ERROR_CODES } from "../../core/errors";
import { crmEventWriter } from "../../core/event-writer";
import { runCrmAfterHooks, runCrmVetoHooks } from "../../core/hooks";
import type { CrmActivity } from "./types";

/**
 * Server-only activity tracking (`crmTrackActivity`, ADR 0028): writes one
 * application-defined **timeline entry** (`crmActivity`) through the same
 * write path as the CRM's own entries (`recordActivity`), so tracked and
 * built-in entries share one model and one reader.
 *
 * Rules:
 * - The caller is trusted server code (`crmTrustedAccess`): no `authorize`
 *   policy, but every lookup is confined to the named scope.
 * - Exactly one subject (enforced by the input schema). It must exist in the
 *   scope and its module must be enabled; otherwise `400 INVALID_REFERENCE`
 *   (one error for every case). It is re-checked inside the write's
 *   transaction, so a concurrent delete cannot leave an entry without a
 *   subject on adapters without foreign keys.
 * - `actorUserId`, when given, must be an existing Better Auth user
 *   (`400 INVALID_REFERENCE`). It is attribution, not an assignment, so scope
 *   membership is not checked (ADR 0026, decision 5).
 * - `activity.tracked` is emitted after the write committed, never for a
 *   failed write.
 */

export interface TrackActivityData {
  contactId?: string | undefined;
  companyId?: string | undefined;
  dealId?: string | undefined;
  type: string;
  properties?: Record<string, unknown> | undefined;
  occurredAt?: Date | undefined;
  actorUserId?: string | undefined;
}

type Subject =
  | { type: "contact"; field: "contactId"; id: string }
  | { type: "company"; field: "companyId"; id: string }
  | { type: "deal"; field: "dealId"; id: string };

/** The single subject of the input (the schema guarantees exactly one). */
function subjectOf(data: TrackActivityData): Subject {
  const subjects: Subject[] = [];
  if (data.contactId !== undefined)
    subjects.push({ type: "contact", field: "contactId", id: data.contactId });
  if (data.companyId !== undefined)
    subjects.push({ type: "company", field: "companyId", id: data.companyId });
  if (data.dealId !== undefined) subjects.push({ type: "deal", field: "dealId", id: data.dealId });
  const [subject] = subjects;
  // Defense in depth for callers that bypass the input schema.
  if (subjects.length !== 1 || !subject) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
  }
  return subject;
}

async function assertActor(adapter: Pick<DBAdapter, "findOne">, userId: string): Promise<void> {
  const user = await adapter.findOne<{ id: string }>({
    model: "user",
    where: [{ field: "id", value: userId }],
  });
  if (!user || user.id !== userId) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
  }
}

/** Records one tracked timeline entry for a contact, company or deal of the access's scope. */
export async function trackActivity(
  access: CrmAccess,
  data: TrackActivityData,
): Promise<CrmActivity> {
  const subject = subjectOf(data);
  // Scoped existence check; also rejects subjects of disabled modules.
  await assertCrmReference(access, {
    type: subject.type,
    id: subject.id,
    action: `${subject.type}:read`,
  });
  if (data.actorUserId !== undefined) await assertActor(access.adapter, data.actorUserId);
  await runCrmVetoHooks(access, "activity", "beforeTrack", {
    input: { ...data, properties: data.properties ?? {} },
  });

  const events = crmEventWriter(access);
  const activity = await events.transaction(async (trx) => {
    // Re-check references inside the write (concurrent deletes).
    await assertCrmRecordInScope(trx, access, { type: subject.type, id: subject.id });
    if (data.actorUserId !== undefined) await assertActor(trx, data.actorUserId);
    const activity = await recordActivity(trx, access.options, {
      scopeId: access.scopeId,
      [subject.field]: subject.id,
      type: data.type,
      properties: data.properties ?? {},
      actorUserId: data.actorUserId ?? null,
      ...(data.occurredAt !== undefined ? { occurredAt: data.occurredAt } : {}),
    });
    // The endpoint is registered only with the activities module, which is
    // when `recordActivity` writes.
    if (!activity) throw new Error("crmTrackActivity: the activities module is disabled");
    await events.record(trx, "activity.tracked", { activity });
    return activity;
  });
  await runCrmAfterHooks(access, "activity", "afterTrack", { activity });
  await events.emit();
  return activity;
}
