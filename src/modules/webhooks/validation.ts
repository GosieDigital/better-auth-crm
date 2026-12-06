import * as z from "zod";
import { CRM_EVENT_SOURCES, type CrmEventName } from "../../core/events";
import { CRM_PAGINATION, idSchema, paginationSchema } from "../../validation/primitives";
import { CRM_WEBHOOK_URL_MAX_LENGTH } from "./network";
import { CRM_WEBHOOK_DELIVERY_STATUSES, type CrmWebhookEventSelector } from "./types";

/** Limits of webhook input. */
export const CRM_WEBHOOK_LIMITS = {
  maxDescriptionLength: 500,
  /** Longest allowed secret grace period on rotation (7 days). */
  maxGracePeriodSeconds: 604_800,
  defaultGracePeriodSeconds: 86_400,
  /** Largest `limit` of one `crmDispatchWebhooks` run. */
  maxDispatchLimit: 500,
  defaultDispatchLimit: 50,
  /** Largest `concurrency` of one `crmDispatchWebhooks` run. */
  maxDispatchConcurrency: 50,
  defaultDispatchConcurrency: 10,
  /** Largest `limit` of one `crmPruneWebhookEvents` call. */
  maxPruneLimit: 1000,
  /** Longest `olderThanSeconds` of `crmPruneWebhookEvents` (10 years). */
  maxPruneAgeSeconds: 315_360_000,
} as const;

const EVENT_NAMES = Object.keys(CRM_EVENT_SOURCES) as [CrmEventName, ...CrmEventName[]];
const SELECTORS = ["*", ...EVENT_NAMES] as [CrmWebhookEventSelector, ...CrmWebhookEventSelector[]];

/**
 * Subscribed events: unique event names, or exactly `["*"]`. Whether each
 * event can fire under the configuration is checked by the service
 * (`400 INVALID_WEBHOOK_EVENT`), like `crm()` checks event handlers.
 */
const eventsSchema = z
  .array(z.enum(SELECTORS))
  .min(1)
  .max(EVENT_NAMES.length)
  .refine((events) => new Set(events).size === events.length, "Events must be unique")
  .refine((events) => !events.includes("*") || events.length === 1, '"*" must be the only entry');

const urlSchema = z.string().trim().min(1).max(CRM_WEBHOOK_URL_MAX_LENGTH);
const descriptionSchema = z.string().max(CRM_WEBHOOK_LIMITS.maxDescriptionLength);

/** HTTP query values are strings: `"true"` / `"false"` are accepted too. */
const booleanQuerySchema = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((value) => value === "true"),
]);

export const createWebhookInputSchema = z.object({
  url: urlSchema,
  events: eventsSchema,
  description: descriptionSchema.optional(),
  enabled: z.boolean().optional(),
});

export const updateWebhookInputSchema = z.object({
  webhookId: idSchema,
  url: urlSchema.optional(),
  events: eventsSchema.optional(),
  description: descriptionSchema.nullable().optional(),
  enabled: z.boolean().optional(),
});

export const getWebhookInputSchema = z.object({ webhookId: idSchema });

export const deleteWebhookInputSchema = z.object({ webhookId: idSchema });

export const testWebhookInputSchema = z.object({ webhookId: idSchema });

export const listWebhooksInputSchema = paginationSchema.extend({
  enabled: booleanQuerySchema.optional(),
});

export const rotateWebhookSecretInputSchema = z.object({
  webhookId: idSchema,
  gracePeriodSeconds: z
    .number()
    .int()
    .min(0)
    .max(CRM_WEBHOOK_LIMITS.maxGracePeriodSeconds)
    .optional(),
});

export const listWebhookDeliveriesInputSchema = paginationSchema.extend({
  webhookId: idSchema,
  status: z.enum(CRM_WEBHOOK_DELIVERY_STATUSES).optional(),
});

export const retryWebhookDeliveryInputSchema = z.object({ deliveryId: idSchema });

export const dispatchWebhooksInputSchema = z.object({
  /** Outbox events fanned out, and deliveries attempted, in this run (each at most). */
  limit: z.number().int().min(1).max(CRM_WEBHOOK_LIMITS.maxDispatchLimit).optional(),
  /** Deliveries attempted in parallel. */
  concurrency: z.number().int().min(1).max(CRM_WEBHOOK_LIMITS.maxDispatchConcurrency).optional(),
  /** Restrict the run to one CRM scope (e.g. one tenant's worker). */
  scopeId: z.string().min(1).max(255).optional(),
});

export const pruneWebhookEventsInputSchema = z.object({
  /** Minimum age (since the last change) of the rows deleted. Default 30 days. */
  olderThanSeconds: z.number().int().min(0).max(CRM_WEBHOOK_LIMITS.maxPruneAgeSeconds).optional(),
  /** Also delete failed / canceled deliveries and failed outbox events. Default `false`. */
  includeFailed: z.boolean().optional(),
  /** Maximum age of failed / canceled deliveries and failed outbox events (R-07). Default: unset. */
  failedOlderThanSeconds: z
    .number()
    .int()
    .min(0)
    .max(CRM_WEBHOOK_LIMITS.maxPruneAgeSeconds)
    .optional(),
  /** Deliveries, and outbox events, deleted in this call (each at most). */
  limit: z.number().int().min(1).max(CRM_WEBHOOK_LIMITS.maxPruneLimit).optional(),
  /** Restrict the call to one CRM scope. */
  scopeId: z.string().min(1).max(255).optional(),
  /** Resume the outbox scan where the previous call stopped (its `cursor`). */
  cursor: z.string().min(1).max(CRM_PAGINATION.maxCursorLength).optional(),
});

export const webhookStatsInputSchema = z.object({
  /** Restrict the statistics to one CRM scope. */
  scopeId: z.string().min(1).max(255).optional(),
});
