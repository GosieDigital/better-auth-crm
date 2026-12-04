import { CRM_VERSION } from "../../core/constants";
import { CRM_EVENT_VERSION } from "../../core/events";
import { CrmWebhookUrlError } from "./network";
import { decodeOutboxPayload } from "./outbox";
import type { StoredWebhook } from "./records";
import {
  CrmWebhookSecretError,
  crmWebhookSignatureHeader,
  decryptCrmWebhookSecret,
} from "./signing";
import { CrmWebhookTimeoutError, crmNodeWebhookTransport } from "./transport";
import type { CrmWebhookRequest, CrmWebhookRetryOptions, ResolvedCrmWebhookOptions } from "./types";

/**
 * Building, signing and sending one webhook request, and the retry schedule.
 * Shared by the dispatcher and `crmTestWebhook`.
 */

/** Headers of every webhook request (lower-case on the wire). */
export const CRM_WEBHOOK_HEADERS = {
  event: "X-CRM-Event",
  eventId: "X-CRM-Event-Id",
  delivery: "X-CRM-Delivery",
  timestamp: "X-CRM-Timestamp",
  signature: "X-CRM-Signature",
} as const;

/** Event type of the request `crmTestWebhook` sends. Not a domain event. */
export const CRM_WEBHOOK_TEST_EVENT = "webhook.test";

/** The JSON body of a webhook request. */
export interface CrmWebhookBody {
  id: string;
  type: string;
  version: number;
  createdAt: string;
  scopeId: string;
  data: unknown;
}

/** The secrets a request is signed with: the current one, and the previous one during its grace period. */
export async function signingSecrets(
  authSecret: string,
  webhook: StoredWebhook,
  now: Date,
): Promise<string[]> {
  const secrets = [await decryptCrmWebhookSecret(authSecret, webhook.secret)];
  const expiresAt = webhook.previousSecretExpiresAt;
  if (webhook.previousSecret && expiresAt && new Date(expiresAt).getTime() > now.getTime()) {
    try {
      secrets.push(await decryptCrmWebhookSecret(authSecret, webhook.previousSecret));
    } catch {
      // The previous secret is a courtesy; the current one still signs.
    }
  }
  return secrets;
}

/** Builds the signed request for `body` (serialized once: the signed bytes are the sent bytes). */
export async function buildWebhookRequest(input: {
  url: string;
  /** The body, or its JSON text (sent as is). */
  body: CrmWebhookBody | { text: string; id: string; type: string };
  deliveryId: string;
  secrets: readonly string[];
  timeoutMs: number;
  now: Date;
}): Promise<CrmWebhookRequest> {
  const body = "text" in input.body ? input.body.text : JSON.stringify(input.body);
  const timestamp = Math.floor(input.now.getTime() / 1000);
  return {
    url: input.url,
    body,
    timeoutMs: input.timeoutMs,
    headers: {
      "content-type": "application/json",
      "user-agent": `better-auth-crm-webhooks/${CRM_VERSION}`,
      [CRM_WEBHOOK_HEADERS.event]: input.body.type,
      [CRM_WEBHOOK_HEADERS.eventId]: input.body.id,
      [CRM_WEBHOOK_HEADERS.delivery]: input.deliveryId,
      [CRM_WEBHOOK_HEADERS.timestamp]: String(timestamp),
      [CRM_WEBHOOK_HEADERS.signature]: await crmWebhookSignatureHeader(
        input.secrets,
        timestamp,
        body,
      ),
    },
  };
}

export interface AttemptOutcome {
  ok: boolean;
  responseStatus: number | null;
  /** Sanitized failure reason; `null` on success. */
  error: string | null;
  /** Milliseconds requested by a `Retry-After` header, if any. */
  retryAfterMs: number | null;
  durationMs: number;
}

/**
 * A failure reason that is safe to store and show to the webhook's owner:
 * the kind of failure and, for network errors, the system error code. Never
 * a response body, a header value, the payload or a secret.
 */
export function describeWebhookError(error: unknown): string {
  if (error instanceof CrmWebhookUrlError) return `blocked: ${error.message}`;
  if (error instanceof CrmWebhookTimeoutError) return error.message;
  if (error instanceof CrmWebhookSecretError) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)) return `network error: ${code}`;
  const causeCode = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (typeof causeCode === "string" && /^[A-Z0-9_]{2,40}$/.test(causeCode)) {
    return `network error: ${causeCode}`;
  }
  return "request failed";
}

function parseRetryAfter(value: string | null | undefined, now: Date): number | null {
  if (!value) return null;
  if (/^\d{1,9}$/.test(value.trim())) return Number(value.trim()) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now.getTime());
}

/** Sends a built request with the configured (or default) transport. Never throws. */
export async function sendWebhookRequest(
  settings: ResolvedCrmWebhookOptions,
  request: CrmWebhookRequest,
): Promise<AttemptOutcome> {
  const started = Date.now();
  const transport = settings.transport ?? crmNodeWebhookTransport;
  try {
    const response = await transport(request, settings.network);
    const durationMs = Date.now() - started;
    const ok = response.status >= 200 && response.status < 300;
    const redirect = response.status >= 300 && response.status < 400;
    return {
      ok,
      responseStatus: response.status || null,
      error: ok
        ? null
        : redirect
          ? `HTTP ${response.status}: redirects are not followed`
          : `HTTP ${response.status}`,
      retryAfterMs:
        response.status === 429 || response.status === 503
          ? parseRetryAfter(response.retryAfter, new Date())
          : null,
      durationMs,
    };
  } catch (error) {
    return {
      ok: false,
      responseStatus: null,
      error: describeWebhookError(error),
      retryAfterMs: null,
      durationMs: Date.now() - started,
    };
  }
}

/**
 * Delay before attempt `attempt + 1` after `attempt` failed attempts:
 * exponential (`initialDelayMs · 2^(attempt−1)`, capped at `maxDelayMs`)
 * with "equal jitter" — a uniformly random value between half and all of
 * it — so receivers recovering from an outage are not hit by synchronized
 * retries. A `Retry-After` (429 / 503) longer than that is honored, up to
 * `maxDelayMs`.
 */
export function crmWebhookRetryDelay(
  attempt: number,
  retry: Required<CrmWebhookRetryOptions>,
  retryAfterMs: number | null = null,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(
    retry.maxDelayMs,
    retry.initialDelayMs * 2 ** Math.max(0, Math.min(attempt - 1, 40)),
  );
  const jittered = Math.round(exponential / 2 + random() * (exponential / 2));
  return Math.min(retry.maxDelayMs, Math.max(jittered, retryAfterMs ?? 0));
}

/**
 * The JSON text of the envelope of an event stored in the outbox. The
 * payload's stored JSON text is embedded verbatim, never re-parsed.
 */
export function envelopeOf(row: {
  eventId: string;
  event: string;
  scopeId: string;
  createdAt: Date;
  payload: unknown;
}): string {
  const head = JSON.stringify({
    id: row.eventId,
    type: row.event,
    version: CRM_EVENT_VERSION,
    createdAt: new Date(row.createdAt).toISOString(),
    scopeId: row.scopeId,
  });
  return `${head.slice(0, -1)},"data":${decodeOutboxPayload(row.payload)}}`;
}
