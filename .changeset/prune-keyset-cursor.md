---
"@gosiedigital/better-auth-crm": patch
---

**Fixed (webhooks):** `crmPruneWebhookEvents` no longer stops at old events that it must keep (for example events of `failed` deliveries pruned without `includeFailed`). Before, when the oldest `limit` candidate events were all kept, every call re-read them and newer, deletable events were never reached. Candidates are now scanned with keyset pagination (`updatedAt`, then `id`), kept events are skipped, and the references of each page are read in one query instead of one query per event.

- New optional input `cursor` and result field `cursor`. Without `cursor`, a call scans until it has deleted `limit` events or reached the end, and `hasMore` is `true` only when it deleted rows, so existing loops on `hasMore` keep ending. Passing the previous result's `cursor` back bounds each call to `limit` examined events; `cursor` is `null` once the scan reached the end. A malformed cursor is `400 INVALID_CURSOR`.
- Pending (queued, retrying, leased or held) rows and events with a remaining delivery are still never deleted.
- **Schema:** new `(status, updatedAt)` indexes on `crmOutbox` and `crmWebhookDelivery` for the prune scans. Run your migration tool (`npx @better-auth/cli migrate` / `generate`) to create them; without them pruning still works, only slower. Like every compound CRM index, they are created on Better Auth ≥ 1.7 only (on MongoDB lazily by the adapter); on Better Auth 1.6, add them manually if pruning is slow.
