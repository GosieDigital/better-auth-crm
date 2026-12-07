# Webhooks

> **Status:** ✅ Implemented in 0.1.3 (`webhooks: true`). Design:
> [ADR 0034](../adr/0034-webhooks-transactional-outbox.md). Guide:
> [guides/webhooks.md](../guides/webhooks.md). Endpoints:
> [api/webhooks.md](../api/webhooks.md).

Webhooks deliver the CRM's [domain events](extensibility.md#domain-events)
to HTTP endpoints. Each request is signed and retried, and delivery is durable.
They build on the existing event map. Every event a webhook can subscribe to is
an event that `crm()` emits to in-process handlers, with the same payload and
the same event id.

```ts
crm({ contacts: true, deals: true, webhooks: true, authorize, lifecycle });
```

Run Better Auth's migration once after enabling it. It adds `crmWebhook`,
`crmWebhookDelivery` and `crmOutbox`.

## Flow

```
 CRM write (endpoint or server API)
   └─ adapter.transaction(trx)
        ├─ change the CRM rows
        └─ insert crmOutbox row (event id, type, scope, payload)  ← same transaction
   └─ commit
   └─ in-process `events` handlers (payload, meta)                ← after commit, once

 crmDispatchWebhooks() — called by your scheduler / worker
   1. fan-out: claim due crmOutbox rows → one crmWebhookDelivery per
      subscribed, enabled webhook of the event's scope → mark processed
   2. deliver: claim due deliveries → sign → POST → succeeded / retry / failed
```

1. **Recording.** A write records its events through the transaction adapter
   (`crmEventWriter`, `src/core/event-writer.ts`). The change and its outbox
   rows commit together, or neither does. If the transaction is retried or
   rolled back, its events are dropped too. A row is only written when an
   enabled webhook in the event's scope subscribes to the event. Scopes
   without webhooks pay for one indexed read per write and store nothing.
2. **In-process handlers** still run after the commit, in the same order. A
   handler and a webhook delivery of the same event share its id
   (`meta.id`, `X-CRM-Event-Id`).
3. **Fan-out.** A dispatcher run claims due outbox rows. For each row it
   creates a delivery for every webhook that matches all of these conditions:
   - It is enabled.
   - It is in the event's scope.
   - It subscribes to the event.
   - It existed when the event happened.

   Creating the deliveries and marking the row `processed` happen in one
   transaction. Deliveries are unique per `(webhookId, eventId)`.
4. **Delivery.** Due deliveries are claimed, signed and sent, `concurrency` at
   a time. The response decides the next state.

## Data model

| Model                | Purpose                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crmWebhook`         | Endpoint per scope: `url`, `events` (JSON array or `["*"]`), `enabled`, `description`, encrypted `secret`, the previous secret and its expiry during a rotation, `secretRotatedAt`, `createdByUserId`.                                                                                                                                                     |
| `crmOutbox`          | One row per recorded event: `eventId` (unique, `evt_…`), `event`, `scopeId`, `payload`, `status` (`pending` → `processed` / `failed`), `attempts`, `availableAt`, `lockToken`, `lastError`. It holds the event's **only** copy of the payload.                                                                                                             |
| `crmWebhookDelivery` | One row per (webhook, event): `status` (`pending`, `succeeded`, `failed`, `canceled`), `attempts`, `responseStatus`, `lastError`, `nextAttemptAt`, `deliveredAt`, `lockToken`. It references the outbox row for the payload, so the payload is never copied per webhook. Deleting a webhook or an outbox row deletes its deliveries (`onDelete: cascade`). |

Indexes: `crmOutbox(status, availableAt)`, `crmWebhookDelivery(status,
nextAttemptAt)`, unique `crmWebhookDelivery(webhookId, eventId)`, unique
`crmOutbox.eventId`.

The payload is stored as its exact JSON text (`{ "json": "<text>" }` in a
`json` column) and sent verbatim. The text is not stored as a parsed object
for a reason. On SQLite and other adapters without a native JSON type, Better
Auth parses `json` columns with a reviver. The reviver turns ISO-8601-looking
strings into `Date`s, which would change user data such as a custom attribute
whose value is `"2024-01-01T00:00:00Z"`.

## Envelope

```json
{
  "id": "evt_6f1c…",
  "type": "deal.won",
  "version": 1,
  "createdAt": "2026-12-04T10:15:00.123Z",
  "scopeId": "org_123",
  "data": { "deal": { "id": "…", "stage": "won", "…": "…" } }
}
```

`data` is the event's payload, the one in-process handlers receive. It is
serialized strictly (`serializeCrmEventPayload`):

- `Date`s become ISO strings.
- Object keys whose value is `undefined` are dropped.
- Anything that has no faithful JSON form fails the write rather than being
  mangled: non-finite numbers, `bigint`, functions, symbols, class instances
  and cycles.

The TypeScript type is `CrmEventEnvelope` (dates as `string`).

`version` is `CRM_EVENT_VERSION` (1). It changes only when a payload changes
incompatibly, and such a change ships in a release marked **Breaking**. Adding
fields is not a version change. Receivers must ignore unknown fields.

## Adapter guarantees

`webhooks.outbox` decides how events reach the outbox:

| Mode                        | Requirement                                                                                                                                                              | Guarantee                                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"transactional"` (default) | An adapter that runs real transactions. `crm()` checks this at startup and refuses to start without them. Every write checks it again (`500 WEBHOOK_OUTBOX_NOT_ATOMIC`). | The change and its event commit atomically. No event is lost, and no event exists for a change that did not commit.                                                                         |
| `"best-effort"`             | Any adapter                                                                                                                                                              | The event is written right after the change, in the same request. If that write fails, the request fails, but the change is already stored. A crash between the two writes loses the event. |

Better Auth runs `transaction(cb)` as `cb(adapter)` when an adapter has no
transactions. The CRM detects that case (`trx === adapter`).

| Adapter (tested)                                             | Transactions           |
| ------------------------------------------------------------ | ---------------------- |
| SQLite (`node:sqlite`, Kysely)                               | ✅                     |
| PostgreSQL 16 (Kysely `pg`, `transaction: true`)             | ✅                     |
| MySQL 8.4 (Kysely `mysql2`, `transaction: true`)             | ✅                     |
| MongoDB 7 (replica set, `client` passed to `mongodbAdapter`) | ✅                     |
| Memory adapter (Better Auth 1.7)                             | ✅                     |
| Any adapter with transactions disabled                       | ❌ use `"best-effort"` |

Some adapters have no transactions, or need them enabled:

- Cloudflare D1 has no transactions.
- Kysely, Drizzle and Prisma adapters need `transaction: true`, or the
  adapter's default.
- MongoDB needs a replica set and `client`.

The startup check reports which of these cases applies.

## Dispatcher

`auth.api.crmDispatchWebhooks({ body: { limit?, concurrency?, scopeId? } })`
is **server-only**: it has no HTTP route, because it works across scopes. It
does one bounded run and returns `CrmWebhookDispatchResult`:

```ts
{
  events: { claimed, processed, failed },
  deliveries: { claimed, succeeded, retrying, failed, canceled },
  attempts: [{ deliveryId, webhookId, eventId, event, status, attempts, responseStatus, error, durationMs }],
}
```

- `limit` (1–500, default 50): the maximum number of outbox events fanned
  out, and separately the maximum number of deliveries attempted, in this
  run.
- `concurrency` (1–50, default 10): the number of deliveries sent in
  parallel.
- `scopeId`: process one scope only, for example in a per-tenant worker.

Call it as often as you want delivery latency to be: every few seconds from a
loop, every minute from cron, or right after a write from a queue job. Runs
may overlap. Any number of workers can run at once (see Concurrency).

### Leases and concurrency

The dispatcher uses no database-specific locking (`SELECT … FOR UPDATE SKIP
LOCKED` is not available through Better Auth's adapter interface). Every row
has a `lockToken`, and each state change is a **compare-and-set** on it:
`update … where id = ? and lockToken = <observed>`, which writes a new token.
A claim does two things in one compare-and-set:

- It moves the due timestamp (`availableAt` / `nextAttemptAt`) to
  `now + leaseMs`. The timestamp doubles as the lease.
- It increments `attempts`.

Only one of several racing runs wins a row. The losers skip it.

- A run that crashes mid-attempt leaves the row claimed. When the lease
  expires, the row is due again, and another run takes it over. The crashed
  attempt counts toward `maxAttempts`.
- A run whose lease expired and that finishes late cannot overwrite the
  outcome of the run that took over: its compare-and-set fails, so its result
  is discarded.
- `leaseMs` must exceed `timeoutMs`. `crm()` enforces this, so a slow attempt
  that is still within its timeout is never taken over.

Delivery is therefore **at least once**. If a run dies after the receiver
accepted a request but before the success was recorded, the event is sent a
second time with the same `X-CRM-Event-Id` and `X-CRM-Delivery`. Receivers
deduplicate on `X-CRM-Event-Id`.

**Contact erasure takes precedence over at-least-once delivery.** When a contact is
deleted, its stored events (`contact.created/updated/linked/unlinked`, and
notes and activities about it) are redacted to
`{ "erased": true, "subject": { "type": "contact", "id": "…" } }` and their
pending deliveries are canceled (`lastError: "subject erased"`). Fan-out and
every attempt check that such an event's contact still exists, so an event
about a deleted contact is not sent, except by an attempt that had already
passed its final pre-send check when the delete committed; that attempt's
outcome is discarded and it is never retried. A receiver
learns of the deletion only if its webhook subscribes to `contact.deleted`
(or `"*"`); see the [erasure guide](../guides/erasure.md#4-receivers).

**Receivers are recipients of personal data.** Every event that was
delivered left a copy with its receiver; erasing the stored event does not
erase that copy. The delivery rows record which webhook received which
event, until they are pruned or the webhook is deleted (deleting a webhook
deletes its delivery rows), so keep your own record of past recipients if
you need it. A receiver outside your organization, or outside the EU/EEA,
can be a recipient or a transfer you must account for. See the
[erasure guide](../guides/erasure.md#4-receivers).

### Retries

| Outcome                                | Next state                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `2xx`                                  | `succeeded`, with `deliveredAt` set                                             |
| `3xx`                                  | failure (`redirects are not followed`)                                          |
| `4xx`, `5xx`, timeout or network error | `pending` with backoff, or `failed` after `retry.maxAttempts` (the dead letter) |
| webhook disabled or deleted            | `canceled` when disabled, or the row is deleted with the webhook                |
| the event's contact was deleted        | `canceled` (`subject erased`), the payload redacted; never retried              |

Backoff is exponential with "equal jitter": `initialDelayMs · 2^(n−1)`,
capped at `maxDelayMs`, then a uniformly random value between half and all of
it. A `Retry-After` header on a 429 or 503 response is honored up to
`maxDelayMs`. With the defaults (8 attempts, 30 s initial delay, 6 h cap), the
seven waits add up to between about 32 and 64 minutes before the delivery
becomes `failed`. Raise `maxAttempts` (up to 25) to cover longer outages: with
12 attempts they add up to between about 7 and 15 hours.
`crmRetryWebhookDelivery` re-queues a `failed` or `canceled` delivery with a
fresh attempt budget.

The dispatcher also retries the fan-out of an outbox row. If the database
fails, the row is backed off on the same schedule, and after `maxAttempts` it
is marked `failed` with a `lastError`.

### Ordering

Deliveries are attempted roughly in the order they became due. **No ordering
is guaranteed**, because a retried delivery can arrive after a later event.
Use the envelope's `createdAt` or re-read the record if order matters.

## Secrets and signatures

- Each webhook has its own secret, `whsec_` followed by 32 random bytes in
  base64url. The secret is returned **only** by `crmCreateWebhook` and
  `crmRotateWebhookSecret`, and never by reads, lists or logs.
- At rest, secrets are encrypted with AES-256-GCM. The key is derived with
  HKDF-SHA256 from Better Auth's `secret`, so a database dump alone does not
  reveal them. If you change Better Auth's `secret`, stored webhook secrets
  can no longer be decrypted. Deliveries then fail with `the webhook signing
  secret cannot be decrypted`. Rotate each webhook's secret.
- Signature: `X-CRM-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<body>")>`,
  with `X-CRM-Timestamp` in Unix seconds. During a rotation's grace period
  (default 24 h, at most 7 days) the header carries two comma-separated
  entries, one per secret. Verification is in the
  [guide](../guides/webhooks.md#verify-signatures) and in
  `verifyCrmWebhookSignature`.

## Network security (SSRF)

Webhook URLs are user input that makes the server send requests. The default
policy refuses every non-public destination. These rules are checked on create
and update, and again on every attempt:

- Only `https:`. `http:` is allowed only with `allowHttp`. URLs with
  credentials or a fragment are rejected, and URLs are limited to 2,048
  characters.
- IP-literal hosts in any notation URL parsing accepts (`2130706433`,
  `0x7f.1`, `[::ffff:127.0.0.1]`) are classified. Addresses are normalized
  first: IPv4 hosts by the WHATWG URL parser, IPv6 addresses (from URLs and
  from DNS) through the same parser's canonical form, then expanded to eight
  groups, so every spelling of an address is classified the same way.
  - **IPv4:** loopback, "this network" `0.0.0.0/8`, private (RFC 1918),
    link-local (including cloud metadata `169.254.169.254`), CGNAT,
    multicast, reserved/broadcast, documentation, benchmarking, IETF protocol
    assignments and the 6to4 relay anycast range are refused.
  - **IPv6 is an allowlist** (since 0.1.4): only global unicast `2000::/3`
    can pass. Everything outside it is refused — `::`, `::1`,
    IPv4-compatible `::a.b.c.d`, IPv4-translated `::ffff:0:a.b.c.d` (SIIT),
    NAT64 `64:ff9b::/96` and `64:ff9b:1::/48`, discard `100::/64`, ULA,
    link-local, site-local, multicast and unallocated space. Inside
    `2000::/3`, `2001::/23` (including Teredo), `2001:db8::/32`, `3fff::/20`
    (documentation) and 6to4 `2002::/16` are refused.
  - **IPv4-mapped** `::ffff:a.b.c.d` is judged as the IPv4 address it maps
    to, because that is where the operating system connects.
  - An address with an IPv6 **zone identifier** (`fe80::1%eth0`) is refused,
    and anything that is not an unambiguous address (for example
    `010.0.0.1`, octal or decimal?) is refused rather than guessed.
- Rejected host names: `localhost`, single-label names, and the suffixes
  `.localhost`, `.local`, `.internal`, `.intranet`, `.lan` and `.home.arpa`.
- **DNS validation at connection time.** The default Node transport resolves
  the host itself, through a guarded `lookup`. It refuses the connection if
  **any** resolved address is non-public, then connects to the address it
  validated. A DNS rebinding answer between validation and connection
  therefore has no effect. Every request uses a fresh connection
  (`agent: false`).
- **The connected peer is checked too** (since 0.1.4). Once the socket
  connects, the default transport classifies `socket.remoteAddress` — the
  address the kernel actually connected to — and destroys the socket if it
  is non-public, before any byte of the HTTP request (headers, signature,
  payload) is written. For `https:`, only the TLS ClientHello (which carries
  the host name) has been sent by then. This covers paths that bypass the
  guarded `lookup`, such as IP-literal hosts and runtimes that handle
  `lookup` differently. If the process sends requests through an HTTP proxy,
  the connected peer is the proxy, which is refused when it is on a private
  network; a public proxy must enforce the policy itself.
- Redirects are never followed. A `3xx` is a failed attempt, so neither the
  payload nor the signature reaches another destination.
- The response body is never read: the connection is closed after the status
  line. `lastError` stores only a sanitized reason such as `HTTP 503`,
  `timed out after 10000 ms`, `network error: ECONNREFUSED` or
  `blocked: …`. It never stores a response body, a header value, the payload
  or a secret.
- Each attempt has a timeout (`timeoutMs`, default 10 s, 1–60 s).

`allowPrivateNetworks: true` turns off the address checks. It is for local
development and tests only.

**Runtimes without `node:http`.** On Cloudflare Workers, Vercel Edge and
similar runtimes, pass `transport: crmFetchWebhookTransport()`. It applies the
URL rules (including every IP-literal rule above) and never follows redirects
(`redirect: "manual"`). It **cannot** give the default transport's
guarantees, and this library does not claim them for it: `fetch` resolves DNS
and opens the connection itself, so neither the resolved addresses nor the
address finally connected to can be checked, and DNS rebinding is not
prevented. This is a limitation of the `fetch` API, not something a later
release can fix inside the transport. Use it only where the platform does not
route to private networks (Cloudflare Workers do not), or behind an egress
proxy that enforces this. On Node, keep the default transport. A custom
`transport` must also apply the policy; see `CrmWebhookTransport`.

## Authorization and scope isolation

Webhook management uses the same contract as every CRM endpoint:

- A session is required.
- The scope is resolved on the server.
- Access is decided by your `authorize` policy, which is secure by default: no
  policy means deny.
- A webhook in another scope, or one the policy may not read, answers the same
  `404 WEBHOOK_NOT_FOUND`.

| Action           | Endpoints                                                                             |
| ---------------- | ------------------------------------------------------------------------------------- |
| `webhook:create` | `crmCreateWebhook`                                                                    |
| `webhook:read`   | `crmGetWebhook`, `crmListWebhookDeliveries` (and every action that targets a webhook) |
| `webhook:list`   | `crmListWebhooks`                                                                     |
| `webhook:update` | `crmUpdateWebhook`                                                                    |
| `webhook:delete` | `crmDeleteWebhook`                                                                    |
| `webhook:rotate` | `crmRotateWebhookSecret`                                                              |
| `webhook:test`   | `crmTestWebhook`                                                                      |
| `webhook:retry`  | `crmRetryWebhookDelivery`                                                             |

A webhook receives every subscribed event of its scope, including records the
creator could not read through the API. **Grant `webhook:create` and
`webhook:update` only to roles trusted with all of the scope's CRM data**,
typically admins.

Events are delivered only to webhooks of the event's own scope. This is
checked when the event is recorded, at fan-out, and when each delivery loads
its webhook and event.

## Retention

`crmPruneWebhookEvents` (server-only) deletes finished rows in bounded
batches, through the adapter's ordinary `findMany` and conditional
`deleteMany`:

1. Deliveries with `status` `succeeded` and `updatedAt` older than
   `olderThanSeconds`, then dead letters (`failed`, `canceled`) older than
   `failedOlderThanSeconds` — or, without it and with `includeFailed`, older
   than `olderThanSeconds` (two queries sharing `limit`).
2. Outbox events that no remaining delivery references: `processed` ones
   older than `olderThanSeconds`, and `failed` ones as old as dead letters
   must be. One keyset scan covers both, over the candidates older than the
   later of the two cutoffs; each row is then held to its own status's age,
   and each delete repeats that status's conditions.
   They are scanned with keyset pagination (`updatedAt`, then `id`; the
   shared `findCrmPage`, pages of at most 100), and each page's references
   are read with one `outboxId IN (…)` query instead of one query per event.

Every delete repeats the status and age conditions, so a row that changed
between the read and the delete (for example a delivery a manual retry put
back to `pending`) is kept. `pending` rows are never candidates: they are
queued, retrying, or under a dispatcher's lease, and their lease recovery
depends on them. An event is kept while any delivery references it, because
a retry reads the payload from it. Concurrent prune calls and dispatchers are
safe: the worst case is a call that deletes fewer rows than it read.

Kept events are skipped, not counted against the batch, so they never hold
newer events back (before 0.1.4, a first page made only of events kept for
failed deliveries stopped every call there). Termination and bounds:

- Without `cursor`, a call scans from the oldest candidate until it has
  deleted `limit` events or reached the end. `hasMore` is `true` only when
  the call deleted rows, so a loop on it always stops (the 0.1.3 contract).
  The cost: such a call may read every kept event before reaching an
  eligible one.
- With `cursor` (opaque, from the previous result), a call examines at most
  `limit` events after the previous position, so the work per call is
  bounded. `hasMore` is `true` until the scan's end (`cursor: null`), and
  every call advances the cursor, so this loop stops too.

One pass sees each candidate once. An event kept during a pass is examined
again by the next pass. The `(status, updatedAt)` indexes of both tables
serve these scans; the scope condition is a filter on top.

`crmGetWebhookStats` (server-only) reads counts per status, the oldest
pending row of each table, the latest activity timestamps and the ten most
recent failed deliveries, with a fixed number of `count` and single-row
queries. It is a snapshot, not a consistent view across tables.

## Limitations

- **Not recorded:** events of a scope with no enabled, subscribed webhook at
  the moment of the write. A webhook created at the same time as a write may
  miss that one event. A webhook never receives events from before it was
  created.
- **Pruning is explicit.** Finished rows stay until
  `crmPruneWebhookEvents` deletes them (see [Retention](#retention)). Nothing
  is pruned automatically.
- **Events of a contact write that may be undone are held** (0.1.4,
  roadmap P-15). "One linked contact per user per scope" has no portable
  unique index, so two concurrent requests that link the same user (a
  contact create with `linkedUserId`, or `crmLinkContactUser`) can both
  commit. Right after its commit, each request checks for such a duplicate,
  and the losing request undoes its write in a **separate, later
  transaction**. Before 0.1.4 its `contact.created` / `contact.linked` events
  were due as soon as the write committed, so a dispatcher run between the
  two transactions could deliver them for a contact or link that the undo
  then removed (reproduced deterministically in
  `tests/integration/contact-link-outbox.test.ts`). Now these two operations
  write their outbox rows **held**:
  - `availableAt` is one lease (`webhooks.leaseMs`) after the event, and the
    row holds the writer's lock token, like a dispatcher's claim. No
    dispatcher fans it out while the request decides.
  - When the check passes, the request releases the rows (`availableAt` back
    to the event's time, lock token cleared) before it returns.
  - When it has to undo, it deletes the rows in the undo transaction, while
    they are still held. Nothing is delivered, then or later.
  - If the request dies between the commit and the release, nothing is lost:
    the hold expires like a lease and the events are delivered (at least
    once). The write then also stands, so the event matches the data.

  What remains: if the undo itself starts only after the hold expired (an
  undo more than `leaseMs` after the commit), a dispatcher may already have
  delivered the event. The undo then still deletes the outbox row, and an
  undelivered delivery of it ends `failed` with `event no longer available`.
  In-process `events` handlers are not affected: they run only after the
  check.
- **No ordering guarantee and no exactly-once.** See above.
- **`crmFetchWebhookTransport` has no DNS or connected-address
  validation.** See above. It does not prevent DNS rebinding.
- **NAT64/DNS64 networks.** The default policy refuses `64:ff9b::/96`, so on
  an IPv6-only host behind NAT64, webhook hosts that only have synthesized
  AAAA records cannot be reached unless they also have a native address.
- **MySQL** stores dates as `timestamp(3)`, which ends in 2038, like every
  other CRM date.
- **Better Auth `databaseHooks`** are not involved. CRM writes do not go
  through Better Auth's database hooks. Use CRM events or webhooks.
