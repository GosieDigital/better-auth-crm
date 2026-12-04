import type { DBAdapter, Where } from "better-auth/types";
import type { CrmEventName } from "../../core/events";
import { CRM_MODELS } from "../../core/schema";
import type { StoredDelivery, StoredOutboxEvent } from "./records";

/**
 * Webhook maintenance (docs/api/webhooks.md › Maintenance and monitoring):
 * pruning old rows and reading delivery statistics. Both are server-only,
 * like the dispatcher, and use only the adapter's ordinary queries (`count`,
 * `findMany`, conditional `deleteMany`): no database-specific SQL.
 */

export interface CrmWebhookMaintenanceContext {
  adapter: DBAdapter;
  /** Clock, for tests. */
  now?: () => Date;
}

/** Input of `crmPruneWebhookEvents`. */
export interface CrmWebhookPruneInput {
  /**
   * Only rows whose last change (`updatedAt`) is at least this old are
   * deleted. Default 30 days.
   */
  olderThanSeconds?: number | undefined;
  /**
   * Also delete `failed` and `canceled` deliveries and `failed` outbox
   * events. Default `false`: they stay, so they can be inspected and
   * retried manually (`crmRetryWebhookDelivery`).
   */
  includeFailed?: boolean | undefined;
  /** At most this many deliveries, and this many outbox events, per call. Default 500. */
  limit?: number | undefined;
  /** Restrict the call to one CRM scope. */
  scopeId?: string | undefined;
}

/** Result of `crmPruneWebhookEvents`. */
export interface CrmWebhookPruneResult {
  /** Deliveries deleted. */
  deliveries: number;
  /** Outbox events (with their payloads) deleted. */
  events: number;
  /**
   * `true` when a batch was full and rows were deleted from it: call again
   * to continue. A full batch that deleted nothing reports `false`, so a
   * loop on `hasMore` always ends.
   */
  hasMore: boolean;
}

/** Input of `crmGetWebhookStats`. */
export interface CrmWebhookStatsInput {
  /** Restrict the statistics to one CRM scope. */
  scopeId?: string | undefined;
}

/** A recent dead-lettered delivery, as `crmGetWebhookStats` reports it. */
export interface CrmWebhookFailure {
  deliveryId: string;
  webhookId: string;
  eventId: string;
  event: CrmEventName;
  attempts: number;
  responseStatus: number | null;
  /** The sanitized error of the last attempt (never a response body or a driver message). */
  lastError: string | null;
  failedAt: Date;
}

/** Result of `crmGetWebhookStats`: counts and timestamps from the stored rows. */
export interface CrmWebhookStats {
  events: {
    /** Recorded, not yet fanned out to deliveries. */
    pending: number;
    processed: number;
    /** Fan-out gave up (`maxAttempts`). */
    failed: number;
    /** `createdAt` of the oldest pending event: how far fan-out lags behind. */
    oldestPendingAt: Date | null;
    /** Last time an event was fanned out. */
    lastProcessedAt: Date | null;
  };
  deliveries: {
    pending: number;
    /** Pending deliveries that already failed at least once. */
    retrying: number;
    succeeded: number;
    failed: number;
    canceled: number;
    /** `createdAt` of the oldest pending delivery: how far delivery lags behind. */
    oldestPendingAt: Date | null;
    /** Last successful delivery. */
    lastDeliveredAt: Date | null;
    /** Last recorded attempt outcome of any delivery (dispatcher activity). */
    lastAttemptAt: Date | null;
  };
  /** The most recent failed deliveries, newest first (at most 10). */
  recentFailures: CrmWebhookFailure[];
}

const DAY_SECONDS = 86_400;

/** Defaults of the maintenance APIs. */
export const CRM_WEBHOOK_MAINTENANCE_DEFAULTS = {
  pruneOlderThanSeconds: 30 * DAY_SECONDS,
  pruneLimit: 500,
  recentFailures: 10,
} as const;

function scopeClause(scopeId: string | undefined): Where[] {
  return scopeId === undefined ? [] : [{ field: "scopeId", value: scopeId }];
}

/**
 * `deleteMany` of `ids` under `where`, returning the number of rows deleted.
 * Better Auth 1.6.0's Kysely adapter deletes but reports `0`; when the
 * adapter reports nothing, the count is the number of `ids` that are gone
 * afterwards (a concurrent prune of the same rows may then count them too).
 */
async function deleteCounted(
  adapter: DBAdapter,
  model: string,
  ids: string[],
  where: Where[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const byIds: Where = { field: "id", operator: "in", value: ids };
  const reported = await adapter.deleteMany({ model, where: [byIds, ...where] });
  if (reported > 0) return reported;
  const remaining = await adapter.count({ model, where: [byIds] });
  return ids.length - remaining;
}

const asDate = (value: unknown): Date | null =>
  value === null || value === undefined ? null : new Date(value as string | Date);

/**
 * Deletes old, finished webhook rows, in bounded batches.
 *
 * 1. **Deliveries** that are `succeeded` (and, with `includeFailed`,
 *    `failed` or `canceled`) and unchanged for `olderThanSeconds`.
 * 2. **Outbox events** that are `processed` (and, with `includeFailed`,
 *    `failed`), unchanged for `olderThanSeconds`, and referenced by no
 *    remaining delivery: an event whose delivery is kept stays, because a
 *    manual retry needs its payload.
 *
 * Never deleted: `pending` rows of either table (queued, retrying or under
 * a dispatcher's lease), and anything changed within the retention period.
 * Each delete repeats the status and age conditions, so a row that a
 * concurrent manual retry re-queued between the read and the delete is
 * kept. Safe to run concurrently with dispatchers and with itself.
 */
export async function pruneCrmWebhookEvents(
  ctx: CrmWebhookMaintenanceContext,
  input: CrmWebhookPruneInput = {},
): Promise<CrmWebhookPruneResult> {
  const { adapter } = ctx;
  const now = (ctx.now ?? (() => new Date()))();
  const olderThan =
    input.olderThanSeconds ?? CRM_WEBHOOK_MAINTENANCE_DEFAULTS.pruneOlderThanSeconds;
  const cutoff = new Date(now.getTime() - olderThan * 1000);
  const limit = input.limit ?? CRM_WEBHOOK_MAINTENANCE_DEFAULTS.pruneLimit;
  const scope = scopeClause(input.scopeId);

  const deliveryStatuses = input.includeFailed
    ? ["succeeded", "failed", "canceled"]
    : ["succeeded"];
  const deliveryWhere: Where[] = [
    { field: "status", operator: "in", value: deliveryStatuses },
    { field: "updatedAt", operator: "lte", value: cutoff },
    ...scope,
  ];
  const deliveries = await adapter.findMany<Pick<StoredDelivery, "id">>({
    model: CRM_MODELS.webhookDelivery,
    where: deliveryWhere,
    sortBy: { field: "updatedAt", direction: "asc" },
    limit,
  });
  const deletedDeliveries = await deleteCounted(
    adapter,
    CRM_MODELS.webhookDelivery,
    deliveries.map((row) => row.id),
    deliveryWhere,
  );

  const eventStatuses = input.includeFailed ? ["processed", "failed"] : ["processed"];
  const eventWhere: Where[] = [
    { field: "status", operator: "in", value: eventStatuses },
    { field: "updatedAt", operator: "lte", value: cutoff },
    ...scope,
  ];
  const events = await adapter.findMany<Pick<StoredOutboxEvent, "id">>({
    model: CRM_MODELS.outbox,
    where: eventWhere,
    sortBy: { field: "updatedAt", direction: "asc" },
    limit,
  });
  const unreferenced: string[] = [];
  for (const event of events) {
    const kept = await adapter.findOne<{ id: string }>({
      model: CRM_MODELS.webhookDelivery,
      where: [{ field: "outboxId", value: event.id }],
    });
    if (!kept) unreferenced.push(event.id);
  }
  const deletedEvents = await deleteCounted(adapter, CRM_MODELS.outbox, unreferenced, eventWhere);

  return {
    deliveries: deletedDeliveries,
    events: deletedEvents,
    // A full batch that deleted nothing (e.g. events all kept for their
    // failed deliveries) is not "more": a caller looping on `hasMore` would
    // re-read the same rows forever. Every `true` means rows were deleted.
    hasMore:
      (deliveries.length === limit && deletedDeliveries > 0) ||
      (events.length === limit && deletedEvents > 0),
  };
}

/**
 * Delivery statistics from the stored rows: counts per status, the oldest
 * pending row of each table (lag), the latest dispatcher activity, and the
 * most recent dead-lettered deliveries with their sanitized errors. A fixed
 * number of queries (counts and single-row reads), independent of the
 * number of rows. Values are a snapshot; concurrent dispatchers may change
 * them while they are read.
 */
export async function getCrmWebhookStats(
  ctx: CrmWebhookMaintenanceContext,
  input: CrmWebhookStatsInput = {},
): Promise<CrmWebhookStats> {
  const { adapter } = ctx;
  const scope = scopeClause(input.scopeId);
  const count = (model: string, where: Where[]) =>
    adapter.count({ model, where: [...where, ...scope] });
  const first = async <T>(
    model: string,
    where: Where[],
    field: string,
    direction: "asc" | "desc",
  ): Promise<T | undefined> =>
    (
      await adapter.findMany<T>({
        model,
        where: [...where, ...scope],
        sortBy: { field, direction },
        limit: 1,
      })
    )[0];
  const outbox = CRM_MODELS.outbox;
  const delivery = CRM_MODELS.webhookDelivery;
  const status = (value: string): Where => ({ field: "status", value });

  const [
    eventsPending,
    eventsProcessed,
    eventsFailed,
    oldestEvent,
    lastProcessed,
    pending,
    retrying,
    succeeded,
    failed,
    canceled,
    oldestDelivery,
    lastDelivered,
    lastAttempt,
    failures,
  ] = await Promise.all([
    count(outbox, [status("pending")]),
    count(outbox, [status("processed")]),
    count(outbox, [status("failed")]),
    first<StoredOutboxEvent>(outbox, [status("pending")], "createdAt", "asc"),
    first<StoredOutboxEvent>(outbox, [status("processed")], "updatedAt", "desc"),
    count(delivery, [status("pending")]),
    count(delivery, [status("pending"), { field: "attempts", operator: "gte", value: 1 }]),
    count(delivery, [status("succeeded")]),
    count(delivery, [status("failed")]),
    count(delivery, [status("canceled")]),
    first<StoredDelivery>(delivery, [status("pending")], "createdAt", "asc"),
    first<StoredDelivery>(delivery, [status("succeeded")], "deliveredAt", "desc"),
    first<StoredDelivery>(
      delivery,
      [{ field: "attempts", operator: "gte", value: 1 }],
      "updatedAt",
      "desc",
    ),
    adapter.findMany<StoredDelivery>({
      model: delivery,
      where: [status("failed"), ...scope],
      sortBy: { field: "updatedAt", direction: "desc" },
      limit: CRM_WEBHOOK_MAINTENANCE_DEFAULTS.recentFailures,
    }),
  ]);

  return {
    events: {
      pending: eventsPending,
      processed: eventsProcessed,
      failed: eventsFailed,
      oldestPendingAt: asDate(oldestEvent?.createdAt),
      lastProcessedAt: asDate(lastProcessed?.updatedAt),
    },
    deliveries: {
      pending,
      retrying,
      succeeded,
      failed,
      canceled,
      oldestPendingAt: asDate(oldestDelivery?.createdAt),
      lastDeliveredAt: asDate(lastDelivered?.deliveredAt),
      lastAttemptAt: asDate(lastAttempt?.updatedAt),
    },
    recentFailures: failures.map((row) => ({
      deliveryId: row.id,
      webhookId: row.webhookId,
      eventId: row.eventId,
      event: row.event as CrmEventName,
      attempts: Number(row.attempts),
      responseStatus: row.responseStatus == null ? null : Number(row.responseStatus),
      lastError: row.lastError ?? null,
      failedAt: asDate(row.updatedAt) as Date,
    })),
  };
}
