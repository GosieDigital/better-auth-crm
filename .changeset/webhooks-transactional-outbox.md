---
"@gosiedigital/better-auth-crm": patch
---

**Webhooks and event metadata (0.1.3).** Upgrading from 0.1.2 is backward compatible. Configurations, handlers and code written for 0.1.2 keep working. The changes:

- **New optional `webhooks` module** (`crm({ webhooks: true })`). Webhooks send signed, retried HTTP deliveries of CRM events, per scope:
  - **Data:** a transactional outbox (`crmOutbox`), webhooks (`crmWebhook`) and deliveries (`crmWebhookDelivery`).
  - **Endpoints:** `crmCreateWebhook`, `crmGetWebhook`, `crmListWebhooks`, `crmUpdateWebhook`, `crmDeleteWebhook`, `crmRotateWebhookSecret`, `crmTestWebhook`, `crmListWebhookDeliveries`, `crmRetryWebhookDelivery`, plus the server-only `crmDispatchWebhooks`. Each one is authorized through new `webhook:*` policy actions, denied by default.
  - **Signing:** HMAC-SHA256 signatures (`X-CRM-Signature`, `X-CRM-Timestamp`), with `verifyCrmWebhookSignature` for receivers. Secrets are encrypted at rest and can be rotated with a grace period.
  - **Network safety:** SSRF protection, with DNS checked when the connection is made. Redirects are never followed.
  - **Retries:** exponential backoff with jitter, a dead letter after the last attempt, and manual retry. Leases make concurrent dispatchers safe.
  - Guide: `docs/guides/webhooks.md`. Design: `docs/architecture/webhooks.md`, ADR 0034.
- **Migration only if you enable webhooks.** Run Better Auth's migration after turning on `webhooks`. It adds `crmWebhook`, `crmWebhookDelivery` and `crmOutbox`. No existing table changes. MongoDB needs no migration.
- **Webhooks require database transactions by default.** With `webhooks` enabled, `crm()` refuses to start on an adapter that does not run real transactions. Two ways around it:
  - Enable the adapter's transactions, for example `transaction: true`.
  - Set `webhooks.outbox: "best-effort"`, and accept that a crash between a change and its event can lose the event.
- **Event metadata.** Every `events` handler now receives a second argument, `meta`: `{ id, event, version, createdAt, scopeId }`. `meta.id` (`evt_…`) is the same id that webhooks send as `X-CRM-Event-Id`. One-argument handlers are unaffected.
  - **Tests:** if you assert handler calls with exact arguments, for example `toHaveBeenCalledWith(payload)`, add `expect.anything()` as the second argument.
- **Handler error logs changed.** The log line for a throwing handler now includes the event id: `[crm] the "X" event handler threw (event evt_…)`. The payload is still never logged.
- **New exports:**
  - Event helpers: `CRM_EVENT_VERSION`, `serializeCrmEventPayload`, `CrmEventSerializationError`.
  - Event types: `CrmEventMetadata`, `CrmEventHandler`, `CrmEventEnvelope`, `CrmSerialized`.
  - Webhook values: `CRM_WEBHOOK_HEADERS`, `CRM_WEBHOOK_TEST_EVENT`, `CRM_WEBHOOK_DEFAULTS`, `CRM_WEBHOOK_LIMITS`, `CRM_WEBHOOK_DELIVERY_STATUSES`.
  - Webhook functions: `signCrmWebhookPayload`, `verifyCrmWebhookSignature`, `crmWebhookRetryDelay`, `isBlockedIpAddress`, `crmNodeWebhookTransport`, `crmFetchWebhookTransport`.
  - The webhook types.
  - Client: `crmClient<M, { webhooks: true }>()` exposes `authClient.crm.webhook.*`.
- **Writes that were not transactional now run in one transaction:** `crmUpdateSegment` and `crmUpdateNote`. This is needed so that their events reach the outbox atomically. The behavior is otherwise unchanged.
