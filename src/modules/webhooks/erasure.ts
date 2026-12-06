import type { DBAdapter } from "better-auth/types";
import {
  CRM_ERASURE_REASON,
  crmErasureMarker,
  crmEventSubjectContactId,
  isCrmErasureMarker,
} from "../../core/erasure";
import { findCrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import { CRM_PAGINATION } from "../../validation/primitives";
import { decodeOutboxPayload, encodeOutboxPayload } from "./outbox";
import { createLockToken, type StoredOutboxEvent } from "./records";

/**
 * Outbox erasure of a contact (R-01; .coordination/v0.1.5/30-privacy-
 * architecture.md §3). Stored webhook events about the contact (classified
 * in `core/erasure.ts`) keep their row but lose their payload, which is
 * replaced by a marker holding only the contact's id, and every delivery
 * still to be attempted is canceled. Delivery rows stay: they record which
 * receivers already got the data.
 *
 * Every write takes over the rows' claims (a fresh `lockToken`), so a
 * dispatcher that holds one cannot finish: a fan-out in progress rolls
 * back, an attempt in progress cannot record its outcome or reschedule.
 * The dispatcher itself also checks, before fan-out and before every send,
 * that an in-scope event's contact still exists (`dispatcher.ts`).
 */

export interface CrmErasureSubject {
  scopeId: string;
  contactId: string;
}

/** Rows updated per statement. */
const CHUNK = 100;

/** The parsed stored payload, or `undefined` when it cannot be read. */
export function parseStoredOutboxPayload(stored: unknown): unknown {
  try {
    return JSON.parse(decodeOutboxPayload(stored)) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether a stored outbox row is about `contactId` (or already erased for it). */
export function isCrmContactEventRow(
  row: Pick<StoredOutboxEvent, "event" | "payload">,
  contactId: string,
): boolean {
  const payload = parseStoredOutboxPayload(row.payload);
  if (isCrmErasureMarker(payload)) return payload.subject.id === contactId;
  return crmEventSubjectContactId(row.event, payload) === contactId;
}

/**
 * Ids of the scope's outbox rows about the contact, created at or after
 * `since` when given. A keyset scan in pages (no locks held between pages);
 * matched rows that are already erased are included, so a repeated erasure
 * also completes the cancellation of their deliveries.
 */
export async function findCrmContactEventIds(
  adapter: Pick<DBAdapter, "id" | "findMany">,
  subject: CrmErasureSubject,
  since?: Date,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: StoredOutboxEvent[]; nextCursor: string | null } =
      await findCrmPage<StoredOutboxEvent>(adapter, {
        model: CRM_MODELS.outbox,
        where: [
          { field: "scopeId", value: subject.scopeId },
          ...(since ? [{ field: "createdAt", operator: "gte" as const, value: since }] : []),
        ],
        sortBy: { field: "createdAt", direction: "asc" },
        limit: CRM_PAGINATION.maxLimit,
        ...(cursor === null ? {} : { cursor }),
      });
    for (const row of page.items) {
      // Defense in depth: never a row of another scope.
      if (row.scopeId !== subject.scopeId) continue;
      if (isCrmContactEventRow(row, subject.contactId)) ids.push(String(row.id));
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return ids;
}

/**
 * Whether the scope's outbox holds a `contact.deleted` event for the
 * contact (R-14; legal §17.6 (e)), with `reason` when given: then only an
 * event recorded with that reason counts (D-105, R-31-S1: an event from
 * `crmDeleteContact` has none). A keyset scan of the scope's
 * `contact.deleted` rows.
 */
export async function findCrmContactDeletedEvent(
  adapter: Pick<DBAdapter, "id" | "findMany">,
  subject: CrmErasureSubject,
  reason?: "erasure",
): Promise<boolean> {
  let cursor: string | null = null;
  do {
    const page: { items: StoredOutboxEvent[]; nextCursor: string | null } =
      await findCrmPage<StoredOutboxEvent>(adapter, {
        model: CRM_MODELS.outbox,
        where: [
          { field: "scopeId", value: subject.scopeId },
          { field: "event", value: "contact.deleted" },
        ],
        sortBy: { field: "createdAt", direction: "asc" },
        limit: CRM_PAGINATION.maxLimit,
        ...(cursor === null ? {} : { cursor }),
      });
    for (const row of page.items) {
      if (row.scopeId !== subject.scopeId || row.event !== "contact.deleted") continue;
      const payload = parseStoredOutboxPayload(row.payload) as
        | { contactId?: unknown; reason?: unknown }
        | undefined;
      if (payload?.contactId !== subject.contactId) continue;
      if (reason === undefined || payload.reason === reason) return true;
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return false;
}

/**
 * Redacts the given outbox rows of the scope and cancels their pending
 * deliveries. Idempotent. Every statement is limited to the subject's
 * scope.
 */
export async function redactCrmContactEvents(
  adapter: Pick<DBAdapter, "updateMany">,
  subject: CrmErasureSubject,
  outboxIds: readonly string[],
  now: Date = new Date(),
): Promise<void> {
  const unique = [...new Set(outboxIds)];
  if (unique.length === 0) return;
  const payload = encodeOutboxPayload(crmErasureMarker(subject.contactId));
  const token = createLockToken();
  const scope = { field: "scopeId", value: subject.scopeId };
  for (let start = 0; start < unique.length; start += CHUNK) {
    const chunk = unique.slice(start, start + CHUNK);
    await adapter.updateMany({
      model: CRM_MODELS.outbox,
      where: [{ field: "id", operator: "in", value: chunk }, scope],
      update: { payload, updatedAt: now },
    });
    // Queued, held (P-15) or claimed for fan-out: never fanned out now.
    await adapter.updateMany({
      model: CRM_MODELS.outbox,
      where: [
        { field: "id", operator: "in", value: chunk },
        scope,
        { field: "status", value: "pending" },
      ],
      update: { status: "processed", lockToken: token, lastError: CRM_ERASURE_REASON },
    });
    // Due, retrying or leased: never attempted (again).
    await adapter.updateMany({
      model: CRM_MODELS.webhookDelivery,
      where: [
        { field: "outboxId", operator: "in", value: chunk },
        scope,
        { field: "status", value: "pending" },
      ],
      update: {
        status: "canceled",
        lockToken: token,
        nextAttemptAt: null,
        lastError: CRM_ERASURE_REASON,
        updatedAt: now,
      },
    });
  }
}

/**
 * The erasure of one contact's outbox events, in the phases the delete
 * runs (30 §3.4, §3.5):
 *
 * 1. `discover()` — outside the delete transaction: notes `T0` and finds
 *    the matching rows (read-only).
 * 2. `eraseIn(trx)` — inside the delete transaction, after the contact row
 *    is deleted: re-scans the rows created since `T0 − leaseMs` and redacts
 *    them together with the discovered ones.
 * 3. `finalPass()` — best-effort mode only, after the commit: a second
 *    re-scan since `T0 − leaseMs`, for rows written while the delete ran.
 *
 * In best-effort mode the discovered rows are also redacted before the
 * delete (`redactDiscovered()`), so a delete that fails afterwards leaves
 * the earlier events erased (data loss towards receivers, never a leak).
 * Errors propagate: the caller never reports success after a partial
 * erasure.
 */
export function crmContactEventErasure(
  adapter: Pick<DBAdapter, "id" | "findMany" | "updateMany">,
  subject: CrmErasureSubject,
  settings: { leaseMs: number },
  clock: () => Date = () => new Date(),
) {
  let since: Date | undefined;
  let discovered: string[] = [];
  /** Ids of the rows redacted so far (already-erased matches included). */
  const erased = new Set<string>();
  const redact = async (
    target: Pick<DBAdapter, "updateMany">,
    ids: readonly string[],
  ): Promise<void> => {
    await redactCrmContactEvents(target, subject, ids, clock());
    for (const id of ids) erased.add(id);
  };
  return {
    /**
     * How many of the scope's stored events about the contact hold the
     * erasure marker after the steps run so far, including rows already
     * erased by an earlier call (for a transaction step: once it commits).
     */
    get erasedCount(): number {
      return erased.size;
    },
    async discover(): Promise<void> {
      since = new Date(clock().getTime() - settings.leaseMs);
      discovered = await findCrmContactEventIds(adapter, subject);
    },
    async redactDiscovered(): Promise<void> {
      await redact(adapter, discovered);
    },
    async eraseIn(trx: Pick<DBAdapter, "id" | "findMany" | "updateMany">): Promise<void> {
      const recent = await findCrmContactEventIds(trx, subject, since);
      await redact(trx, [...discovered, ...recent]);
    },
    async finalPass(): Promise<void> {
      const recent = await findCrmContactEventIds(adapter, subject, since);
      await redact(adapter, recent);
    },
  };
}
