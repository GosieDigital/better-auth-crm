import type { DBAdapter, Where } from "better-auth/types";
import type { CrmLogger } from "../../core/access";
import {
  CRM_ERASURE_REASON,
  crmEventSubjectContactId,
  isCrmErasureMarker,
} from "../../core/erasure";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS } from "../../core/schema";
import {
  type AttemptOutcome,
  buildWebhookRequest,
  crmWebhookRetryDelay,
  describeWebhookError,
  envelopeOf,
  sendWebhookRequest,
  signingSecrets,
} from "./delivery";
import { parseStoredOutboxPayload, redactCrmContactEvents } from "./erasure";
import { readScopeWebhooks } from "./outbox";
import {
  createLockToken,
  isEnabled,
  type StoredDelivery,
  type StoredOutboxEvent,
  type StoredWebhook,
  subscribes,
} from "./records";
import type {
  CrmWebhookDeliveryStatus,
  CrmWebhookDispatchResult,
  ResolvedCrmWebhookOptions,
} from "./types";
import { CRM_WEBHOOK_LIMITS } from "./validation";

/**
 * The webhook dispatcher (docs/architecture/webhooks.md › Dispatcher). The
 * CRM runs no background process: applications call `crmDispatchWebhooks`
 * from their own scheduler (cron, a queue worker, …). Any number of runs may
 * overlap, on any number of servers.
 *
 * One run does two passes, each over at most `limit` rows:
 *
 * 1. **Fan-out.** Due outbox events (`status = pending`,
 *    `availableAt <= now`) are claimed and turned into one delivery per
 *    enabled, subscribed webhook of the event's scope, then marked
 *    `processed` — deliveries and the mark in one transaction.
 * 2. **Delivery.** Due deliveries (`status = pending`,
 *    `nextAttemptAt <= now`) are claimed and attempted, `concurrency` at a
 *    time; each ends `succeeded`, `pending` with a later `nextAttemptAt`
 *    (retry with backoff), `failed` (dead letter, after `maxAttempts`) or
 *    `canceled` (webhook disabled).
 *
 * **Claims** are compare-and-set updates of the row's `lockToken` (the
 * adapter's ordinary conditional `update`, no database-specific locking):
 * of several runs that read the same row, exactly one changes the token
 * and owns the row. A claim also moves the due time `leaseMs` ahead, so
 * other runs skip the row while it is owned, and a run that dies holding it
 * releases it when the lease expires. Every later write of the row is
 * conditional on the owner's token, so a run whose lease expired cannot
 * overwrite the outcome of the run that took over. Delivery is therefore
 * **at least once**: a run that dies after the receiver accepted the
 * request but before recording it causes a second delivery of the same
 * event id.
 */

export interface CrmDispatchContext {
  adapter: DBAdapter;
  options: ResolvedCrmOptions;
  /** Better Auth's secret (decrypts the signing secrets). */
  authSecret: string;
  logger?: CrmLogger | undefined;
  /** Clock, for tests. */
  now?: () => Date;
}

/** A due row was taken by another run, or its lease expired and another run took over. */
class LeaseLost extends Error {}

/**
 * Compare-and-set on `lockToken`: applies `update` (with a new token) only
 * while the row still holds `expected`. Returns the new token, or `null` if
 * another run changed the row first. The returned row is checked by content
 * (Better Auth 1.6's MySQL adapter re-selects the row whether or not the
 * conditional update matched; see core/compare-and-set.ts).
 */
async function compareAndSet(
  adapter: Pick<DBAdapter, "update">,
  model: string,
  row: { id: string; lockToken?: string | null | undefined },
  update: Record<string, unknown>,
  extra: Where[] = [],
): Promise<string | null> {
  const token = createLockToken();
  const written = await adapter.update<{ lockToken?: string | null }>({
    model,
    where: [
      { field: "id", value: row.id },
      { field: "lockToken", value: row.lockToken ?? null },
      ...extra,
    ],
    update: { ...update, lockToken: token },
  });
  return written?.lockToken === token ? token : null;
}

function scopeClause(scopeId: string | undefined): Where[] {
  return scopeId === undefined ? [] : [{ field: "scopeId", value: scopeId }];
}

const later = (now: Date, ms: number) => new Date(now.getTime() + ms);

/**
 * Erasure guard (R-01 point 4; 30 §3.3, §3.4). For an event about a contact
 * (`core/erasure.ts`), whether that contact still exists in the event's
 * scope; `"erased"` when the stored payload is already the erasure marker.
 * Events about no contact are always `"live"`.
 */
async function subjectState(
  ctx: CrmDispatchContext,
  row: Pick<StoredOutboxEvent, "scopeId" | "event" | "payload">,
): Promise<{ state: "live" } | { state: "erased" } | { state: "gone"; contactId: string }> {
  const payload = parseStoredOutboxPayload(row.payload);
  if (isCrmErasureMarker(payload)) return { state: "erased" };
  const contactId = crmEventSubjectContactId(row.event, payload);
  if (contactId === null || !ctx.options.modules.contacts) return { state: "live" };
  const contact = await ctx.adapter.findOne<{ id: string; scopeId: string }>({
    model: CRM_MODELS.contact,
    where: [
      { field: "id", value: contactId },
      { field: "scopeId", value: row.scopeId },
    ],
  });
  return contact && contact.scopeId === row.scopeId
    ? { state: "live" }
    : { state: "gone", contactId };
}

/** Runs `task` over `items`, at most `concurrency` at a time. */
async function inParallel<T>(
  items: readonly T[],
  concurrency: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await task(item);
    }
  });
  await Promise.all(workers);
}

async function fanOut(
  ctx: CrmDispatchContext,
  settings: ResolvedCrmWebhookOptions,
  input: { limit: number; scopeId?: string | undefined },
  result: CrmWebhookDispatchResult,
): Promise<void> {
  const { adapter } = ctx;
  const clock = ctx.now ?? (() => new Date());
  const due = await adapter.findMany<StoredOutboxEvent>({
    model: CRM_MODELS.outbox,
    where: [
      { field: "status", value: "pending" },
      { field: "availableAt", operator: "lte", value: clock() },
      ...scopeClause(input.scopeId),
    ],
    sortBy: { field: "availableAt", direction: "asc" },
    limit: input.limit,
  });
  for (const row of due) {
    const now = clock();
    const attempts = Number(row.attempts) + 1;
    const token = await compareAndSet(
      adapter,
      CRM_MODELS.outbox,
      row,
      { availableAt: later(now, settings.leaseMs), attempts },
      [{ field: "status", value: "pending" }],
    );
    if (!token) continue;
    result.events.claimed++;
    // An event about a contact that no longer exists (erased, or deleted by
    // a version without erasure, or written concurrently with the erasure)
    // is redacted instead of fanned out.
    const subject = await subjectState(ctx, row);
    if (subject.state !== "live") {
      const contactId = subject.state === "gone" ? subject.contactId : erasedSubjectId(row.payload);
      if (contactId !== null) {
        await redactCrmContactEvents(adapter, { scopeId: row.scopeId, contactId }, [row.id], now);
      }
      continue;
    }
    try {
      await adapter.transaction(async (trx) => {
        for (const webhook of await readScopeWebhooks(trx, row.scopeId)) {
          // Same scope only; a webhook receives the events recorded while it
          // exists: not a backlog that predates it.
          if (webhook.scopeId !== row.scopeId || !subscribes(webhook, row.event)) continue;
          if (new Date(webhook.createdAt).getTime() > new Date(row.createdAt).getTime()) continue;
          const exists = await trx.findOne<{ id: string }>({
            model: CRM_MODELS.webhookDelivery,
            where: [
              { field: "webhookId", value: webhook.id },
              { field: "eventId", value: row.eventId },
            ],
          });
          if (exists) continue;
          await trx.create({
            model: CRM_MODELS.webhookDelivery,
            data: {
              scopeId: row.scopeId,
              webhookId: webhook.id,
              outboxId: row.id,
              eventId: row.eventId,
              event: row.event,
              status: "pending",
              attempts: 0,
              responseStatus: null,
              lastError: null,
              nextAttemptAt: now,
              deliveredAt: null,
              lockToken: null,
            },
          });
        }
        const done = await compareAndSet(
          trx,
          CRM_MODELS.outbox,
          { id: row.id, lockToken: token },
          {
            status: "processed",
            lastError: null,
          },
        );
        // Lease expired and another run took the event: roll back.
        if (!done) throw new LeaseLost();
      });
      result.events.processed++;
    } catch (error) {
      if (error instanceof LeaseLost) continue;
      const failed = attempts >= settings.retry.maxAttempts;
      ctx.logger?.warn(
        `[crm] webhooks: fan-out of event ${row.eventId} failed (${describeInternalError(error)})`,
      );
      const marked = await compareAndSet(
        adapter,
        CRM_MODELS.outbox,
        { id: row.id, lockToken: token },
        {
          status: failed ? "failed" : "pending",
          availableAt: failed ? now : later(now, crmWebhookRetryDelay(attempts, settings.retry)),
          lastError: describeWebhookError(error),
        },
      ).catch(() => null);
      if (marked && failed) result.events.failed++;
    }
  }
}

async function attemptDelivery(
  ctx: CrmDispatchContext,
  settings: ResolvedCrmWebhookOptions,
  row: StoredDelivery,
  result: CrmWebhookDispatchResult,
): Promise<void> {
  const { adapter } = ctx;
  const clock = ctx.now ?? (() => new Date());
  const now = clock();
  const attempts = Number(row.attempts) + 1;
  // Counted at claim time: a run that crashes mid-attempt still uses one up.
  const token = await compareAndSet(
    adapter,
    CRM_MODELS.webhookDelivery,
    row,
    { nextAttemptAt: later(now, settings.leaseMs), attempts },
    [{ field: "status", value: "pending" }],
  );
  if (!token) return;
  result.deliveries.claimed++;

  const finish = async (
    status: CrmWebhookDeliveryStatus,
    outcome: Partial<AttemptOutcome>,
    nextAttemptAt: Date | null = null,
  ): Promise<void> => {
    const at = clock();
    const written = await compareAndSet(
      adapter,
      CRM_MODELS.webhookDelivery,
      { id: row.id, lockToken: token },
      {
        status,
        nextAttemptAt,
        responseStatus: outcome.responseStatus ?? null,
        lastError: outcome.error ?? null,
        ...(status === "succeeded" ? { deliveredAt: at } : {}),
      },
    );
    if (!written) return; // lease lost: the run that took over reports it
    const counter = status === "pending" ? "retrying" : status;
    result.deliveries[counter]++;
    result.attempts.push({
      deliveryId: row.id,
      webhookId: row.webhookId,
      eventId: row.eventId,
      event: row.event,
      status,
      attempts,
      responseStatus: outcome.responseStatus ?? null,
      error: outcome.error ?? null,
      durationMs: outcome.durationMs ?? 0,
    });
  };

  // Loaded within the delivery's own scope: a delivery can never be sent
  // with another scope's webhook or event.
  const webhook = await adapter.findOne<StoredWebhook>({
    model: CRM_MODELS.webhook,
    where: [
      { field: "id", value: row.webhookId },
      { field: "scopeId", value: row.scopeId },
    ],
  });
  if (!webhook || webhook.scopeId !== row.scopeId) {
    // Deleted meanwhile (its deliveries go with it).
    await finish("canceled", { error: "webhook deleted" });
    return;
  }
  if (!isEnabled(webhook)) {
    await finish("canceled", { error: "webhook disabled" });
    return;
  }
  if (attempts > settings.retry.maxAttempts) {
    await finish("failed", { error: row.lastError ?? "maximum attempts reached" });
    return;
  }
  const event = await adapter.findOne<StoredOutboxEvent>({
    model: CRM_MODELS.outbox,
    where: [
      { field: "id", value: row.outboxId },
      { field: "scopeId", value: row.scopeId },
    ],
  });
  if (!event || event.scopeId !== row.scopeId || event.eventId !== row.eventId) {
    await finish("failed", { error: "event no longer available" });
    return;
  }
  if (isCrmErasureMarker(parseStoredOutboxPayload(event.payload))) {
    await finish("canceled", { error: CRM_ERASURE_REASON });
    return;
  }

  const failure = (error: unknown): AttemptOutcome => ({
    ok: false,
    responseStatus: null,
    error: describeWebhookError(error),
    retryAfterMs: null,
    durationMs: 0,
  });
  let built: { request: Awaited<ReturnType<typeof buildWebhookRequest>> } | { failed: unknown };
  try {
    built = {
      request: await buildWebhookRequest({
        url: webhook.url,
        body: { text: envelopeOf(event), id: event.eventId, type: event.event },
        deliveryId: row.id,
        secrets: await signingSecrets(ctx.authSecret, webhook, now),
        timeoutMs: settings.timeoutMs,
        now,
      }),
    };
  } catch (error) {
    built = { failed: error };
  }
  let outcome: AttemptOutcome;
  if ("failed" in built) {
    outcome = failure(built.failed);
  } else {
    // Final pre-send check (R-01 point 5; 30 §3.3 item 2), after every
    // other awaited step: the event's contact still exists, its payload is
    // not erased, and this run still owns the delivery. Nothing is awaited
    // between the check and the start of the request.
    const subject = await subjectState(ctx, event);
    if (subject.state !== "live") {
      await finish("canceled", { error: CRM_ERASURE_REASON });
      if (subject.state === "gone") {
        await redactCrmContactEvents(
          adapter,
          { scopeId: event.scopeId, contactId: subject.contactId },
          [event.id],
          clock(),
        );
      }
      return;
    }
    const current = await adapter.findOne<StoredDelivery>({
      model: CRM_MODELS.webhookDelivery,
      where: [
        { field: "id", value: row.id },
        { field: "scopeId", value: row.scopeId },
      ],
    });
    // Lease lost, or canceled by an erasure: the owner reports the outcome.
    if (current?.lockToken !== token || current.status !== "pending") return;
    try {
      outcome = await sendWebhookRequest(settings, built.request);
    } catch (error) {
      outcome = failure(error);
    }
  }
  if (outcome.ok) {
    await finish("succeeded", outcome);
  } else if (attempts >= settings.retry.maxAttempts) {
    await finish("failed", outcome);
  } else {
    const delay = crmWebhookRetryDelay(attempts, settings.retry, outcome.retryAfterMs);
    await finish("pending", outcome, later(clock(), delay));
  }
}

/** The contact id an erasure marker refers to, else `null`. */
function erasedSubjectId(stored: unknown): string | null {
  const payload = parseStoredOutboxPayload(stored);
  return isCrmErasureMarker(payload) ? payload.subject.id : null;
}

/**
 * A log-safe summary of an internal (database) error: its class name and
 * error code only. Driver messages can quote stored values, which may be
 * payload data, so they are never logged.
 */
function describeInternalError(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? `${name} ${code}` : name;
}

/** One dispatcher run. Never throws for a failing delivery; reports it instead. */
export async function dispatchCrmWebhooks(
  ctx: CrmDispatchContext,
  input: {
    limit?: number | undefined;
    concurrency?: number | undefined;
    scopeId?: string | undefined;
  },
): Promise<CrmWebhookDispatchResult> {
  const settings = ctx.options.webhooks;
  if (!settings) throw new Error("crm: the webhooks module is disabled");
  const limit = input.limit ?? CRM_WEBHOOK_LIMITS.defaultDispatchLimit;
  const concurrency = input.concurrency ?? CRM_WEBHOOK_LIMITS.defaultDispatchConcurrency;
  const result: CrmWebhookDispatchResult = {
    events: { claimed: 0, processed: 0, failed: 0 },
    deliveries: { claimed: 0, succeeded: 0, retrying: 0, failed: 0, canceled: 0 },
    attempts: [],
  };
  await fanOut(ctx, settings, { limit, scopeId: input.scopeId }, result);

  const clock = ctx.now ?? (() => new Date());
  const due = await ctx.adapter.findMany<StoredDelivery>({
    model: CRM_MODELS.webhookDelivery,
    where: [
      { field: "status", value: "pending" },
      { field: "nextAttemptAt", operator: "lte", value: clock() },
      ...scopeClause(input.scopeId),
    ],
    sortBy: { field: "nextAttemptAt", direction: "asc" },
    limit,
  });
  await inParallel(due, concurrency, async (row) => {
    try {
      await attemptDelivery(ctx, settings, row, result);
    } catch (error) {
      // A database error on one delivery must not abort the run; its lease
      // expires and a later run retries it.
      ctx.logger?.warn(
        `[crm] webhooks: delivery ${row.id} could not be processed (${describeInternalError(error)})`,
      );
    }
  });
  return result;
}
