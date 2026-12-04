import type { CrmEventName } from "../../core/events";

/**
 * Webhooks (docs/architecture/webhooks.md): durable, signed HTTP delivery of
 * CRM domain events through a transactional outbox, dispatched by the
 * application's own background jobs (`crmDispatchWebhooks`).
 */

/** An event a webhook subscribes to, or `"*"` for every event. */
export type CrmWebhookEventSelector = CrmEventName | "*";

/** A webhook endpoint registered in a CRM scope. Secrets are never part of it. */
export interface CrmWebhook {
  id: string;
  scopeId: string;
  /** Destination URL (HTTPS unless `webhooks.allowHttp`). */
  url: string;
  description: string | null;
  /** Subscribed events: event names, or `["*"]` for every event. */
  events: CrmWebhookEventSelector[];
  /** Disabled webhooks receive no new events; their pending deliveries are canceled. */
  enabled: boolean;
  /** When the signing secret was last rotated (`null`: never). */
  secretRotatedAt: Date | null;
  /** While set and in the future, requests are also signed with the previous secret. */
  previousSecretExpiresAt: Date | null;
  /** Better Auth user who created the webhook; `null` once that user is deleted. */
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A webhook and its signing secret: returned once, on create and on rotation. */
export interface CrmWebhookWithSecret {
  webhook: CrmWebhook;
  /** `whsec_…`. Store it now: it is never returned again. */
  secret: string;
}

/**
 * - `pending`: waiting for its next attempt (or being attempted right now);
 * - `succeeded`: the endpoint answered 2xx;
 * - `failed`: every attempt failed (dead letter); `crmRetryWebhookDelivery` re-queues it;
 * - `canceled`: the webhook was disabled before the delivery succeeded.
 */
export const CRM_WEBHOOK_DELIVERY_STATUSES = [
  "pending",
  "succeeded",
  "failed",
  "canceled",
] as const;

export type CrmWebhookDeliveryStatus = (typeof CRM_WEBHOOK_DELIVERY_STATUSES)[number];

/** Delivery of one event to one webhook, with its retry state. */
export interface CrmWebhookDelivery {
  id: string;
  scopeId: string;
  webhookId: string;
  /** The event's stable id (`evt_…`), also sent as `X-CRM-Event-Id`. */
  eventId: string;
  event: CrmEventName;
  status: CrmWebhookDeliveryStatus;
  /** Attempts started so far (an attempt interrupted by a crash counts). */
  attempts: number;
  /** HTTP status of the last attempt's response; `null` if none was received. */
  responseStatus: number | null;
  /** Short, sanitized reason of the last failure; never response bodies or secrets. */
  lastError: string | null;
  /** When the next attempt is due (`pending` only). */
  nextAttemptAt: Date | null;
  /** When the endpoint accepted the event (`succeeded` only). */
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** An outgoing webhook HTTP request, fully built and signed. */
export interface CrmWebhookRequest {
  url: string;
  headers: Record<string, string>;
  /** The exact bytes that were signed. */
  body: string;
  /** Total time allowed for the request, from connecting to the response status. */
  timeoutMs: number;
}

/** What a transport reports about a response. Bodies are not read. */
export interface CrmWebhookResponse {
  status: number;
  /** The `Retry-After` header, if any. */
  retryAfter?: string | null | undefined;
}

/**
 * Network rules every transport must apply to the URL it connects to
 * (`crmWebhookNetworkGuard` in core terms). The default Node transport
 * applies them to every resolved address at connection time.
 */
export interface CrmWebhookNetworkPolicy {
  allowHttp: boolean;
  allowPrivateNetworks: boolean;
}

/**
 * Sends one webhook request. Must not follow redirects (a redirect is a
 * failed attempt), must enforce `request.timeoutMs`, and must reject
 * destinations the policy forbids. Throwing is a failed attempt.
 */
export type CrmWebhookTransport = (
  request: CrmWebhookRequest,
  policy: CrmWebhookNetworkPolicy,
) => Promise<CrmWebhookResponse>;

/** Retry schedule of failed deliveries (exponential backoff with jitter). */
export interface CrmWebhookRetryOptions {
  /**
   * Attempts per delivery, including the first; then the delivery is
   * `failed` (dead letter). 1–25. @default 8
   */
  maxAttempts?: number;
  /** Delay before the second attempt; doubles per attempt. @default 30_000 (30 s) */
  initialDelayMs?: number;
  /** Upper bound of a single delay, also for `Retry-After`. @default 21_600_000 (6 h) */
  maxDelayMs?: number;
}

/** `webhooks` option of `crm()`: `true` for the defaults, or an object. */
export interface CrmWebhookOptions {
  /**
   * How events reach the outbox:
   * - `"transactional"` (default): an event is written in the same database
   *   transaction as the change that emits it — both commit or neither does.
   *   Requires an adapter that runs real transactions; `crm()` refuses to
   *   start (and every write is refused) on one that does not.
   * - `"best-effort"`: accept adapters without transactions. The event is
   *   written right after the change, in the same call; if that write fails
   *   the request fails (500), but the change is already stored and a crash
   *   between the two writes loses the event. See
   *   docs/architecture/webhooks.md › Adapter guarantees.
   * @default "transactional"
   */
  outbox?: "transactional" | "best-effort";
  /** Request timeout per attempt. 1 s – 60 s. @default 10_000 */
  timeoutMs?: number;
  retry?: CrmWebhookRetryOptions;
  /**
   * How long a dispatcher owns a claimed event or delivery. A worker that
   * crashes mid-delivery releases it when the lease expires. Must exceed
   * `timeoutMs`. @default 60_000
   */
  leaseMs?: number;
  /** Webhooks per scope. @default 25 */
  maxWebhooksPerScope?: number;
  /** Accept `http:` URLs. For local development only. @default false */
  allowHttp?: boolean;
  /**
   * Accept destinations on loopback, private, link-local and other
   * non-public addresses. For local development and tests only: in
   * production this re-opens server-side request forgery. @default false
   */
  allowPrivateNetworks?: boolean;
  /**
   * Sends the requests. Default: Node's `http`/`https` with DNS validation
   * at connection time (`node:http` must be available). On runtimes without
   * it (Cloudflare Workers, …) pass `crmFetchWebhookTransport()` or your own.
   */
  transport?: CrmWebhookTransport;
}

/** Validated webhook settings used at runtime. */
export interface ResolvedCrmWebhookOptions {
  outbox: "transactional" | "best-effort";
  timeoutMs: number;
  retry: Required<CrmWebhookRetryOptions>;
  leaseMs: number;
  maxWebhooksPerScope: number;
  network: CrmWebhookNetworkPolicy;
  transport: CrmWebhookTransport | undefined;
}

export interface CreateWebhookInput {
  url: string;
  events: CrmWebhookEventSelector[];
  description?: string;
  /** @default true */
  enabled?: boolean;
}

export interface UpdateWebhookInput {
  webhookId: string;
  url?: string;
  events?: CrmWebhookEventSelector[];
  /** `null` clears the description. */
  description?: string | null;
  enabled?: boolean;
}

export interface ListWebhooksInput {
  limit?: number | string;
  cursor?: string;
}

export interface RotateWebhookSecretInput {
  webhookId: string;
  /**
   * Seconds during which requests are signed with both the new and the
   * previous secret, so receivers can switch without dropping events.
   * 0 – 604800 (7 days). @default 86400
   */
  gracePeriodSeconds?: number;
}

export interface ListWebhookDeliveriesInput {
  webhookId: string;
  status?: CrmWebhookDeliveryStatus;
  limit?: number | string;
  cursor?: string;
}

/** Result of `crmTestWebhook`: one signed `webhook.test` request, sent now. */
export interface CrmWebhookTestResult {
  success: boolean;
  responseStatus: number | null;
  error: string | null;
  durationMs: number;
}

/** One delivery attempt made by a dispatcher run. */
export interface CrmWebhookDispatchAttempt {
  deliveryId: string;
  webhookId: string;
  eventId: string;
  event: CrmEventName;
  /** The delivery's status after the attempt (`pending`: a retry is scheduled). */
  status: CrmWebhookDeliveryStatus;
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  durationMs: number;
}

/** Result of one `crmDispatchWebhooks` run. */
export interface CrmWebhookDispatchResult {
  /** Outbox events turned into deliveries (fan-out). */
  events: { claimed: number; processed: number; failed: number };
  deliveries: {
    claimed: number;
    succeeded: number;
    retrying: number;
    failed: number;
    canceled: number;
  };
  attempts: CrmWebhookDispatchAttempt[];
}
