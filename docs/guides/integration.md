# Integration guide: hooks, events and webhooks

The CRM offers three ways to connect your own code to CRM operations. They
answer different questions:

| You want to…                                                      | Use                          |
| ----------------------------------------------------------------- | ---------------------------- |
| reject an operation, or normalize its input, before it is written | a `before*` [hook](hooks.md) |
| run in-process code after a specific operation succeeded          | an `after*` [hook](hooks.md) |
| run in-process code for every occurrence of a domain event        | an `events` handler          |
| notify another system reliably, with retries                      | a [webhook](webhooks.md)     |

|                    | Hooks                                           | `events` handlers            | Webhooks                                   |
| ------------------ | ----------------------------------------------- | ---------------------------- | ------------------------------------------ |
| Runs               | in the request, before and after the write      | in the request, after commit | in your dispatcher job, later              |
| Can stop the write | `before*` hooks                                 | no                           | no                                         |
| Can change input   | `beforeCreate` / `beforeUpdate`                 | no                           | no                                         |
| Failure            | `before*`: fails the request · `after*`: logged | logged                       | retried with backoff, then `failed`        |
| Survives a crash   | no                                              | no                           | yes (transactional outbox)                 |
| Delivery           | once, in-process                                | once, in-process             | at least once: deduplicate on the event id |

Hooks and handlers are not durable: if the process stops after the commit,
they do not run, and nothing retries them. Anything that must happen belongs
in a webhook receiver (or in a job you enqueue from a handler, with your own
guarantees).

The examples below are compiled by the package's type tests
(`tests/type-tests/integration-guide.test-d.ts`).

## Normalize an email address

`beforeCreate` and `beforeUpdate` may return a replacement input. It is
validated again and goes through every normal check.

```ts
crm({
  hooks: {
    contact: {
      beforeCreate: ({ input }) => ({ ...input, email: input.email?.trim().toLowerCase() }),
      // `email` is `null` when the update clears it: only normalize strings.
      beforeUpdate: ({ input }) =>
        typeof input.email === "string"
          ? { ...input, email: input.email.trim().toLowerCase() }
          : undefined,
    },
  },
});
```

## Prevent deleting a won deal

Throw an `APIError` to reject the operation with your own status and code.
Nothing is written.

```ts
crm({
  deals: true,
  lifecycle: {
    models: { deal: { stages: ["open", { id: "won", outcome: "won" }] } },
  },
  hooks: {
    deal: {
      beforeDelete: ({ deal }) => {
        if (deal.status === "won") {
          throw APIError.from("FORBIDDEN", {
            code: "DEAL_LOCKED",
            message: "Won deals cannot be deleted",
          });
        }
      },
    },
  },
});
```

If another request changes the deal between this check and the delete, the
delete fails with `409 RECORD_CONFLICT` instead of deleting a deal the hook
did not see ([hooks guide](hooks.md#6-transactions-and-after-commit)).

## React to a stage transition

`afterMoveStage` runs after a successful `crmMoveDealStage`, with the stage
before and after. `beforeMoveStage` can veto a move the lifecycle allows.

```ts
crm({
  deals: true,
  lifecycle: {
    models: {
      deal: { stages: ["open", "proposal", { id: "won", outcome: "won" }] },
    },
  },
  hooks: {
    deal: {
      beforeMoveStage: ({ deal, to }) => {
        if (to === "won" && deal.amount === null) {
          throw APIError.from("BAD_REQUEST", {
            code: "AMOUNT_REQUIRED",
            message: "Set an amount before winning a deal",
          });
        }
      },
      afterMoveStage: async ({ deal, from, to, ctx }) => {
        await notifySales({ dealId: deal.id, from, to, scopeId: ctx.scopeId });
      },
    },
  },
});
```

A failing `afterMoveStage` is logged and does not fail the request; the move
is committed either way.

## Subscribe to an event

`events` handlers receive the payload and the event's metadata. `meta.id` is
the id webhooks send as `X-CRM-Event-Id`.

```ts
crm({
  deals: true,
  lifecycle: {
    models: { deal: { stages: ["open", { id: "won", outcome: "won" }] } },
  },
  events: {
    "deal.won": async ({ deal }, meta) => {
      await analytics.track("deal_won", { dealId: deal.id, eventId: meta.id });
    },
  },
});
```

Events cover every domain event, including the ones that no hook covers,
such as `lifecycle.stageChanged`.

## Verify a webhook signature

Read the raw body before parsing it, verify, then deduplicate on the event
id: delivery is at least once.

The verification secret must be the secret the CRM signs this webhook's
requests with: the `secret` returned when the webhook was created or its
secret last rotated. Load it once at startup and fail if it is missing or
empty; never fall back to an empty string.

```ts
import { CRM_WEBHOOK_HEADERS, verifyCrmWebhookSignature } from "@gosiedigital/better-auth-crm";

// Read once at startup: a missing or empty secret is a configuration error.
function requiredSecret(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing or empty`);
  return value;
}
const webhookSecret = requiredSecret("CRM_WEBHOOK_SECRET");

export async function receive(request: Request): Promise<Response> {
  const body = await request.text();
  const valid = await verifyCrmWebhookSignature({
    secret: webhookSecret,
    body,
    timestamp: request.headers.get(CRM_WEBHOOK_HEADERS.timestamp),
    signature: request.headers.get(CRM_WEBHOOK_HEADERS.signature),
  });
  if (!valid) return new Response("invalid signature", { status: 401 });

  const eventId = request.headers.get(CRM_WEBHOOK_HEADERS.eventId) ?? "";
  if (await alreadyProcessed(eventId)) return new Response(null, { status: 204 });
  const envelope = JSON.parse(body) as { type: string; data: unknown };
  await handle(envelope.type, envelope.data);
  await markProcessed(eventId);
  return new Response(null, { status: 204 });
}
```

The timestamp check (default tolerance 300 seconds) limits replays of old
requests; the event-id check makes a replay inside that window harmless.

## Dispatch pending deliveries

The CRM runs no background process. Call the server-only dispatcher from
your scheduler; overlapping runs are safe.

```ts
export async function dispatchJob(): Promise<void> {
  const result = await auth.api.crmDispatchWebhooks({ body: { limit: 100, concurrency: 10 } });
  if (result.deliveries.failed > 0) {
    console.warn(`${result.deliveries.failed} webhook deliveries failed`);
  }
}

export async function pruneJob(): Promise<void> {
  // Old succeeded deliveries and their events; never pending rows.
  let cursor: string | undefined;
  let more = true;
  while (more) {
    const pruned = await auth.api.crmPruneWebhookEvents({
      body: { olderThanSeconds: 30 * 86_400, limit: 500, cursor },
    });
    cursor = pruned.cursor ?? undefined;
    more = pruned.hasMore;
  }
}
```

## Handle failed deliveries

A delivery that used up its attempts ends `failed` and stays until you retry
or prune it. Monitor with `crmGetWebhookStats`; retry with
`crmRetryWebhookDelivery` (authorized per scope, with `webhook:retry`).

```ts
export async function reportFailures(): Promise<void> {
  const stats = await auth.api.crmGetWebhookStats({ body: {} });
  for (const failure of stats.recentFailures) {
    console.warn(
      `delivery ${failure.deliveryId} of ${failure.event} failed after ` +
        `${failure.attempts} attempts: ${failure.lastError ?? "unknown error"}`,
    );
  }
}

export async function retryFailed(headers: Headers, webhookId: string): Promise<void> {
  const failed = await auth.api.crmListWebhookDeliveries({
    query: { webhookId, status: "failed" },
    headers,
  });
  for (const delivery of failed.items) {
    await auth.api.crmRetryWebhookDelivery({ body: { deliveryId: delivery.id }, headers });
  }
}
```

A retried delivery is attempted again by the next dispatcher run, with a
fresh attempt budget and the same event id.
