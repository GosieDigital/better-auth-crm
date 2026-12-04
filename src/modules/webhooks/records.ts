import type { CrmEventName } from "../../core/events";
import type {
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWebhookDeliveryStatus,
  CrmWebhookEventSelector,
} from "./types";

/** A `crmWebhook` row as stored (secrets encrypted). Internal only. */
export interface StoredWebhook {
  id: string;
  scopeId: string;
  url: string;
  description?: string | null;
  events: unknown;
  enabled: boolean | number;
  secret: string;
  previousSecret?: string | null;
  previousSecretExpiresAt?: Date | null;
  secretRotatedAt?: Date | null;
  createdByUserId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A `crmOutbox` row. */
export interface StoredOutboxEvent {
  id: string;
  scopeId: string;
  eventId: string;
  event: CrmEventName;
  payload: unknown;
  status: "pending" | "processed" | "failed";
  attempts: number;
  availableAt: Date;
  lockToken?: string | null;
  lastError?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A `crmWebhookDelivery` row. */
export interface StoredDelivery {
  id: string;
  scopeId: string;
  webhookId: string;
  outboxId: string;
  eventId: string;
  event: CrmEventName;
  status: CrmWebhookDeliveryStatus;
  attempts: number;
  responseStatus?: number | null;
  lastError?: string | null;
  nextAttemptAt?: Date | null;
  deliveredAt?: Date | null;
  lockToken?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** JSON fields come back as strings on adapters without native JSON (SQLite). */
export function parseJsonField(value: unknown): unknown {
  return typeof value === "string" ? (JSON.parse(value) as unknown) : value;
}

export function storedEvents(row: Pick<StoredWebhook, "events">): CrmWebhookEventSelector[] {
  const events = parseJsonField(row.events);
  return Array.isArray(events) ? (events as CrmWebhookEventSelector[]) : [];
}

export function isEnabled(row: Pick<StoredWebhook, "enabled">): boolean {
  return row.enabled === true || row.enabled === 1;
}

/** Whether `row` receives `event`: enabled and subscribed (by name or `"*"`). */
export function subscribes(row: StoredWebhook, event: string): boolean {
  if (!isEnabled(row)) return false;
  const events = storedEvents(row);
  return events.includes("*") || events.includes(event as CrmEventName);
}

const toDate = (value: Date | null | undefined): Date | null =>
  value == null ? null : new Date(value);

/** The public form of a webhook: never its secrets. */
export function toWebhook(row: StoredWebhook): CrmWebhook {
  return {
    id: row.id,
    scopeId: row.scopeId,
    url: row.url,
    description: row.description ?? null,
    events: storedEvents(row),
    enabled: isEnabled(row),
    secretRotatedAt: toDate(row.secretRotatedAt),
    previousSecretExpiresAt: toDate(row.previousSecretExpiresAt),
    createdByUserId: row.createdByUserId ?? null,
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  };
}

/** The public form of a delivery: never its lock token. */
export function toDelivery(row: StoredDelivery): CrmWebhookDelivery {
  return {
    id: row.id,
    scopeId: row.scopeId,
    webhookId: row.webhookId,
    eventId: row.eventId,
    event: row.event,
    status: row.status,
    attempts: Number(row.attempts),
    responseStatus: row.responseStatus == null ? null : Number(row.responseStatus),
    lastError: row.lastError ?? null,
    nextAttemptAt: row.status === "pending" ? toDate(row.nextAttemptAt) : null,
    deliveredAt: toDate(row.deliveredAt),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  };
}

/** A new random claim token. */
export function createLockToken(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
