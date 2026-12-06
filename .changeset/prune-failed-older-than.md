---
"@gosiedigital/better-auth-crm": patch
---

`crmPruneWebhookEvents` accepts an optional `failedOlderThanSeconds`: dead letters (`failed` and `canceled` deliveries, `failed` outbox events) unchanged for that many seconds are deleted, whatever `includeFailed` says, so they no longer need to be kept indefinitely or deleted at the same age as finished rows. Without it, nothing changes: `failed` rows follow `includeFailed` as before. The other prune rules are unchanged: pending rows are never deleted, and an outbox event is kept while any delivery references it. Nothing is pruned unless your code calls `crmPruneWebhookEvents`; see the [retention guide](docs/guides/retention.md#nothing-is-pruned-unless-you-schedule-it) and [webhooks: retention](docs/architecture/webhooks.md#retention).
