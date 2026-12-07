import type { DBTransactionAdapter } from "better-auth/types";
import { type CrmAccess, crmScopeWhere } from "../../core/access";
import {
  assertCrmRecordUnchanged,
  type CrmVersionGuard,
  updateCrmRecordIf,
} from "../../core/compare-and-set";
import { CRM_ERROR_CODES } from "../../core/errors";
import type { crmEventWriter } from "../../core/event-writer";
import {
  crmBeforeDelete,
  crmBeforeUpdate,
  crmHookGuard,
  hasCrmHook,
  runCrmAfterHooks,
} from "../../core/hooks";
import { findCrmPage } from "../../core/listing";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import type { CrmActivityRecord } from "./types";
import { updateActivityInputSchema } from "./validation";

/**
 * What `crmEraseContact` does with the contact's activity records (R-06,
 * legal §15 Q-L-01, AQ-04):
 * - `"erase"`: a record whose only subject is the contact is deleted; a
 *   record also linked to a company or deal keeps those links, and its
 *   free text (`title`, `description`) is replaced and its contact link
 *   cleared.
 * - `"keep"`: the records are kept and detached, as by `crmDeleteContact`
 *   (a retention exception the deployer must justify; not an erasure of
 *   that text). Their stored webhook events are erased either way (F-3).
 */
export type CrmEraseActivityRecords = "erase" | "keep";

/** Default of `activityRecords` (R-06; legal §23 Q1). */
export const CRM_ERASE_ACTIVITY_RECORDS_DEFAULT: CrmEraseActivityRecords = "erase";

/**
 * The `title` an erased activity record keeps when it cannot be deleted
 * (`title` is required). A fixed constant: the same in every locale, never
 * derived from input, free of personal data (legal §23 Q3). Documented, so
 * receivers and UIs can recognize it.
 */
export const CRM_ERASED_ACTIVITY_TITLE = "[erased]";

/** At most this many records are written per batch. */
const BATCH = 100;

type EventWriter = ReturnType<typeof crmEventWriter>;

/** The contact's only subject: no company or deal link remains. */
function isOnlySubject(record: CrmActivityRecord): boolean {
  const links = record as { companyId?: string | null; dealId?: string | null };
  return !links.companyId && !links.dealId;
}

/** The fixed change of a record that is kept: free text replaced, contact link cleared. */
function redaction(record: CrmActivityRecord): Record<string, unknown> {
  const update: Record<string, unknown> = { contactId: null };
  if (record.title !== CRM_ERASED_ACTIVITY_TITLE) update.title = CRM_ERASED_ACTIVITY_TITLE;
  if ((record.description ?? null) !== null) update.description = null;
  return update;
}

/**
 * The activity-record step of `crmEraseContact({ activityRecords: "erase" })`,
 * in the phases of the contact delete:
 *
 * 1. `prepare()` — before any write of the erasure (outbox redaction
 *    included): runs the `activity` `beforeDelete` / `beforeUpdate` hooks
 *    of every affected record. A veto fails the whole call and nothing is
 *    written (AQ-04). Hooks can veto, not change, the fixed erasure.
 * 2. `inTransaction(trx, events)` — in the delete's transaction, before the
 *    contact row goes (afterwards its records are no longer linked to it):
 *    deletes or redacts every record still linked to the contact, guarded
 *    against changes since its hook saw it (`409 RECORD_CONFLICT`). Records
 *    created after `prepare()` are erased without a before-hook.
 *    Records `activity.deleted` (ids) or `activity.updated` (the redacted
 *    record and the changed field names; never the previous text).
 * 3. `afterCommit()` — the `afterDelete` / `afterUpdate` hooks.
 *
 * Each record's change is one write, so a failed call can be repeated.
 */
export function crmContactActivityRecordErasure(
  access: CrmAccess,
  subject: { scopeId: string; contactId: string },
) {
  const guards = new Map<string, CrmVersionGuard | undefined>();
  const deleted: CrmActivityRecord[] = [];
  const redacted: {
    activity: CrmActivityRecord;
    previous: CrmActivityRecord;
    changes: string[];
  }[] = [];
  const linked = [{ field: "contactId", value: subject.contactId }, ...crmScopeWhere(access)];

  return {
    async prepare(): Promise<void> {
      const hooked =
        hasCrmHook(access, "activity", "beforeDelete") ||
        hasCrmHook(access, "activity", "beforeUpdate");
      if (!hooked) return;
      let cursor: string | null = null;
      do {
        const page: { items: CrmActivityRecord[]; nextCursor: string | null } =
          await findCrmPage<CrmActivityRecord>(access.adapter, {
            model: CRM_MODELS.activityRecord,
            where: linked,
            sortBy: { field: "createdAt", direction: "asc", type: "date" },
            ...(cursor === null ? {} : { cursor }),
          });
        for (const record of page.items) {
          if (record.scopeId !== subject.scopeId) continue;
          if (isOnlySubject(record)) {
            await crmBeforeDelete(access, "activity", record);
            guards.set(record.id, crmHookGuard(access, "activity", "beforeDelete", record));
          } else {
            // The returned input is not used: the erasure's change is fixed.
            await crmBeforeUpdate(
              access,
              "activity",
              record,
              { activityId: record.id, ...redaction(record) },
              "activityId",
              updateActivityInputSchema,
            );
            guards.set(record.id, crmHookGuard(access, "activity", "beforeUpdate", record));
          }
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
    },

    async inTransaction(trx: DBTransactionAdapter, events: EventWriter): Promise<void> {
      const seen = new Set<string>();
      for (;;) {
        // Every handled record leaves this set (deleted or unlinked).
        const batch = await trx.findMany<CrmActivityRecord>({
          model: CRM_MODELS.activityRecord,
          where: linked,
          limit: BATCH,
        });
        if (batch.length === 0) return;
        for (const record of batch) {
          if (record.scopeId !== subject.scopeId) continue;
          if (seen.has(record.id)) {
            throw new Error("activity record erasure did not advance");
          }
          seen.add(record.id);
          const where = [{ field: "id", value: record.id }, ...crmScopeWhere(access)];
          const expected = guards.get(record.id);
          if (isOnlySubject(record)) {
            await assertCrmRecordUnchanged(trx, {
              model: CRM_MODELS.activityRecord,
              where,
              expected,
              notFound: CRM_ERROR_CODES.ACTIVITY_NOT_FOUND,
            });
            await applyCrmDeleteActions(trx, access.options, {
              model: CRM_MODELS.activityRecord,
              id: record.id,
              scopeId: record.scopeId,
            });
            await trx.delete({ model: CRM_MODELS.activityRecord, where });
            await events.record(trx, "activity.deleted", {
              activityId: record.id,
              scopeId: record.scopeId,
            });
            deleted.push(record);
          } else {
            const update = redaction(record);
            const written = await updateCrmRecordIf<CrmActivityRecord>(trx, {
              model: CRM_MODELS.activityRecord,
              where,
              update,
              expected,
              loaded: record,
              notFound: CRM_ERROR_CODES.ACTIVITY_NOT_FOUND,
            });
            const changes = Object.keys(update);
            await events.record(trx, "activity.updated", {
              activity: written,
              changes,
            });
            redacted.push({ activity: written, previous: record, changes });
          }
        }
      }
    },

    async afterCommit(): Promise<void> {
      for (const activity of deleted) {
        await runCrmAfterHooks(access, "activity", "afterDelete", { activity });
      }
      for (const entry of redacted) {
        await runCrmAfterHooks(access, "activity", "afterUpdate", entry);
      }
    },

    get deletedCount(): number {
      return deleted.length;
    },
    get redactedCount(): number {
      return redacted.length;
    },
  };
}

export type CrmContactActivityRecordErasure = ReturnType<typeof crmContactActivityRecordErasure>;
