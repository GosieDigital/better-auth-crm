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
      availableAt: meta.createdAt,
      lockToken: null,
      lastError: null,
      // The event's own time, so the envelope's `createdAt` equals the
      // metadata in-process handlers received.
      createdAt: meta.createdAt,
      updatedAt: meta.createdAt,
    },
  });
}
