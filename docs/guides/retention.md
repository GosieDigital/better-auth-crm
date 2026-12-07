# Retention

## Nothing is pruned unless you schedule it

**The CRM deletes nothing on a schedule by itself.** Stored webhook events,
their copies of contact data, and delivery rows stay until your code calls
`crmPruneWebhookEvents`; failed deliveries stay indefinitely unless you
prune them too. Schedule the job below.

## Overview

How long the CRM keeps what it stores, and how to limit it. The CRM deletes
nothing on a schedule by itself: every period below ends only when your
code acts. Every behaviour named here is backed by the test cited next to
it (`file` › "test name"; checked by
`tests/unit/erasure-contract-docs.test.ts`).

Deciding how long personal data may be kept is your decision as the
controller. The values below are a recommended starting point, not a legal
recommendation for your case.

## What stays how long

| Store                                                       | Kept until                                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| contacts, companies, deals, notes, activity records, tags   | you delete them; a contact's dependent rows go with it ([erasure.md](erasure.md))   |
| custom attribute values                                     | their record or their definition is deleted                                         |
| timeline entries (`crmActivity`)                            | their contact, company or deal is deleted; **the plugin never deletes old entries** |
| segments                                                    | you delete them                                                                     |
| webhooks                                                    | you delete them; their delivery rows go with them                                   |
| stored webhook events (outbox) and delivery rows            | `crmPruneWebhookEvents` deletes them; **nothing is pruned unless you schedule it**  |
| failed deliveries (dead letters) and their events' payloads | **indefinitely**, unless you prune with `includeFailed` or `failedOlderThanSeconds` |
| Better Auth's users, sessions, accounts; your own tables    | not managed by the CRM                                                              |

## Prune the outbox on a schedule

Stored webhook events hold copies of contact data (names, e-mail addresses,
note text) until they are pruned, so pruning is part of your retention
policy. It also bounds the time an erasure takes, because an erasure reads
every stored event of the scope ([erasure.md](erasure.md#9-cost-and-scale)).

Run `crmPruneWebhookEvents` from a scheduled job (daily, for example), and
**loop while `hasMore` is `true`**. One call deletes at most `limit` rows
per table (default 500); a job that calls it once leaves the rest, and
those rows outlive the ages you configured
(`tests/integration/webhooks.test.ts` › "prunes in bounded batches and
reports whether more remain"). The loop always ends
(`tests/integration/webhooks.test.ts` › "reports no more work when a full
batch could delete nothing (no endless prune loop)").

```ts
const DAY = 86_400;

async function pruneWebhookEvents() {
  let hasMore = true;
  while (hasMore) {
    const result = await auth.api.crmPruneWebhookEvents({
      body: {
        // Delivered events and their deliveries: 30 days.
        olderThanSeconds: 30 * DAY,
        // Dead letters (failed or canceled) and their payloads: 90 days.
        failedOlderThanSeconds: 90 * DAY,
      },
    });
    hasMore = result.hasMore;
  }
}
```

**Recommended starting point:** **30 days** for delivered events, and
**at most 90 days** for dead letters, long enough to investigate and retry
a failed delivery, with `failedOlderThanSeconds` at least as large as
`olderThanSeconds`. These are a recommended starting point, not mandatory;
no law fixes a period, and using them does not by itself make your
retention lawful. Choose your own values.

These values take effect only in a job you run. The CRM prunes nothing by
itself, a single call deletes at most one batch (loop until `hasMore` is
`false`), and dead letters stay indefinitely unless you set
`failedOlderThanSeconds` or `includeFailed`. When `olderThanSeconds` is
omitted, the call uses 30 days, as in 0.1.4; `failedOlderThanSeconds` has
no default.

- **Delivered events** (`succeeded` deliveries, `processed` events) unchanged
  for `olderThanSeconds` are deleted
  (`tests/integration/webhooks.test.ts` › "prunes old succeeded deliveries
  and their events; keeps recent, pending and failed rows").
- **Dead letters** are kept indefinitely unless you set
  `failedOlderThanSeconds` or `includeFailed: true`
  (`tests/integration/webhooks.test.ts` › "unset: today's behaviour (failed
  rows kept without includeFailed)"). With `failedOlderThanSeconds`, they go
  once that old (`tests/integration/webhooks.test.ts` › "deletes dead
  letters only once they are older than their own age").
- **Set `failedOlderThanSeconds` at least as large as `olderThanSeconds`.**
  The payload of a dead letter's event is deleted only once it is also
  older than `olderThanSeconds`; with a shorter `failedOlderThanSeconds`,
  the delivery row goes first and the event's payload stays until
  `olderThanSeconds` (`tests/audit/imp07-prune-probes.test.ts` › "a
  dead-letter age shorter than olderThanSeconds removes the delivery but
  keeps its event's payload until olderThanSeconds").
- **Never pruned:** pending rows (queued, retrying, or held by a
  dispatcher), and an event while any delivery still needs its payload
  (`tests/integration/webhooks.test.ts` › "never prunes pending deliveries,
  retrying ones or rows under a lease").
- With `scopeId`, only that scope is pruned
  (`tests/integration/webhooks.test.ts` › "prunes and reports one scope
  only"), except on MySQL with its default collation: there a per-scope
  prune can also delete old finished, failed or canceled rows of scopes
  whose ids differ only in case or accents, such as `tenant-a` and
  `Tenant-A`. Keep such scope ids distinct, or make the `scopeId` columns
  compare exactly
  ([upgrading guide](upgrading.md#mysql-scope-ids-that-differ-only-in-case-or-accents)).

Pruning is also how `segment.*` events with an old filter, and events of
contacts deleted before 0.1.5, go away ([erasure.md](erasure.md)).

## Other data

- **Timeline entries** grow without limit. They hold user ids, contact ids
  and changed field names, never field values, and entries your code
  writes with `crmTrackActivity` hold whatever you put in `properties`. If
  you need a limit, delete old entries with your own job.
- **Notes, activity records and attribute values** hold free text and
  whatever your attribute definitions allow. Review them as part of your
  own retention periods.
- To delete all CRM data of one scope, for example when a customer leaves,
  see [scope-purge.md](scope-purge.md).
- See the [data inventory](../legal/data-inventory.md) for every stored
  field.
