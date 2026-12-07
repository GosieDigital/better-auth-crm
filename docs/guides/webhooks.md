# Webhooks guide

How to send CRM events to other systems over HTTP: enable the module, register
endpoints, verify requests, and run the dispatcher. For the design, see
[architecture/webhooks.md](../architecture/webhooks.md). For every endpoint,
see [api/webhooks.md](../api/webhooks.md).

## 1. Enable the module

```ts
import { betterAuth } from "better-auth";
import { crm } from "@gosiedigital/better-auth-crm";

export const auth = betterAuth({
  database, // must run transactions (see "Adapters" below)
  plugins: [
    crm({
      contacts: true,
      deals: true,
      lifecycle: { models: { deal: { stages: ["open", "won", "lost"] } } },
      authorize: ({ action, session }) =>
        action.startsWith("webhook:") ? isAdmin(session.user) : true,
      webhooks: true, // or an options object, see below
    }),
  ],
});
```

Then run Better Auth's migration, as in
[getting started](getting-started.md). It adds `crmWebhook`, `crmWebhookDelivery` and `crmOutbox`.
On MongoDB the adapter creates the collections on first write; with Better Auth 1.7 their indexes are created when the application starts ([upgrading](upgrading.md#better-auth-17-on-mongodb)).

The options and their defaults:

```ts
webhooks: {
  outbox: "transactional",   // or "best-effort" for adapters without transactions
  timeoutMs: 10_000,          // per attempt, 1 s – 60 s
  retry: { maxAttempts: 8, initialDelayMs: 30_000, maxDelayMs: 21_600_000 },
  leaseMs: 60_000,            // must exceed timeoutMs
  maxWebhooksPerScope: 25,
  allowHttp: false,           // local development only
  allowPrivateNetworks: false, // local development only — re-opens SSRF
  transport: undefined,       // default: node:http(s) with DNS validation
}
```

### Adapters

In the default `"transactional"` mode, each CRM change and its event are
written in one database transaction. `crm()` checks at startup that the adapter
really runs transactions, and fails with an explanation if it does not.

- **Kysely (`pg`, `mysql2`, `node:sqlite`, `better-sqlite3`):** native
  drivers run transactions. If you pass a `Kysely` instance yourself, pass
  `transaction: true`.
- **Drizzle, Prisma:** set `transaction: true` on the adapter if it is not
  the default for your version.
- **MongoDB:** pass `client` to `mongodbAdapter(db, { client })` and run a
  replica set. Standalone servers have no transactions.
- **Cloudflare D1** and other adapters without transactions: set
  `webhooks: { outbox: "best-effort" }`. A crash between a change and its
  event can then lose the event (see
  [Adapter guarantees](../architecture/webhooks.md#adapter-guarantees)).

## 2. Register an endpoint

```ts
const { webhook, secret } = await authClient.crm.webhook.create({
  url: "https://example.com/hooks/crm",
  events: ["deal.won", "deal.lost", "contact.created", "contact.deleted"], // or ["*"]
  description: "Billing sync",
});
// Store `secret` in the receiving system now. It is never shown again.
```

`events` can only name events your configuration emits. For example,
`deal.won` needs deals and a lifecycle with a `won` stage. Otherwise the
request is rejected with `400 INVALID_WEBHOOK_EVENT`. `["*"]` subscribes to
every event, including ones a later configuration adds.

If a webhook receives events that carry a contact's data
(`contact.created`/`updated`/`linked`/`unlinked`, `note.created`/`updated`,
`activity.created`/`updated`/`tracked`) but is subscribed to neither
`contact.deleted` nor `"*"`, it is not told when that contact is deleted
or erased. `crmCreateWebhook` and `crmUpdateWebhook` then log a warning
through Better Auth's logger, with the webhook id and the event names only.
`crmUpdateWebhook` also logs one, with the webhook id only, when it
re-enables a disabled webhook whose stored subscription is like that. The
subscription is stored as given: nothing is added and the request is not
rejected. Webhooks created before 0.1.5 are checked only when they are
re-enabled or their events are updated, so review their subscriptions by
hand. Subscribe such webhooks to
`contact.deleted`, or tell the receiver about erasures another way.

Each receiver keeps its own copy of what it was sent. Erasing a contact in
the CRM does not reach that copy: the receiver must delete it when it gets
`contact.deleted`. See the [erasure guide](erasure.md) and, for how long
the CRM keeps stored events, the [retention guide](retention.md).

`contact.deleted` carries `{ contactId, scopeId }` and, since 0.1.5, an
optional `reason`. `reason: "erasure"` means only that `crmEraseContact`
recorded the event; the field is absent on every other path, including
`crmDeleteContact`. Its absence does not mean that the receiver may keep
the contact's data, nor that no erasure request exists, and telling
recipients of an erasure remains the controller's duty (GDPR Art. 19).
A receiver can get `contact.deleted` more than once for one contact,
without `reason` and with it, in either order: handle every one
idempotently; the one with `reason` is not an error, and the one without
it is not a request to keep the data ([erasure guide
§4](erasure.md#reason-erasure-on-contactdeleted)).

Check the endpoint by sending a signed `webhook.test` request. Nothing is
stored:

```ts
await authClient.crm.webhook.test({ webhookId: webhook.id });
// { success: true, responseStatus: 200, error: null, durationMs: 84 }
```

## 3. Receive and verify requests

Every request is a `POST` with a JSON body and these headers:

| Header            | Value                                                                |
| ----------------- | -------------------------------------------------------------------- |
| `X-CRM-Event`     | Event type, e.g. `deal.won` (`webhook.test` for test requests)       |
| `X-CRM-Event-Id`  | Stable event id `evt_…`. **Deduplicate on it.**                      |
| `X-CRM-Delivery`  | Delivery id. It stays the same across the retries of one delivery.   |
| `X-CRM-Timestamp` | Unix seconds when this attempt was signed                            |
| `X-CRM-Signature` | `v1=<hex>`. During a secret rotation, two entries separated by `, `. |

```json
{
  "id": "evt_6f1c…",
  "type": "deal.won",
  "version": 1,
  "createdAt": "2026-12-04T10:15:00.123Z",
  "scopeId": "org_123",
  "data": { "deal": { "id": "…", "stage": "won" } }
}
```

### Verify signatures

The signature is `HMAC-SHA256(secret, "<X-CRM-Timestamp>.<raw body>")`,
hex-encoded and prefixed with `v1=`. Verify it against the **raw** body bytes
as received, before any JSON parsing. Reject timestamps that are too old, to
block replays.

With the package (works in any runtime with Web Crypto):

```ts
import { verifyCrmWebhookSignature } from "@gosiedigital/better-auth-crm";

// The webhook's signing secret, read once at startup: a missing or empty
// secret is a configuration error, never an empty-string fallback.
function requiredSecret(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing or empty`);
  return value;
}
const webhookSecret = requiredSecret("CRM_WEBHOOK_SECRET");

export async function POST(request: Request) {
  const body = await request.text();
  const valid = await verifyCrmWebhookSignature({
    secret: webhookSecret,
    body,
    timestamp: request.headers.get("x-crm-timestamp"),
    signature: request.headers.get("x-crm-signature"),
    toleranceSeconds: 300, // default; must be a finite number >= 0
  });
  if (!valid) return new Response("invalid signature", { status: 401 });

  const event = JSON.parse(body);
  if (await alreadyProcessed(event.id)) return new Response(null, { status: 204 });
  await enqueue(event); // do the work asynchronously; answer quickly
  return new Response(null, { status: 204 });
}
```

`verifyCrmWebhookSignature` never throws for its input. It returns `false`
for a missing, empty or non-string secret, a non-string body, a missing or
malformed `X-CRM-Timestamp` (anything but 1–12 decimal digits), a missing,
malformed or oversized (over 4,096 characters) `X-CRM-Signature`, a timestamp
outside the tolerance in either direction, and for an invalid
`toleranceSeconds` (negative, `NaN`, infinite, not a number) or `now`. A
misconfiguration therefore rejects every request rather than disabling the
replay check. Only well-formed `v1=<64 lower-case hex digits>` entries are
compared, each one in constant time. `signCrmWebhookPayload` throws a
`TypeError` for an empty secret; neither function ever includes a secret in
an error.

Without the package (Node). Keep the same checks: Node's `createHmac`
accepts an empty key, so an empty secret would make every signature
forgeable, and `Number()` of a malformed timestamp is `NaN`, which passes a
`> 300` comparison:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret: string, rawBody: string, timestamp: unknown, header: unknown) {
  if (!secret || typeof timestamp !== "string" || typeof header !== "string") return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300)) return false;
  const expected = Buffer.from(
    "v1=" + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex"),
  );
  return header.split(",").some((entry) => {
    const candidate = Buffer.from(entry.trim());
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}
```

How the receiver should respond:

- **Answer `2xx` quickly.** Anything else, a redirect, or no answer within
  `timeoutMs` is a failed attempt and is retried.
- **Deduplicate on `X-CRM-Event-Id`.** Delivery is at least once.
- **Do not rely on order.** A retried event can arrive after a later one.
- **Answer `429` or `503` with `Retry-After`** to slow the sender down. The
  value is honored up to `retry.maxDelayMs`.
- **Re-read before acting on `contact.created` / `contact.linked` if you
  must stay exact.** When two requests link the same user concurrently, the
  losing one is undone right after its commit. Since 0.1.4 its events are
  held until that check (one `leaseMs`, default 60 s) and deleted with the
  undo, so normally nothing is sent. Only a request that stalls for longer
  than `leaseMs` between its commit and its undo can still have its event
  delivered for a contact or link that no longer exists. Held events count
  as `pending` in `crmGetWebhookStats` until they are released. Details:
  [webhooks.md › Limitations](../architecture/webhooks.md#limitations).

## 4. Run the dispatcher

Events are delivered by `crmDispatchWebhooks`, a **server-only** endpoint
with no HTTP route. Your application calls it from whatever runs background
work. Each call does one bounded run and returns counts. Runs may overlap
safely, so you can run several workers.

```ts
const result = await auth.api.crmDispatchWebhooks({
  body: { limit: 100, concurrency: 10 }, // optional; also `scopeId`
});
// { events: { claimed, processed, failed }, deliveries: { claimed, succeeded, retrying, failed, canceled }, attempts: [...] }
```

Delivery latency is roughly the interval between runs. The package needs none
of the libraries below. Pick what you already run.

### Plain loop (long-running Node process)

```ts
async function dispatchForever(signal: AbortSignal) {
  while (!signal.aborted) {
    const { events, deliveries } = await auth.api.crmDispatchWebhooks({ body: { limit: 100 } });
    // Busy: go again at once. Idle: wait a little.
    if (events.claimed + deliveries.claimed === 0) await new Promise((r) => setTimeout(r, 2000));
  }
}
```

Run as many processes as you like. Rows are claimed with a lease, so two
workers never send the same attempt.

### Cron (system cron, Vercel Cron, Kubernetes CronJob, …)

Expose a route that only your scheduler can call, protected by a shared
secret, and call it every minute:

```ts
// app/api/cron/crm-webhooks/route.ts (Next.js)
export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("unauthorized", { status: 401 });
  }
  const result = await auth.api.crmDispatchWebhooks({ body: { limit: 200 } });
  return Response.json({ events: result.events, deliveries: result.deliveries });
}
```

Do not return `result.attempts` from a public route. Return the counts only.

### BullMQ

```ts
import { Queue, Worker } from "bullmq";

const queue = new Queue("crm-webhooks", { connection });
await queue.upsertJobScheduler("crm-dispatch", { every: 5_000 });

new Worker(
  "crm-webhooks",
  async () => {
    const { deliveries } = await auth.api.crmDispatchWebhooks({ body: { limit: 100 } });
    return deliveries;
  },
  { connection },
);
```

### Inngest

```ts
export const dispatchCrmWebhooks = inngest.createFunction(
  { id: "crm-dispatch-webhooks", triggers: [{ cron: "* * * * *" }] },
  async ({ step }) =>
    step.run("dispatch", async () => {
      const { events, deliveries } = await auth.api.crmDispatchWebhooks({ body: { limit: 200 } });
      return { events, deliveries };
    }),
);
```

### Trigger.dev

```ts
import { schedules } from "@trigger.dev/sdk";

export const dispatchCrmWebhooks = schedules.task({
  id: "crm-dispatch-webhooks",
  cron: "* * * * *",
  run: async () => {
    const { events, deliveries } = await auth.api.crmDispatchWebhooks({ body: { limit: 200 } });
    return { events, deliveries };
  },
});
```

### Cloudflare Workers

Workers have no `node:http`, so use the fetch transport. Cloudflare does not
route Worker requests to private networks. Run the dispatcher from a Cron
Trigger:

```ts
import { crm, crmFetchWebhookTransport } from "@gosiedigital/better-auth-crm";

crm({ webhooks: { transport: crmFetchWebhookTransport(), outbox: "best-effort" /* D1 */ } });

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const auth = createAuth(env);
    ctx.waitUntil(auth.api.crmDispatchWebhooks({ body: { limit: 50 } }));
  },
};
```

`crmFetchWebhookTransport` cannot check the addresses a host name resolves
to, nor the address it finally connects to, so it does not prevent DNS
rebinding by itself. It still refuses non-public IP literals and internal host
names, and never follows redirects. Elsewhere (Vercel Edge, Deno Deploy, …),
use it only where the platform cannot reach private networks or behind an
egress proxy that blocks them. On Node, Bun and Deno with Node compatibility,
keep the default transport.

### Low-latency dispatch after writes

To deliver right after a change, without waiting for the next tick, trigger a
run from an in-process handler. Keep the periodic run as well, for retries
and crash recovery:

```ts
crm({
  webhooks: true,
  events: {
    "deal.won": () => {
      void auth.api.crmDispatchWebhooks({ body: { limit: 20 } }).catch(() => {});
    },
  },
});
```

## 5. Operate

- **Delivery log:** `authClient.crm.webhook.deliveries({ webhookId, status? })`
  lists deliveries, newest first. Each entry has `attempts`,
  `responseStatus`, a sanitized `lastError` and `nextAttemptAt`.
- **Dead letters:** after `retry.maxAttempts` a delivery is `failed`. Once the
  receiver is fixed, re-queue it with
  `authClient.crm.webhook.delivery.retry({ deliveryId })`.
- **Disable:** `update({ webhookId, enabled: false })` stops recording new
  events for the webhook and cancels its pending deliveries.
- **Rotate the secret:**
  `rotateSecret({ webhookId, gracePeriodSeconds: 86400 })` returns the new
  secret. Requests are signed with both secrets until the grace period ends,
  so the receiver can switch at any time within it. With
  `gracePeriodSeconds: 0`, the old secret stops working immediately, for
  example when it has leaked.
- **Better Auth `secret` changes:** stored webhook secrets are encrypted with
  a key derived from it. Rotate every webhook's secret after changing it.
- **Monitor:** the server-only `auth.api.crmGetWebhookStats({ body: {
  scopeId? } })` returns counts per status for outbox events and deliveries,
  how many pending deliveries are retrying, the `createdAt` of the oldest
  pending event and delivery (lag), the last fan-out, delivery and attempt
  times (dispatcher activity), and the ten most recent failed deliveries with
  their sanitized errors. Alert on a growing `oldestPendingAt` (the dispatcher
  is not running or not keeping up) and on new `recentFailures`. A delivery's
  `attempts` counts claimed attempts: it goes up when a dispatcher claims the
  delivery, before the request is sent. So a first attempt still in flight
  already counts in `retrying`, and `lastAttemptAt` can be the time of a
  claim whose outcome is not recorded yet.
- **Clean up:** call the server-only `auth.api.crmPruneWebhookEvents({ body:
  { olderThanSeconds?, includeFailed?, failedOlderThanSeconds?, limit?,
  scopeId?, cursor? } })` from a
  scheduled job. It deletes, in batches of at most `limit` (default 500, at
  most 1000) per table:
  - `succeeded` deliveries unchanged for `olderThanSeconds` (default 30
    days), and with `includeFailed: true` also `failed` and `canceled` ones;
  - `processed` outbox events (with `includeFailed`, also `failed` ones) as
    old, once no delivery references them;
  - with `failedOlderThanSeconds`, dead letters (`failed` and `canceled`
    deliveries, `failed` outbox events) unchanged for that long, whatever
    `includeFailed` says. Without `includeFailed` or `failedOlderThanSeconds`,
    dead letters and the payloads of their events are kept indefinitely.
    The payload of a dead letter's event is deleted once both
    `failedOlderThanSeconds` and `olderThanSeconds` have passed. To delete
    it with the dead letter, set `failedOlderThanSeconds` at least as long
    as `olderThanSeconds`.

  Pending events and deliveries (queued, retrying or leased by a dispatcher)
  are never deleted, and neither is the event of a kept delivery, so manual
  retry keeps working. Kept events are skipped, so they do not hold newer
  events back. Repeat while the result's `hasMore` is `true`, passing the
  result's `cursor` back as `cursor` so each call does bounded work and
  continues where the previous one stopped; the loop ends with or without
  the cursor. See the
  [integration guide](integration.md#dispatch-pending-deliveries).

## Local development

To deliver to `http://localhost:3000`, enable both development switches. Keep
them off in production:

```ts
webhooks: process.env.NODE_ENV === "development"
  ? { allowHttp: true, allowPrivateNetworks: true }
  : true,
```
