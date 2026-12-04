import { APIError } from "better-auth/api";
import type { DBTransactionAdapter } from "better-auth/types";
import { enqueueCrmOutboxEvent, readScopeWebhooks } from "../modules/webhooks/outbox";
import type { StoredWebhook } from "../modules/webhooks/records";
import type { CrmAccess } from "./access";
import { CRM_ERROR_CODES } from "./errors";
import {
  type CrmEventMap,
  type CrmEventMetadata,
  type CrmEventName,
  createCrmEventMetadata,
  emitCrmAccessEvent,
} from "./events";
import { CRM_MODELS } from "./schema";

interface RecordedEvent {
  event: CrmEventName;
  payload: unknown;
  meta: CrmEventMetadata;
  /** The event was written to the outbox. */
  queued: boolean;
}

/**
 * Records the domain events of one write and publishes them
 * (docs/architecture/events.md):
 *
 * ```ts
 * const events = crmEventWriter(access);
 * const tag = await events.transaction(async (trx) => {
 *   const tag = await trx.create(…);
 *   await events.record(trx, "tag.created", { tag });
 *   return tag;
 * });
 * await events.emit();
 * ```
 *
 * - `record` builds the event's metadata (stable id, timestamp, scope) and,
 *   with webhooks enabled, writes the event to the outbox **with the write's
 *   transaction adapter**: the event commits with the change, or neither does.
 * - `transaction` wraps `adapter.transaction`. Events recorded by an attempt
 *   that throws are forgotten, so they are never emitted. In the default
 *   `"transactional"` outbox mode it refuses (500
 *   `WEBHOOK_OUTBOX_NOT_ATOMIC`), before anything is written, to run on an
 *   adapter whose transactions are not real.
 * - `emit` runs the in-process handlers, after the commit, in record order.
 *   Handler failures are logged, never thrown (as before 0.1.3).
 * - `discard` removes the outbox rows of the recorded events, for writes that
 *   are undone by a compensating transaction after commit.
 */
export interface CrmEventWriter {
  transaction<T>(fn: (trx: DBTransactionAdapter) => Promise<T>): Promise<T>;
  record<E extends CrmEventName>(
    trx: DBTransactionAdapter,
    event: E,
    payload: CrmEventMap[E],
  ): Promise<void>;
  discard(trx: DBTransactionAdapter): Promise<void>;
  emit(): Promise<void>;
}

export function crmEventWriter(access: CrmAccess): CrmEventWriter {
  const recorded: RecordedEvent[] = [];
  const webhooks = access.options.webhooks;
  // The scope's webhooks, read once per transaction attempt.
  let cache: { trx: DBTransactionAdapter; rows: Promise<StoredWebhook[]> } | undefined;

  return {
    async transaction(fn) {
      return access.adapter.transaction(async (trx) => {
        if (webhooks?.outbox === "transactional" && (trx as unknown) === access.adapter) {
          // Better Auth passes the adapter itself when it runs no transaction.
          access.logger?.error?.(
            "[crm] webhooks: the database adapter does not run transactions, so events cannot be written atomically. " +
              'Enable the adapter\'s transactions, or set webhooks.outbox to "best-effort".',
          );
          throw APIError.from("INTERNAL_SERVER_ERROR", CRM_ERROR_CODES.WEBHOOK_OUTBOX_NOT_ATOMIC);
        }
        const mark = recorded.length;
        try {
          return await fn(trx);
        } catch (error) {
          recorded.length = mark;
          throw error;
        } finally {
          cache = undefined;
        }
      });
    },

    async record(trx, event, payload) {
      const meta = createCrmEventMetadata(event, access.scopeId);
      let queued = false;
      if (webhooks) {
        if (cache?.trx !== trx) cache = { trx, rows: readScopeWebhooks(trx, access.scopeId) };
        queued = (await enqueueCrmOutboxEvent(trx, await cache.rows, meta, payload)) !== null;
      }
      recorded.push({ event, payload, meta, queued });
    },

    async discard(trx) {
      const ids = recorded.filter((entry) => entry.queued).map((entry) => entry.meta.id);
      recorded.length = 0;
      if (ids.length === 0) return;
      await trx.deleteMany({
        model: CRM_MODELS.outbox,
        where: [{ field: "eventId", operator: "in", value: ids }],
      });
    },

    async emit() {
      for (const entry of recorded.splice(0)) {
        await emitCrmAccessEvent(
          access,
          entry.event,
          entry.payload as CrmEventMap[typeof entry.event],
          entry.meta,
        );
      }
    },
  };
}
