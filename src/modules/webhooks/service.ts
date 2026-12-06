import { APIError } from "better-auth/api";
import type { DBTransactionAdapter, Where } from "better-auth/types";
import {
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmScopeWhere,
  findCrmRecord,
  findCrmScopedPage,
} from "../../core/access";
import { updateCrmRecordIf } from "../../core/compare-and-set";
import { isCrmContactSubjectEvent, isCrmErasureMarker } from "../../core/erasure";
import { CRM_ERROR_CODES } from "../../core/errors";
import { createCrmEventId } from "../../core/events";
import { type CrmPage, findCrmPage } from "../../core/listing";
import { isEmittableCrmEvent } from "../../core/options";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import {
  buildWebhookRequest,
  CRM_WEBHOOK_TEST_EVENT,
  describeWebhookError,
  sendWebhookRequest,
  signingSecrets,
} from "./delivery";
import { parseStoredOutboxPayload } from "./erasure";
import { assertCrmWebhookUrl, CrmWebhookUrlError } from "./network";
import {
  createLockToken,
  type StoredDelivery,
  type StoredOutboxEvent,
  type StoredWebhook,
  toDelivery,
  toWebhook,
} from "./records";
import { encryptCrmWebhookSecret, generateCrmWebhookSecret } from "./signing";
import type {
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWebhookDeliveryStatus,
  CrmWebhookEventSelector,
  CrmWebhookTestResult,
  CrmWebhookWithSecret,
  ResolvedCrmWebhookOptions,
} from "./types";
import { CRM_WEBHOOK_LIMITS } from "./validation";

/**
 * Webhook management (docs/architecture/webhooks.md). Every operation runs
 * through the access layer: HTTP callers need the `webhook:*` permission of
 * the operation and only ever see webhooks and deliveries of their scope;
 * missing, other-scope and denied are the same `404`.
 *
 * Signing secrets are generated here (256 random bits), stored encrypted,
 * and returned exactly twice in a webhook's life: by create and by rotate.
 */

/** Better Auth's secret, from which the secret-encryption key is derived. */
export type CrmAuthSecret = string;

function settingsOf(access: CrmAccess): ResolvedCrmWebhookOptions {
  const settings = access.options.webhooks;
  if (!settings) throw new Error("crm: the webhooks module is disabled");
  return settings;
}

function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

/** Validates a URL against the network policy; `400 INVALID_WEBHOOK_URL` with the reason. */
function validUrl(access: CrmAccess, url: string): string {
  try {
    return assertCrmWebhookUrl(url, settingsOf(access).network).href;
  } catch (error) {
    if (!(error instanceof CrmWebhookUrlError)) throw error;
    throw APIError.from("BAD_REQUEST", {
      code: CRM_ERROR_CODES.INVALID_WEBHOOK_URL.code,
      message: `${CRM_ERROR_CODES.INVALID_WEBHOOK_URL.message}: ${error.message}`,
    });
  }
}

/** Every subscribed event must be one the configuration emits (as for `events` handlers). */
function validEvents(
  access: CrmAccess,
  events: CrmWebhookEventSelector[],
): CrmWebhookEventSelector[] {
  const invalid = events.filter(
    (event) => event !== "*" && !isEmittableCrmEvent(access.options, event),
  );
  if (invalid.length > 0) {
    throw APIError.from("BAD_REQUEST", {
      code: CRM_ERROR_CODES.INVALID_WEBHOOK_EVENT.code,
      message: `${CRM_ERROR_CODES.INVALID_WEBHOOK_EVENT.message}: ${invalid.join(", ")}`,
    });
  }
  return events;
}

/**
 * A04-S1 (legal §19, AUD-015-A04; R-14): a webhook that receives events
 * with a contact's data but is subscribed to neither `contact.deleted` nor
 * `"*"` is not told when that contact is deleted or erased. Warns through
 * Better Auth's logger with the webhook id and the event names only (never
 * the URL, the description or the secret). A warning only: what is stored
 * and delivered does not change, and a failing logger does not change the
 * outcome.
 *
 * `reenabled` (IMP-16, maintainer Q-04, legal §31.5): the webhook was
 * switched from disabled to enabled and the request did not set its events;
 * the stored subscription is checked, and the text is Legal's.
 */
function warnIfErasureNotSubscribed(
  access: CrmAccess,
  webhookId: string,
  events: readonly CrmWebhookEventSelector[],
  reenabled = false,
): void {
  if (events.includes("*") || events.includes("contact.deleted")) return;
  const inScope = events.filter((event) => isCrmContactSubjectEvent(event));
  if (inScope.length === 0) return;
  const notTold =
    'is not subscribed to "contact.deleted": it is not told when a contact is deleted or erased';
  try {
    access.logger?.warn(
      reenabled
        ? `[crm] webhook ${webhookId} is enabled and receives contact data, but ${notTold}`
        : `[crm] webhook ${webhookId} receives events with contact data (${inScope.join(", ")}) ` +
            `but ${notTold}`,
    );
  } catch {
    // Logging must not change the outcome of the request.
  }
}

/**
 * Registers a webhook in the access's scope and returns it with its signing
 * secret — the only time, besides rotation, the secret is ever returned.
 * Needs `webhook:create`. At most `webhooks.maxWebhooksPerScope` per scope.
 */
export async function createWebhook(
  access: CrmAccess,
  authSecret: string,
  data: {
    url: string;
    events: CrmWebhookEventSelector[];
    description?: string | undefined;
    enabled?: boolean | undefined;
  },
): Promise<CrmWebhookWithSecret> {
  await authorizeCrmAction(access, { action: "webhook:create" });
  const url = validUrl(access, data.url);
  const events = validEvents(access, data.events);
  const secret = generateCrmWebhookSecret();
  const encrypted = await encryptCrmWebhookSecret(authSecret, secret);
  const row = await access.adapter.transaction(async (trx) => {
    const count = await trx.count({ model: CRM_MODELS.webhook, where: crmScopeWhere(access) });
    if (count >= settingsOf(access).maxWebhooksPerScope) {
      throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.WEBHOOK_LIMIT_REACHED);
    }
    return trx.create<Record<string, unknown>, StoredWebhook>({
      model: CRM_MODELS.webhook,
      data: {
        scopeId: access.scopeId,
        url,
        description: data.description ?? null,
        events,
        enabled: data.enabled ?? true,
        secret: encrypted,
        previousSecret: null,
        previousSecretExpiresAt: null,
        secretRotatedAt: null,
        createdByUserId: actorOf(access),
      },
    });
  });
  const webhook = toWebhook(row);
  warnIfErasureNotSubscribed(access, webhook.id, webhook.events);
  return { webhook, secret };
}

/** By id within the scope. Missing, out-of-scope and denied → `WEBHOOK_NOT_FOUND`. */
export async function getWebhook(
  access: CrmAccess,
  data: { webhookId: string },
): Promise<CrmWebhook> {
  return toWebhook(
    await findCrmRecord(access, { type: "webhook", id: data.webhookId, action: "webhook:read" }),
  );
}

/**
 * The scope's webhooks, oldest first, optionally only enabled or disabled
 * ones. Needs `webhook:list` (with the policy's list constraint) and
 * `webhook:read` on every returned webhook (ADR 0025).
 */
export async function listWebhooks(
  access: CrmAccess,
  data: { enabled?: boolean | undefined; limit?: number | undefined; cursor?: string | undefined },
): Promise<CrmPage<CrmWebhook>> {
  const grant = await authorizeCrmList(access, "webhook");
  const page = await findCrmScopedPage(access, grant, {
    filters: { enabled: data.enabled },
    sortBy: { field: "createdAt", direction: "asc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  return { ...page, items: page.items.map(toWebhook) };
}

/**
 * Changes a webhook's URL, events, description or enabled state. Needs
 * `webhook:update`. Disabling cancels its pending deliveries (status
 * `canceled`, re-queueable with `crmRetryWebhookDelivery`), and no events
 * are recorded for it while it is disabled. Logs the A04-S1 warning when
 * the request sets events, or re-enables a disabled webhook, and the
 * subscription lacks `contact.deleted` (see `warnIfErasureNotSubscribed`).
 */
export async function updateWebhook(
  access: CrmAccess,
  data: {
    webhookId: string;
    url?: string | undefined;
    events?: CrmWebhookEventSelector[] | undefined;
    description?: string | null | undefined;
    enabled?: boolean | undefined;
  },
): Promise<CrmWebhook> {
  const current = toWebhook(
    await findCrmRecord(access, { type: "webhook", id: data.webhookId, action: "webhook:update" }),
  );
  const update: Record<string, unknown> = {};
  if (data.url !== undefined) {
    const url = validUrl(access, data.url);
    if (url !== current.url) update.url = url;
  }
  let events: CrmWebhookEventSelector[] | undefined;
  if (data.events !== undefined) {
    events = validEvents(access, data.events);
    if (JSON.stringify(events) !== JSON.stringify(current.events)) update.events = events;
  }
  if (data.description !== undefined && data.description !== current.description) {
    update.description = data.description;
  }
  if (data.enabled !== undefined && data.enabled !== current.enabled) update.enabled = data.enabled;
  if (Object.keys(update).length === 0) {
    if (events !== undefined) warnIfErasureNotSubscribed(access, current.id, events);
    return current;
  }

  const row = await access.adapter.transaction(async (trx) => {
    const row = await trx.update<StoredWebhook>({
      model: CRM_MODELS.webhook,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
      update,
    });
    if (!row) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.WEBHOOK_NOT_FOUND);
    if (update.enabled === false) {
      // A new lock token voids any claim a dispatcher holds on them.
      await trx.updateMany({
        model: CRM_MODELS.webhookDelivery,
        where: [
          { field: "webhookId", value: current.id },
          { field: "status", value: "pending" },
          ...crmScopeWhere(access),
        ],
        update: {
          status: "canceled",
          nextAttemptAt: null,
          lastError: "webhook disabled",
          lockToken: createLockToken(),
        },
      });
    }
    return row;
  });
  const webhook = toWebhook(row);
  if (events !== undefined) warnIfErasureNotSubscribed(access, webhook.id, webhook.events);
  // IMP-16 (Q-04): re-enabled without new events: check what is stored.
  else if (update.enabled === true) {
    warnIfErasureNotSubscribed(access, webhook.id, webhook.events, true);
  }
  return webhook;
}

/** Deletes a webhook and all its deliveries (`cascade`). Needs `webhook:delete`. */
export async function deleteWebhook(
  access: CrmAccess,
  data: { webhookId: string },
): Promise<{ success: true }> {
  const webhook = await findCrmRecord(access, {
    type: "webhook",
    id: data.webhookId,
    action: "webhook:delete",
  });
  await access.adapter.transaction(async (trx: DBTransactionAdapter) => {
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.webhook,
      id: webhook.id,
      scopeId: webhook.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.webhook,
      where: [{ field: "id", value: webhook.id }, ...crmScopeWhere(access)],
    });
  });
  return { success: true };
}

/**
 * Issues a new signing secret and returns it (once). Needs `webhook:rotate`.
 * For `gracePeriodSeconds` (default one day, `0` for none) requests carry a
 * second `v1=` signature made with the previous secret, so receivers can
 * deploy the new secret without rejecting requests in between. Rotating
 * again replaces the previous secret: only the latest two are ever valid.
 */
export async function rotateWebhookSecret(
  access: CrmAccess,
  authSecret: string,
  data: { webhookId: string; gracePeriodSeconds?: number | undefined },
): Promise<CrmWebhookWithSecret> {
  const current = await findCrmRecord(access, {
    type: "webhook",
    id: data.webhookId,
    action: "webhook:rotate",
  });
  const grace = data.gracePeriodSeconds ?? CRM_WEBHOOK_LIMITS.defaultGracePeriodSeconds;
  const now = new Date();
  const secret = generateCrmWebhookSecret();
  const encrypted = await encryptCrmWebhookSecret(authSecret, secret);
  const row = await access.adapter.transaction(async (trx) =>
    updateCrmRecordIf<StoredWebhook>(trx, {
      model: CRM_MODELS.webhook,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(access)],
      update: {
        secret: encrypted,
        previousSecret: grace > 0 ? current.secret : null,
        previousSecretExpiresAt: grace > 0 ? new Date(now.getTime() + grace * 1000) : null,
        secretRotatedAt: now,
      },
      // Compare-and-set on the stored secret: of two concurrent rotations
      // only one wins, so the returned secret is always the one stored.
      guard: { field: "secret", expected: current.secret },
      notFound: CRM_ERROR_CODES.WEBHOOK_NOT_FOUND,
      conflict: CRM_ERROR_CODES.WEBHOOK_SECRET_CONFLICT,
    }),
  );
  return { webhook: toWebhook(row), secret };
}

/**
 * Sends one signed `webhook.test` request to the webhook now (also when it
 * is disabled) and reports the outcome. Nothing is stored or retried. Needs
 * `webhook:test`. The request goes through the same URL and network checks
 * as deliveries.
 */
export async function testWebhook(
  access: CrmAccess,
  authSecret: string,
  data: { webhookId: string },
): Promise<CrmWebhookTestResult> {
  const settings = settingsOf(access);
  const webhook = await findCrmRecord(access, {
    type: "webhook",
    id: data.webhookId,
    action: "webhook:test",
  });
  const now = new Date();
  let secrets: string[];
  try {
    secrets = await signingSecrets(authSecret, webhook, now);
  } catch (error) {
    return {
      success: false,
      responseStatus: null,
      error: describeWebhookError(error),
      durationMs: 0,
    };
  }
  const eventId = createCrmEventId();
  const request = await buildWebhookRequest({
    url: webhook.url,
    body: {
      id: eventId,
      type: CRM_WEBHOOK_TEST_EVENT,
      version: 1,
      createdAt: now.toISOString(),
      scopeId: webhook.scopeId,
      data: { webhookId: webhook.id },
    },
    deliveryId: `test_${eventId.slice(4)}`,
    secrets,
    timeoutMs: settings.timeoutMs,
    now,
  });
  const outcome = await sendWebhookRequest(settings, request);
  return {
    success: outcome.ok,
    responseStatus: outcome.responseStatus,
    error: outcome.error,
    durationMs: outcome.durationMs,
  };
}

/**
 * One webhook's deliveries, newest first, optionally of one status. Needs
 * `webhook:read` on the webhook (else `404 WEBHOOK_NOT_FOUND`).
 */
export async function listWebhookDeliveries(
  access: CrmAccess,
  data: {
    webhookId: string;
    status?: CrmWebhookDeliveryStatus | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<CrmWebhookDelivery>> {
  const webhook = await findCrmRecord(access, {
    type: "webhook",
    id: data.webhookId,
    action: "webhook:read",
  });
  const where: Where[] = [{ field: "webhookId", value: webhook.id }, ...crmScopeWhere(access)];
  if (data.status) where.push({ field: "status", value: data.status, connector: "AND" });
  const page = await findCrmPage<StoredDelivery>(access.adapter, {
    model: CRM_MODELS.webhookDelivery,
    where,
    sortBy: { field: "createdAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  // Defense in depth: never a row of another scope or webhook.
  if (page.items.some((row) => row.scopeId !== access.scopeId || row.webhookId !== webhook.id)) {
    throw new Error("listWebhookDeliveries: adapter returned a row outside the webhook");
  }
  return { ...page, items: page.items.map(toDelivery) };
}

/**
 * Re-queues a `failed`, `canceled` or `succeeded` delivery for an immediate
 * attempt, with a fresh attempt budget. Needs `webhook:retry` on its webhook
 * (else `404 WEBHOOK_DELIVERY_NOT_FOUND`). A `pending` delivery is already
 * queued: `409 WEBHOOK_DELIVERY_PENDING`. A delivery of an event whose
 * data was erased (R-01) is never re-sent: `409 WEBHOOK_EVENT_ERASED`.
 * Receivers get the same event id
 * again and must deduplicate on it.
 */
export async function retryWebhookDelivery(
  access: CrmAccess,
  data: { deliveryId: string },
): Promise<CrmWebhookDelivery> {
  const notFound = () => APIError.from("NOT_FOUND", CRM_ERROR_CODES.WEBHOOK_DELIVERY_NOT_FOUND);
  const byId: Where[] = [{ field: "id", value: data.deliveryId }, ...crmScopeWhere(access)];
  const delivery = await access.adapter.findOne<StoredDelivery>({
    model: CRM_MODELS.webhookDelivery,
    where: byId,
  });
  if (!delivery || delivery.scopeId !== access.scopeId) throw notFound();
  try {
    await findCrmRecord(access, {
      type: "webhook",
      id: delivery.webhookId,
      action: "webhook:retry",
    });
  } catch (error) {
    if (error instanceof APIError && error.status === "NOT_FOUND") throw notFound();
    throw error;
  }
  if (delivery.status === "pending") {
    throw APIError.from("CONFLICT", CRM_ERROR_CODES.WEBHOOK_DELIVERY_PENDING);
  }
  // R-01: an erased event is never sent again. (An erasure that commits
  // after this check is caught by the dispatcher's pre-send check.)
  const event = await access.adapter.findOne<StoredOutboxEvent>({
    model: CRM_MODELS.outbox,
    where: [{ field: "id", value: delivery.outboxId }, ...crmScopeWhere(access)],
  });
  if (event && isCrmErasureMarker(parseStoredOutboxPayload(event.payload))) {
    throw APIError.from("CONFLICT", CRM_ERROR_CODES.WEBHOOK_EVENT_ERASED);
  }
  const row = await access.adapter.transaction(async (trx) =>
    updateCrmRecordIf<StoredDelivery>(trx, {
      model: CRM_MODELS.webhookDelivery,
      where: byId,
      update: {
        status: "pending",
        attempts: 0,
        nextAttemptAt: new Date(),
        lockToken: createLockToken(),
      },
      // Only from the status the retry was decided on.
      guard: { field: "status", expected: delivery.status },
      notFound: CRM_ERROR_CODES.WEBHOOK_DELIVERY_NOT_FOUND,
      conflict: CRM_ERROR_CODES.WEBHOOK_DELIVERY_PENDING,
    }),
  );
  return toDelivery(row);
}
