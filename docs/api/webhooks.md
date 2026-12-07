# Webhook endpoints

Registered only with `webhooks` enabled. Design:
[architecture/webhooks.md](../architecture/webhooks.md). Usage:
[guides/webhooks.md](../guides/webhooks.md).

All HTTP endpoints follow the [CRM endpoint contract](../architecture/crm-api-foundation.md):

- A session is required.
- The CRM scope is resolved on the server.
- Access goes through the `authorize` policy. Without a policy, everything is
  denied.
- Inputs are validated by zod (`400`).
- A record that is missing, in another scope, or denied by `webhook:read`
  answers the same `404`.

Client paths are `authClient.crm.webhook.*`.

| Endpoint                   | Method & path                      | Client                   | Action           | Input                                                                                       | Returns                       |
| -------------------------- | ---------------------------------- | ------------------------ | ---------------- | ------------------------------------------------------------------------------------------- | ----------------------------- |
| `crmCreateWebhook`         | `POST /crm/webhook/create`         | `webhook.create`         | `webhook:create` | `{ url, events, description?, enabled? }`                                                   | `{ webhook, secret }`         |
| `crmGetWebhook`            | `GET /crm/webhook/get`             | `webhook.get`            | `webhook:read`   | `{ webhookId }`                                                                             | `CrmWebhook`                  |
| `crmListWebhooks`          | `GET /crm/webhook/list`            | `webhook.list`           | `webhook:list`   | `{ enabled?, limit?, cursor? }` (oldest first)                                              | `CrmPage<CrmWebhook>`         |
| `crmUpdateWebhook`         | `POST /crm/webhook/update`         | `webhook.update`         | `webhook:update` | `{ webhookId, url?, events?, description?: string \| null, enabled? }`                      | `CrmWebhook`                  |
| `crmDeleteWebhook`         | `POST /crm/webhook/delete`         | `webhook.delete`         | `webhook:delete` | `{ webhookId }`                                                                             | `{ success: true }`           |
| `crmRotateWebhookSecret`   | `POST /crm/webhook/rotate-secret`  | `webhook.rotateSecret`   | `webhook:rotate` | `{ webhookId, gracePeriodSeconds? }` (0–604800, default 86400)                              | `{ webhook, secret }`         |
| `crmTestWebhook`           | `POST /crm/webhook/test`           | `webhook.test`           | `webhook:test`   | `{ webhookId }`                                                                             | `CrmWebhookTestResult`        |
| `crmListWebhookDeliveries` | `GET /crm/webhook/deliveries`      | `webhook.deliveries`     | `webhook:read`   | `{ webhookId, status?, limit?, cursor? }` (newest first)                                    | `CrmPage<CrmWebhookDelivery>` |
| `crmRetryWebhookDelivery`  | `POST /crm/webhook/delivery/retry` | `webhook.delivery.retry` | `webhook:retry`  | `{ deliveryId }`                                                                            | `CrmWebhookDelivery`          |
| `crmDispatchWebhooks`      | server only (`auth.api`)           | —                        | —                | `{ limit?, concurrency?, scopeId? }`                                                        | `CrmWebhookDispatchResult`    |
| `crmPruneWebhookEvents`    | server only (`auth.api`)           | —                        | —                | `{ olderThanSeconds?, includeFailed?, failedOlderThanSeconds?, limit?, scopeId?, cursor? }` | `CrmWebhookPruneResult`       |
| `crmGetWebhookStats`       | server only (`auth.api`)           | —                        | —                | `{ scopeId? }`                                                                              | `CrmWebhookStats`             |

## Validation

- `url`:
  - At most 2,048 characters.
  - `https:` only, unless `allowHttp`.
  - No credentials and no fragment.
  - No non-public IP literal and no internal host name, unless
    `allowPrivateNetworks`.
  - On failure: `400 INVALID_WEBHOOK_URL`, with the reason in the message.
  - The URL is stored normalized (`new URL(url).href`).
- `events`:
  - Non-empty and unique.
  - Every entry must be a known event name, or the list must be exactly
    `["*"]`; otherwise `400`.
  - Each event must be one the configuration emits; otherwise
    `400 INVALID_WEBHOOK_EVENT`.
- `description`: at most 500 characters.
- At most `maxWebhooksPerScope` webhooks per scope (default 25). Beyond that:
  `400 WEBHOOK_LIMIT_REACHED`.

## Behavior

- **Secrets** are returned only by `crmCreateWebhook` and
  `crmRotateWebhookSecret`. `CrmWebhook` never contains a secret. It shows
  `secretRotatedAt`, and `previousSecretExpiresAt` while the previous secret
  still signs requests.
- **Erasure notice.** `crmCreateWebhook` and `crmUpdateWebhook` (when the
  request sets `events`) log a warning if the subscription contains an
  event that carries a contact's data but neither `contact.deleted` nor
  `"*"`. The warning names the webhook id and those events only; it never
  contains the URL, the description or the secret. Nothing else changes.
- **Rotation** is a compare-and-set. If two rotations race, one fails with
  `409 WEBHOOK_SECRET_CONFLICT`, so no returned secret is silently lost.
- **Disabling** (`enabled: false`) stops recording events for the webhook.
  In the same transaction, it cancels the webhook's pending deliveries
  (`status: "canceled"`, `lastError: "webhook disabled"`).
- **Deleting** a webhook deletes its deliveries.
- **`crmTestWebhook`** sends one signed `webhook.test` request with the
  envelope `{ id, type: "webhook.test", version, createdAt, scopeId, data: {
  webhookId } }`. Nothing is stored. It returns
  `{ success, responseStatus, error, durationMs }`.
- **`crmRetryWebhookDelivery`** re-queues a `failed`, `canceled` or
  `succeeded` delivery: `pending`, `attempts: 0`, due now. A delivery that is
  still pending answers `409 WEBHOOK_DELIVERY_PENDING`. A delivery whose
  event was erased because its contact was deleted answers
  `409 WEBHOOK_EVENT_ERASED`: it is never sent again. It needs
  `webhook:retry` on the delivery's webhook, and answers
  `404 WEBHOOK_DELIVERY_NOT_FOUND` otherwise. If the webhook is disabled, the
  next run cancels the delivery again.
- **`crmDispatchWebhooks`** has no HTTP route (server-only metadata). It runs
  across all scopes, or across `scopeId`. `limit` is 1–500 (default 50) and
  `concurrency` is 1–50 (default 10).
- **`crmPruneWebhookEvents`** has no HTTP route. It deletes `succeeded`
  deliveries (with `includeFailed`, also `failed` and `canceled` ones) and
  `processed` outbox events (with `includeFailed`, also `failed` ones) whose
  `updatedAt` is at least `olderThanSeconds` old (0–315360000, default
  2592000 = 30 days); an outbox event only once no delivery references it.
  `failedOlderThanSeconds` (0–315360000, unset by default) gives dead letters
  their own maximum age: `failed` and `canceled` deliveries and `failed`
  outbox events unchanged for that long are deleted, whatever
  `includeFailed` says. Unset, `failed` rows follow `includeFailed` as
  before. An event referenced by a `failed` delivery has the status
  `processed`, so it goes at `olderThanSeconds` once that delivery is gone.
  Pending rows (queued, retrying, leased, or held by a writer) are never
  deleted. `limit` (1–1000, default 500) bounds the rows deleted from each
  table per call. Events are scanned oldest first (`updatedAt`, then `id`)
  and kept events (for example those of failed deliveries, without
  `includeFailed`) are skipped, so they never hold newer events back.
  Returns `{ deliveries, events, hasMore, cursor }` (rows deleted):
  - **Without `cursor`** the scan starts at the oldest event and continues
    until it has deleted `limit` events or reached the end. `hasMore` is
    `true` only when the call deleted rows (a full batch of deliveries, or
    `limit` events), so a loop on `hasMore` always ends.
  - **With `cursor`** (the previous result's `cursor`, at most 4096
    characters) the scan continues after the events already examined and
    examines at most `limit` events, which bounds the work per call behind
    a long run of kept events. `cursor` is `null` once the scan reached the
    end; `hasMore` stays `true` until then, or while a full batch of
    deliveries was deleted. A malformed cursor is `400 INVALID_CURSOR`.
- **`crmGetWebhookStats`** has no HTTP route. It returns counts and
  timestamps for monitoring (see `CrmWebhookStats` below). Every value is
  computed from stored rows; the dispatcher keeps no other state.

## Types

`CrmWebhook`:

```ts
{
  id, scopeId, url, description: string | null,
  events: CrmWebhookEventSelector[], enabled: boolean,
  createdByUserId: string | null,
  secretRotatedAt: Date | null, previousSecretExpiresAt: Date | null,
  createdAt, updatedAt
}
```

`CrmWebhookDelivery`:

```ts
{
  id, scopeId, webhookId, eventId, event,
  status: "pending" | "succeeded" | "failed" | "canceled",
  attempts, responseStatus: number | null, lastError: string | null,
  nextAttemptAt: Date | null, deliveredAt: Date | null, createdAt, updatedAt
}
```

`CrmWebhookStats`:

```ts
{
  events: {
    pending, processed, failed,
    oldestPendingAt: Date | null, // createdAt of the oldest pending event
    lastProcessedAt: Date | null, // last fan-out
  },
  deliveries: {
    pending, retrying, // retrying: pending with attempts ≥ 1 (see below)
    succeeded, failed, canceled,
    oldestPendingAt: Date | null,
    lastDeliveredAt: Date | null,
    lastAttemptAt: Date | null, // last attempt claimed or outcome recorded
  },
  recentFailures: {           // newest first, at most 10
    deliveryId, webhookId, eventId, event, attempts,
    responseStatus: number | null, lastError: string | null, failedAt: Date
  }[]
}
```

`attempts` counts claimed attempts: a dispatcher increments it when it
claims a delivery, before sending the request, so a crashed attempt still
counts. A first attempt that is still in flight therefore already appears in
`retrying`, and `lastAttemptAt` may be the time of such a claim rather than
of a recorded outcome.

## Error codes

| Code                         | Status | When                                                        |
| ---------------------------- | ------ | ----------------------------------------------------------- |
| `WEBHOOK_NOT_FOUND`          | 404    | Missing, in another scope, or not readable                  |
| `INVALID_WEBHOOK_URL`        | 400    | URL refused by the network policy                           |
| `INVALID_WEBHOOK_EVENT`      | 400    | Subscribed event can never fire under this configuration    |
| `WEBHOOK_LIMIT_REACHED`      | 400    | `maxWebhooksPerScope` reached                               |
| `WEBHOOK_DELIVERY_NOT_FOUND` | 404    | Missing, in another scope, or the policy denies it          |
| `WEBHOOK_DELIVERY_PENDING`   | 409    | Retrying a delivery that is still pending                   |
| `WEBHOOK_EVENT_ERASED`       | 409    | Retrying a delivery whose event was erased with its contact |
| `WEBHOOK_SECRET_CONFLICT`    | 409    | Concurrent secret rotation                                  |
| `WEBHOOK_OUTBOX_NOT_ATOMIC`  | 500    | `"transactional"` outbox on an adapter without transactions |
