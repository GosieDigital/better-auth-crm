import type { CrmSchema } from "../../core/compat";
import { CRM_MODELS, scopeField, timestampFields } from "../../core/schema";

/**
 * Webhook tables (docs/architecture/webhooks.md › Data model).
 *
 * - `crmWebhook`: an endpoint of one scope. `secret` / `previousSecret` hold
 *   the signing secrets **encrypted** (AES-256-GCM, key derived from the
 *   Better Auth secret); they are never returned by reads.
 * - `crmOutbox`: one row per emitted event, written in the transaction of the
 *   change that emits it, holding the event's only copy of its payload.
 *   `availableAt` doubles as the processing lease: claiming a row moves it
 *   `leaseMs` into the future, so a crashed worker's claim simply expires.
 * - `crmWebhookDelivery`: one row per (webhook, event), created when a
 *   dispatcher fans an outbox event out to the subscribed webhooks. It holds
 *   only retry state and references the outbox row for the payload, so
 *   payloads are never duplicated per webhook. `nextAttemptAt` doubles as
 *   the attempt lease the same way.
 *
 * `lockToken` is the compare-and-set token of the current claim: every
 * claim writes a new random token, and a worker only completes a row while
 * the row still holds its token.
 */
export function webhookSchema(): CrmSchema {
  return {
    [CRM_MODELS.webhook]: {
      fields: {
        ...scopeField(),
        url: { type: "string", required: true },
        description: { type: "string", required: false },
        events: { type: "json", required: true },
        enabled: { type: "boolean", required: true, defaultValue: true },
        secret: { type: "string", required: true },
        previousSecret: { type: "string", required: false },
        previousSecretExpiresAt: { type: "date", required: false },
        secretRotatedAt: { type: "date", required: false },
        createdByUserId: {
          type: "string",
          required: false,
          references: { model: "user", field: "id", onDelete: "set null" },
        },
        ...timestampFields(),
      },
    },
    [CRM_MODELS.outbox]: {
      fields: {
        ...scopeField(),
        eventId: { type: "string", required: true, unique: true },
        event: { type: "string", required: true },
        payload: { type: "json", required: true },
        /** `pending` → `processed` (fanned out) or `failed` (gave up). */
        status: { type: "string", required: true },
        attempts: { type: "number", required: true, defaultValue: 0 },
        availableAt: { type: "date", required: true },
        lockToken: { type: "string", required: false },
        lastError: { type: "string", required: false },
        ...timestampFields(),
      },
      indexes: [
        // Dispatcher: due events. Pruning: old finished events, oldest first.
        { fields: ["status", "availableAt"] },
        { fields: ["status", "updatedAt"] },
        // Erasure and export (0.1.5, D-104): the scan of one scope's events
        // in `createdAt` order (`findCrmContactEventIds`). The single-column
        // `scopeId` index stays. Better Auth 1.6 ignores table-level indexes:
        // there the deployer creates it by hand (docs/guides/upgrading.md).
        { fields: ["scopeId", "createdAt"] },
      ],
    },
    [CRM_MODELS.webhookDelivery]: {
      fields: {
        ...scopeField(),
        webhookId: {
          type: "string",
          required: true,
          index: true,
          references: { model: CRM_MODELS.webhook, field: "id", onDelete: "cascade" },
        },
        outboxId: {
          type: "string",
          required: true,
          index: true,
          references: { model: CRM_MODELS.outbox, field: "id", onDelete: "cascade" },
        },
        eventId: { type: "string", required: true },
        event: { type: "string", required: true },
        status: { type: "string", required: true },
        attempts: { type: "number", required: true, defaultValue: 0 },
        responseStatus: { type: "number", required: false },
        lastError: { type: "string", required: false },
        nextAttemptAt: { type: "date", required: false },
        deliveredAt: { type: "date", required: false },
        lockToken: { type: "string", required: false },
        ...timestampFields(),
      },
      indexes: [
        // Dispatcher: due deliveries. Pruning: old finished deliveries.
        { fields: ["status", "nextAttemptAt"] },
        { fields: ["status", "updatedAt"] },
        { fields: ["webhookId", "eventId"], unique: true },
      ],
    },
  };
}
