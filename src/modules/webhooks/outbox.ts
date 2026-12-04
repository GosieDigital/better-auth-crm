import type { DBAdapter } from "better-auth/types";
import {
  type CrmEventMetadata,
  type CrmEventName,
  serializeCrmEventPayload,
} from "../../core/events";
import { CRM_MODELS } from "../../core/schema";
import { type StoredOutboxEvent, type StoredWebhook, subscribes } from "./records";

/** Upper bound of webhooks read per scope (the configurable limit's maximum). */
export const WEBHOOK_READ_LIMIT = 100;

/** The webhooks of a scope, read with the write's transaction adapter. */
export function readScopeWebhooks(
  adapter: Pick<DBAdapter, "findMany">,
  scopeId: string,
): Promise<StoredWebhook[]> {
  return adapter.findMany<StoredWebhook>({
    model: CRM_MODELS.webhook,
    where: [{ field: "scopeId", value: scopeId }],
    limit: WEBHOOK_READ_LIMIT,
  });
}

/**
 * The stored form of a payload: its exact JSON text, wrapped in an object.
 * Not the payload object itself: on databases without a native JSON type
 * Better Auth parses `json` columns with a reviver that turns ISO-8601-like
 * strings into `Date`s, which would alter string values (a custom attribute
 * holding `"2024-01-01T00:00:00Z"` would come back as
 * `"2024-01-01T00:00:00.000Z"`). The text is sent verbatim.
 */
export function encodeOutboxPayload(serialized: unknown): { json: string } {
  return { json: JSON.stringify(serialized) };
}

/** The JSON text of a stored payload (`encodeOutboxPayload`). */
export function decodeOutboxPayload(stored: unknown): string {
  const value = typeof stored === "string" ? (JSON.parse(stored) as unknown) : stored;
  const json = (value as { json?: unknown } | null)?.json;
  if (typeof json !== "string") throw new Error("crm webhooks: malformed outbox payload");
  return json;
}

/**
 * A hold on outbox events written by a change that may still be undone
 * after its commit (roadmap P-15: a contact create or link that can lose a
 * concurrent link of the same user). The rows are written with the change,
 * as usual, but are not due before `until`, and hold `token` as their lock
 * token, exactly like a dispatcher's claim: no dispatcher fans them out
 * while the writer still decides. The writer then either releases them
 * (`releaseCrmOutboxHold`) or deletes them with its undo. A writer that
 * dies in between loses nothing: the hold expires like a lease and the
 * events are dispatched (at least once).
 */
export interface CrmOutboxHold {
  until: Date;
  token: string;
}

/**
 * Makes held events due now, unless a dispatcher took them over after the
 * hold expired (then their lock token differs and nothing changes). Returns
 * nothing; the caller treats a failure as "released when the hold expires".
 */
export async function releaseCrmOutboxHold(
  adapter: Pick<DBAdapter, "updateMany">,
  input: { eventIds: string[]; token: string; availableAt: Date },
): Promise<void> {
  if (input.eventIds.length === 0) return;
  await adapter.updateMany({
    model: CRM_MODELS.outbox,
    where: [
      { field: "eventId", operator: "in", value: input.eventIds },
      { field: "lockToken", value: input.token },
      { field: "status", value: "pending" },
    ],
    update: { availableAt: input.availableAt, lockToken: null },
  });
}

/**
 * Writes an event to the outbox, with the transaction adapter of the write
 * that emits it — so both commit together, or neither does.
 *
 * The row is only written when an enabled webhook of the event's scope
 * subscribes to the event: scopes without webhooks pay one indexed read per
 * write and store nothing. (A webhook created concurrently with the write
 * may miss that one event; webhooks receive the events recorded after they
 * exist and while they are enabled.) The payload is serialized strictly
 * (`serializeCrmEventPayload`) and stored once; deliveries reference it.
 */
export async function enqueueCrmOutboxEvent(
  trx: Pick<DBAdapter, "create" | "findMany">,
  webhooks: readonly StoredWebhook[],
  meta: CrmEventMetadata,
  payload: unknown,
  hold?: CrmOutboxHold,
): Promise<StoredOutboxEvent | null> {
  if (
    !webhooks.some((webhook) => webhook.scopeId === meta.scopeId && subscribes(webhook, meta.event))
  ) {
    return null;
  }
  return trx.create<Record<string, unknown>, StoredOutboxEvent>({
    model: CRM_MODELS.outbox,
    data: {
      scopeId: meta.scopeId,
      eventId: meta.id,
      event: meta.event satisfies CrmEventName,
      payload: encodeOutboxPayload(serializeCrmEventPayload(payload)),
      status: "pending",
      attempts: 0,
      // A held event is due only when its hold expires, unless released.
      availableAt: hold ? hold.until : meta.createdAt,
      lockToken: hold ? hold.token : null,
      lastError: null,
      // The event's own time, so the envelope's `createdAt` equals the
      // metadata in-process handlers received.
      createdAt: meta.createdAt,
      updatedAt: meta.createdAt,
    },
  });
}
