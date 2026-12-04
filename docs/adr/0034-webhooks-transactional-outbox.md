# 0034. Webhooks through a transactional outbox

- **Status:** Accepted (implemented in 0.1.3)
- **Date:** 2026-12-04
- **Builds on:** [ADR 0027](0027-configuration-matches-runtime.md) (only
  emitted events exist), [ADR 0011](0011-secure-by-default-authorization.md),
  [ADR 0005](0005-prefer-better-auth-abstractions.md).

## Context

Since 0.1.0, applications have received CRM domain events through in-process
handlers. A handler runs once after the write commits, is not retried, and is
lost if the process stops. Integrations such as billing, data warehouses and
messaging need **durable** delivery to HTTP endpoints that other teams or
customers configure. The extensibility plan already called for an outbox
(`crmOutbox`) written in the write's transaction.

The constraints:

- No mandatory infrastructure: no broker, no Redis, and no runtime
  dependency.
- Every database Better Auth supports, through its adapter interface only:
  no raw SQL, and no `SKIP LOCKED`.
- Multi-tenant: webhooks are configured per CRM scope by end users. Their
  URLs are untrusted input that makes the server issue requests (SSRF).
- The existing event map is the one source of events. No parallel event
  system.

## Decision

1. **Events gain metadata, not a new system.** Every emitted event gets
   `{ id, event, version, createdAt, scopeId }`. It is passed to handlers as
   an optional second argument (backward compatible), and serialized into an
   envelope `{ id, type, version, createdAt, scopeId, data }` for webhooks.
   Serialization is strict: a payload without a faithful JSON form fails the
   write.
2. **Transactional outbox.** Services record events through one writer
   (`crmEventWriter`) inside the write's adapter transaction. With webhooks
   enabled, the writer inserts a `crmOutbox` row only if an enabled webhook
   of the scope subscribes. In-process handlers run after the commit, from
   the same record.
3. **Atomicity is required, not assumed.** Better Auth falls back to running
   `transaction(cb)` as `cb(adapter)` when an adapter has none. `crm()`
   detects this case at startup and refuses to start in the default
   `"transactional"` mode. `"best-effort"` is an explicit opt-in, with its
   weaker guarantee documented.
4. **Three models, no payload copies.** `crmWebhook` holds the configuration
   and the encrypted secret. `crmOutbox` holds one row per event with the only
   copy of its payload. `crmWebhookDelivery` holds one row per (webhook,
   event) with retry state, and references the outbox row.
5. **An application-driven dispatcher.** `crmDispatchWebhooks` is a
   server-only endpoint that does one bounded run: fan-out, then delivery.
   The application schedules it with cron, a queue, a workflow engine or a
   loop. Concurrency control is a compare-and-set on a per-row `lockToken`.
   The due timestamp doubles as the lease, so expired claims are recovered by
   the next run. Delivery is at least once. Receivers deduplicate on the
   event id.
6. **Security defaults:**
   - HMAC-SHA256 signatures over `timestamp.body`.
   - Secrets returned once and encrypted at rest (AES-GCM, with a key derived
     by HKDF from Better Auth's secret).
   - Rotation with a grace period.
   - HTTPS only.
   - Non-public addresses refused both by URL and at DNS resolution time,
     during the connection itself.
   - No redirects, and response bodies are never read.
   - Sanitized error strings.
   - Secure-by-default `webhook:*` authorization.
7. **No before/after lifecycle hooks in this release.** After-write needs are
   covered by events and webhooks. Before-write hooks need a precise contract
   per operation, and get a separate ADR.

## Alternatives considered

- **Deliver from the request (fire and forget).** Lost on crash, slows down
  writes, and gives no retries. Rejected.
- **Queue library or broker (BullMQ, SQS).** A mandatory dependency, and not
  atomic with the database write without an outbox anyway. Applications can
  still _drive_ the dispatcher from one.
- **Copy the payload into each delivery.** Simpler reads, but N copies of
  potentially large payloads. Rejected for references.
- **Database-specific locking (`FOR UPDATE SKIP LOCKED`, `findOneAndUpdate`).**
  Faster under heavy contention, but outside Better Auth's adapter interface,
  and different for each database. Compare-and-set works on all of them and
  is tested on SQLite, PostgreSQL, MySQL, MongoDB and the memory adapter.
- **A self-scheduling timer inside the plugin.** It does not work on
  serverless or edge runtimes and hides failures. Rejected: the application
  owns scheduling.
- **Record every event, even without webhooks.** A full event log is useful,
  but costs one write per change for every user. Deferred. The outbox is
  only filled for subscribed events.

## Consequences

- Webhooks work on every tested adapter with transactions. Adapters without
  transactions need an explicit `"best-effort"`.
- Any payload change that breaks compatibility now needs `CRM_EVENT_VERSION`
  to be bumped, in a release marked **Breaking**.
- Processed outbox rows accumulate. A pruning API is follow-up work.
- `crmFetchWebhookTransport` (for edge runtimes) cannot validate DNS answers.
  This is documented, and safe only where the platform blocks private egress.
- Follow-ups:
  - outbox pruning;
  - optional event log retention;
  - per-webhook custom headers;
  - delivery metrics;
  - before-write hooks (separate ADR).
