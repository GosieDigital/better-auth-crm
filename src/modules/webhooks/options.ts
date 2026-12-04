import { CrmConfigurationError } from "../../core/errors";
import type { CrmWebhookOptions, ResolvedCrmWebhookOptions } from "./types";

/** Defaults and bounds of the `webhooks` option. */
export const CRM_WEBHOOK_DEFAULTS = {
  timeoutMs: 10_000,
  leaseMs: 60_000,
  maxWebhooksPerScope: 25,
  retry: { maxAttempts: 8, initialDelayMs: 30_000, maxDelayMs: 21_600_000 },
} as const;

const BOUNDS = {
  timeoutMs: [1_000, 60_000],
  leaseMs: [5_000, 3_600_000],
  maxWebhooksPerScope: [1, 100],
  maxAttempts: [1, 25],
  initialDelayMs: [1_000, 86_400_000],
  maxDelayMs: [1_000, 7 * 86_400_000],
} as const;

function integerIn(name: string, value: unknown, [min, max]: readonly [number, number]): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new CrmConfigurationError(`webhooks.${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

/**
 * Validates the `webhooks` option. `undefined`, `null` and `false` disable
 * the module (`null`); `true` and an object enable it.
 */
export function resolveWebhookOptions(input: unknown): ResolvedCrmWebhookOptions | null {
  if (input === undefined || input === null || input === false) return null;
  if (input !== true && (typeof input !== "object" || Array.isArray(input))) {
    throw new CrmConfigurationError("webhooks must be a boolean or an options object.");
  }
  const options: CrmWebhookOptions = input === true ? {} : (input as CrmWebhookOptions);
  const outbox = options.outbox ?? "transactional";
  if (outbox !== "transactional" && outbox !== "best-effort") {
    throw new CrmConfigurationError('webhooks.outbox must be "transactional" or "best-effort".');
  }
  const timeoutMs = integerIn(
    "timeoutMs",
    options.timeoutMs ?? CRM_WEBHOOK_DEFAULTS.timeoutMs,
    BOUNDS.timeoutMs,
  );
  const leaseMs = integerIn(
    "leaseMs",
    options.leaseMs ?? CRM_WEBHOOK_DEFAULTS.leaseMs,
    BOUNDS.leaseMs,
  );
  if (leaseMs <= timeoutMs) {
    throw new CrmConfigurationError(
      "webhooks.leaseMs must exceed webhooks.timeoutMs, or a slow attempt could be taken over by another dispatcher while it is still running.",
    );
  }
  const retry = options.retry ?? {};
  if (typeof retry !== "object" || retry === null) {
    throw new CrmConfigurationError("webhooks.retry must be an object.");
  }
  const defaults = CRM_WEBHOOK_DEFAULTS.retry;
  const resolvedRetry = {
    maxAttempts: integerIn(
      "retry.maxAttempts",
      retry.maxAttempts ?? defaults.maxAttempts,
      BOUNDS.maxAttempts,
    ),
    initialDelayMs: integerIn(
      "retry.initialDelayMs",
      retry.initialDelayMs ?? defaults.initialDelayMs,
      BOUNDS.initialDelayMs,
    ),
    maxDelayMs: integerIn(
      "retry.maxDelayMs",
      retry.maxDelayMs ?? defaults.maxDelayMs,
      BOUNDS.maxDelayMs,
    ),
  };
  if (resolvedRetry.maxDelayMs < resolvedRetry.initialDelayMs) {
    throw new CrmConfigurationError(
      "webhooks.retry.maxDelayMs must be at least webhooks.retry.initialDelayMs.",
    );
  }
  for (const flag of ["allowHttp", "allowPrivateNetworks"] as const) {
    if (options[flag] !== undefined && typeof options[flag] !== "boolean") {
      throw new CrmConfigurationError(`webhooks.${flag} must be a boolean.`);
    }
  }
  if (options.transport !== undefined && typeof options.transport !== "function") {
    throw new CrmConfigurationError("webhooks.transport must be a function.");
  }
  return {
    outbox,
    timeoutMs,
    retry: resolvedRetry,
    leaseMs,
    maxWebhooksPerScope: integerIn(
      "maxWebhooksPerScope",
      options.maxWebhooksPerScope ?? CRM_WEBHOOK_DEFAULTS.maxWebhooksPerScope,
      BOUNDS.maxWebhooksPerScope,
    ),
    network: {
      allowHttp: options.allowHttp ?? false,
      allowPrivateNetworks: options.allowPrivateNetworks ?? false,
    },
    transport: options.transport,
  };
}
