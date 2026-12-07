import type { DBAdapter, Where } from "better-auth/types";
import type { CrmEventName } from "../../core/events";
import { type CrmSortBy, findCrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import { CRM_PAGINATION } from "../../validation/primitives";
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
  /**
   * The retention of dead letters (R-07, LEG-004): `failed` and `canceled`
   * deliveries and `failed` outbox events unchanged for this many seconds
   * are deleted, whatever `includeFailed` says. Unset: `failed` rows follow
   * `includeFailed` (kept, or deleted after `olderThanSeconds`), as before.
   * The other rules are unchanged: an outbox event still referenced by a
   * remaining delivery is kept, and `pending` rows are never deleted.
   */
  failedOlderThanSeconds?: number | undefined;
  /**
   * At most this many deliveries, and this many outbox events, are deleted
   * per call. With `cursor`, also at most this many outbox events are
   * examined. Default 500.
   */
  limit?: number | undefined;
  /** Restrict the call to one CRM scope. */
  scopeId?: string | undefined;
  /**
   * The previous call's `cursor`: continue the outbox scan after the events
   * it examined, instead of from the oldest one. Pass it back to page
   * through a large backlog in bounded steps.
   */
  cursor?: string | undefined;
}

/** Result of `crmPruneWebhookEvents`. */
export interface CrmWebhookPruneResult {
  /** Deliveries deleted. */
  deliveries: number;
  /** Outbox events (with their payloads) deleted. */
  events: number;
  /**
   * `true` when calling again (with `cursor`) may delete more rows: a full
   * batch of deliveries was deleted, or the outbox scan stopped before its
   * end. A loop on `hasMore` always ends, with or without passing `cursor`
   * (see `pruneCrmWebhookEvents`).
   */
  hasMore: boolean;
  /**
   * Where the outbox scan stopped: pass it as `cursor` to continue after the
   * events this call examined. `null` when the scan reached the end.
   */
  cursor: string | null;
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

/** Order of the outbox scan: oldest change first, ties by id (keyset, `findCrmPage`). */
const EVENT_SCAN_ORDER: CrmSortBy = { field: "updatedAt", direction: "asc" };

/**
 * Upper bound of deliveries that reference one outbox event: one per
 * webhook of its scope (unique `webhookId, eventId`), and a scope has at
 * most 100 webhooks (`maxWebhooksPerScope`).
 */
const MAX_DELIVERIES_PER_EVENT = 100;

/**
 * The ids among `eventIds` that no delivery references, in one query.
 * Conservative: if the result could be truncated, every id counts as
 * referenced (nothing of this page is deleted).
 */
async function unreferencedEvents(adapter: DBAdapter, eventIds: string[]): Promise<string[]> {
  if (eventIds.length === 0) return [];
  const limit = eventIds.length * MAX_DELIVERIES_PER_EVENT;
  const references = await adapter.findMany<Pick<StoredDelivery, "outboxId">>({
    model: CRM_MODELS.webhookDelivery,
    where: [{ field: "outboxId", operator: "in", value: eventIds }],
    limit,
  });
  if (references.length >= limit) return [];
  const referenced = new Set(references.map((row) => String(row.outboxId)));
  return eventIds.filter((id) => !referenced.has(id));
}

/**
 * Deletes old, finished webhook rows, in bounded batches.
 *
 * 1. **Deliveries** that are `succeeded` and unchanged for
 *    `olderThanSeconds`, then dead letters (`failed` or `canceled`)
 *    unchanged for `failedOlderThanSeconds` (or, without it and with
 *    `includeFailed`, for `olderThanSeconds`): the oldest `limit` of them
 *    in all. Every such delivery can be deleted.
 * 2. **Outbox events** that are `processed` and unchanged for
 *    `olderThanSeconds`, or `failed` and as old as dead letters must be
 *    (see 1.), and referenced by no
 *    remaining delivery: an event whose delivery is kept stays, because a
 *    manual retry needs its payload. Candidates are scanned oldest first
 *    (`updatedAt`, then `id`), in pages; each page is checked for
 *    references in one query, and its unreferenced events are deleted.
 *
 * Kept events (e.g. of `failed` deliveries without `includeFailed`) never
 * block the events behind them:
 * - **Without `cursor`**, the scan starts at the oldest candidate and goes
 *   on past kept events until it has deleted `limit` events or reached the
 *   end. `hasMore` is then `true` only when rows were deleted, so a loop on
 *   `hasMore` always ends, and every eligible row is reached.
 * - **With `cursor`** (the previous result's), the scan continues after the
 *   events already examined and examines at most `limit` of them: bounded
 *   work per call, even behind a long run of kept events. `cursor` is
 *   `null` once the scan reached the end; `hasMore` is `true` while more
 *   deliveries may follow or the scan has not reached its end, so a loop
 *   that passes `cursor` back also always ends.
 *
 * A scan pass sees each candidate once. Events kept during a pass (their
 * delivery still there) are reconsidered by the next pass, i.e. the next
 * call without `cursor`.
 *
 * Never deleted: `pending` rows of either table (queued, retrying, held by
 * a writer or under a dispatcher's lease), events with a remaining
 * delivery, and anything changed within the retention period. Each delete
 * repeats the status and age conditions, so a row that a concurrent manual
 * retry re-queued between the read and the delete is kept. No delivery is
 * ever created for a `processed` or `failed` event, so an event found
 * unreferenced stays unreferenced. Safe to run concurrently with
 * dispatchers and with itself.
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
  // Dead letters: their own age when given, else `includeFailed`'s rule.
  const failedCutoff =
    input.failedOlderThanSeconds !== undefined
      ? new Date(now.getTime() - input.failedOlderThanSeconds * 1000)
      : input.includeFailed
        ? cutoff
        : null;
  const limit = input.limit ?? CRM_WEBHOOK_MAINTENANCE_DEFAULTS.pruneLimit;
  const scope = scopeClause(input.scopeId);
  const olderThanCutoff = (statuses: string[], before: Date): Where[] => [
    { field: "status", operator: "in", value: statuses },
    { field: "updatedAt", operator: "lte", value: before },
    ...scope,
  ];

  // Without `failedOlderThanSeconds` every statement is exactly v0.1.4's
  // (D-19; AUD-015-A05): one query per table, ordered by `updatedAt`, so
  // under `limit` older dead letters go before newer finished rows.
  const ownDeadLetterAge = input.failedOlderThanSeconds !== undefined;

  // Deliveries. With the option: finished ones first, then dead letters,
  // `limit` in all.
  const deliveryGroups: Where[][] = !ownDeadLetterAge
    ? [
        olderThanCutoff(
          input.includeFailed ? ["succeeded", "failed", "canceled"] : ["succeeded"],
          cutoff,
        ),
      ]
    : [olderThanCutoff(["succeeded"], cutoff)];
  if (ownDeadLetterAge && failedCutoff !== null)
    deliveryGroups.push(olderThanCutoff(["failed", "canceled"], failedCutoff));
  let foundDeliveries = 0;
  let deletedDeliveries = 0;
  for (const where of deliveryGroups) {
    if (foundDeliveries >= limit) break;
    const deliveries = await adapter.findMany<Pick<StoredDelivery, "id">>({
      model: CRM_MODELS.webhookDelivery,
      where,
      sortBy: { field: "updatedAt", direction: "asc" },
      limit: limit - foundDeliveries,
    });
    foundDeliveries += deliveries.length;
    deletedDeliveries += await deleteCounted(
      adapter,
      CRM_MODELS.webhookDelivery,
      deliveries.map((row) => row.id),
      where,
    );
  }

  // Outbox events: one keyset scan over the candidates of both ages (the
  // later cutoff), each row then held to its own status's age. Without the
  // option: v0.1.4's single condition, for the scan and the delete.
  const legacyWhere: Where[] | null = ownDeadLetterAge
    ? null
    : olderThanCutoff(input.includeFailed ? ["processed", "failed"] : ["processed"], cutoff);
  const processedWhere = olderThanCutoff(["processed"], cutoff);
  const failedWhere = failedCutoff === null ? null : olderThanCutoff(["failed"], failedCutoff);
  const eventWhere: Where[] =
    legacyWhere ??
    (failedCutoff === null
      ? processedWhere
      : olderThanCutoff(
          ["processed", "failed"],
          failedCutoff.getTime() > cutoff.getTime() ? failedCutoff : cutoff,
        ));
  const isDue = (row: Pick<StoredOutboxEvent, "status" | "updatedAt">): boolean => {
    const changed = new Date(row.updatedAt as unknown as string | Date).getTime();
    if (row.status === "processed") return changed <= cutoff.getTime();
    return failedCutoff !== null && row.status === "failed" && changed <= failedCutoff.getTime();
  };
  // Without a cursor the scan is bounded by deletions only (see above).
  const examineAtMost = input.cursor === undefined ? Number.POSITIVE_INFINITY : limit;
  let cursor: string | null = input.cursor ?? null;
  let examined = 0;
  let deletedEvents = 0;
  let started = false;
  while ((!started || cursor !== null) && deletedEvents < limit && examined < examineAtMost) {
    started = true;
    const page = await findCrmPage<Pick<StoredOutboxEvent, "id" | "status" | "updatedAt">>(
      adapter,
      {
        model: CRM_MODELS.outbox,
        where: eventWhere,
        sortBy: EVENT_SCAN_ORDER,
        limit: Math.min(CRM_PAGINATION.maxLimit, limit - deletedEvents, examineAtMost - examined),
        ...(cursor === null ? {} : { cursor }),
      },
    );
    examined += page.items.length;
    cursor = page.nextCursor;
    if (legacyWhere !== null) {
      const unreferenced = await unreferencedEvents(
        adapter,
        page.items.map((row) => String(row.id)),
      );
      deletedEvents += await deleteCounted(adapter, CRM_MODELS.outbox, unreferenced, legacyWhere);
      if (page.items.length === 0) break;
      continue;
    }
    const due = page.items.filter(isDue);
    const unreferenced = new Set(
      await unreferencedEvents(
        adapter,
        due.map((row) => String(row.id)),
      ),
    );
    // Each delete repeats its own status and age conditions.
    const processed = due.filter(
      (row) => row.status === "processed" && unreferenced.has(String(row.id)),
    );
    deletedEvents += await deleteCounted(
      adapter,
      CRM_MODELS.outbox,
      processed.map((row) => String(row.id)),
      processedWhere,
    );
    if (failedWhere !== null) {
      const failed = due.filter(
        (row) => row.status === "failed" && unreferenced.has(String(row.id)),
      );
      deletedEvents += await deleteCounted(
        adapter,
        CRM_MODELS.outbox,
        failed.map((row) => String(row.id)),
        failedWhere,
      );
    }
    if (page.items.length === 0) break;
  }

  return {
    deliveries: deletedDeliveries,
    events: deletedEvents,
    // A full batch of deliveries that deleted nothing is not "more" (its
    // rows changed meanwhile); an unfinished scan is, because `cursor`
    // advances. Without a cursor the scan only stops early after deleting
    // `limit` events, so every `true` means rows were deleted.
    hasMore: (foundDeliveries === limit && deletedDeliveries > 0) || cursor !== null,
    cursor,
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
