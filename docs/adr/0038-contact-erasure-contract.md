# 0038. The contact erasure contract

- **Status:** Accepted (maintainer decisions on Q-03, Q-04 and Q-05,
  2026-12-06)
- **Date:** 2026-12-06
- **Builds on:** [ADR 0034](0034-webhooks-transactional-outbox.md) (the
  outbox), [ADR 0035](0035-lifecycle-hooks.md) (hooks),
  [ADR 0037](0037-record-version-counter.md) (compare-and-set),
  [ADR 0028](0028-server-only-activity-tracking.md) (server-only calls).

## Context

Up to 0.1.4, deleting a contact removed its row and its dependent rows,
but the outbox kept full copies of its data (name, e-mail address, note
text) in stored webhook events until they were pruned, and undelivered
events were still sent. Activity records linked to the contact kept their
free text. An application that answers an erasure request needs to know
what one call erases, what it leaves, and how to finish the rest.

Constraints:

- No database-specific SQL ([ADR 0004](0004-database-agnostic.md)). The
  only schema change is one index declared through Better Auth's plugin
  schema, `crmOutbox (scopeId, createdAt)` (maintainer decision on Q-05,
  option A); no new table and no altered column. Side effect on MySQL:
  on a database Better Auth 1.7 creates fresh, `crmOutbox.scopeId` is
  `varchar(191)` instead of `varchar(255)`, because it belongs to a
  compound index; with MySQL's default strict SQL mode, scope ids of
  192–255 characters then fail there, as they already do in five other
  tables since 0.1.4, and without strict mode they are stored cut off
  ([upgrading guide](../guides/upgrading.md#mysql-crmoutboxscopeid-on-fresh-databases)).
- Delivery rows must stay: they are the only record of which receiver got
  which event.
- Not every adapter has real transactions.

## Decision

1. **`crmDeleteContact` erases the contact's stored events, but is not a
   complete erasure.** In the same call, every stored event whose payload
   carries the contact's data is replaced by `{ "erased": true,
   "subject": { "type": "contact", "id" } }` and its pending deliveries
   are canceled. The match is structural (the contact id in the payload),
   not a text search. Events that carry only ids are kept. Delivery rows
   are kept. It detaches activity records and keeps their text, so it is
   never described as a complete erasure; `crmEraseContact` (decision 3)
   is the CRM's complete erasure operation, within the limits stated
   there.
2. **Erasure takes precedence over at-least-once delivery.** After a
   contact is deleted or erased, its pending events may not be delivered:
   fan-out and every attempt check that the contact still exists; an
   erased event is never sent, and a retry is refused with
   `409 WEBHOOK_EVENT_ERASED`. A receiver can therefore get
   `contact.deleted` without the contact's earlier events.
   **The check-to-send window (AQ-02):** an attempt that has already passed
   its final pre-send check when the erasure commits still sends its
   request once. No awaited I/O runs between that check and the start of
   the request (the secret is decrypted before the check), the attempt's
   outcome is discarded, and it is never retried. A test covers it
   (`tests/integration/contact-erasure.test.ts` › "AQ-02: erasure after the
   final pre-send check: the outcome is discarded and never retried").
3. **`crmEraseContact` is the CRM's complete erasure operation**
   (server-only). It does not reach what decision 5 lists, and with
   `activityRecords: "keep"` it keeps the activity records' text. It deletes
   the contact like `crmDeleteContact`, handles its activity records
   (`activityRecords`: `"erase"` by default, or `"keep"`), and, for a
   contact that is already gone, re-runs the event erasure and records a
   `contact.deleted` with `reason: "erasure"` unless the scope already
   stores one with that reason for the id (decision 6). It is idempotent
   and never reports success after a partial erasure. On an adapter
   without transactions (best-effort outbox only), a failure after the
   contact row is deleted cannot be rolled back: the call runs the
   `afterDelete` hooks once, and the in-process handlers once where
   `contact.deleted` was recorded, then fails with
   `500 CONTACT_ERASURE_FAILED`; a repeat never runs them again.
4. **`crmExportContactData` returns what the CRM holds about a contact**
   (server-only, read-only), as raw material for an access request, with
   a documented list of what it does not search.
5. **The library's part and the deployer's part are documented, not
   implied.** The CRM does not reach webhook receivers, backups, logs,
   Better Auth's own tables or free text that names the person outside the
   records linked to them. The [erasure guide](../guides/erasure.md) and
   the [retention guide](../guides/retention.md) list each, with the test
   behind every statement.
6. **`contact.deleted` carries an optional `reason: "erasure"`**, not a
   new event type. It is set only when `crmEraseContact` recorded the
   event, and absent on every other path, including `crmDeleteContact`;
   the key is then missing, so receivers built for 0.1.4 see the same
   payload. Its absence does not mean that the receiver may keep the
   contact's data, nor that no erasure request exists: a controller can
   answer an erasure request with `crmDeleteContact`, and a receiver that
   was not subscribed when the event was recorded never gets it. Telling
   recipients of an erasure remains the controller's duty (GDPR Art. 19);
   the field is a help, not a notification under that article. When a
   contact was deleted with `crmDeleteContact`, a later `crmEraseContact`
   records a second `contact.deleted`, with `reason`; receivers get both,
   in either order, and handle both. A repeated call records nothing more
   while that event is stored, and records another once pruning has
   removed it.
7. **One outbox index, `crmOutbox (scopeId, createdAt)`.** The scan of a
   scope's stored events reads it in index order instead of sorting each
   page. Better Auth 1.7 creates it with its migration (on MongoDB, when
   the application starts); on Better Auth 1.6 the deployer creates it by
   hand, also on MongoDB, where Better Auth 1.6 creates no `crmOutbox`
   index. On MySQL databases first migrated with Better Auth 1.6, Better
   Auth 1.7's migration fails on an older index, as it already does with
   0.1.4, and applies nothing; the deployer creates this index by hand
   there too. Before it exists, erasure and export work and return the
   same results, but are not faster
   ([upgrading guide](../guides/upgrading.md#014--015-one-new-outbox-index)).
8. **The re-enable and subscription warning is advisory.** Creating,
   updating or re-enabling a webhook that receives contact data without
   `contact.deleted` (or `"*"`) logs a warning with the webhook id. The
   subscription is never changed and the request is never rejected.

With `outbox: "transactional"`, steps 1 and 3 run in the delete's
transaction. With `"best-effort"`, the events are erased before the
transaction and again after it; data may be erased early. A failure after
the delete is reported. The copies it leaves are never sent: those with a
delivery still pending are erased by the next dispatcher run; all others
only by repeating the call (or by pruning).

## Alternatives considered

- **Delete the stored events instead of redacting them.** Loses the
  delivery history and therefore the list of recipients. Rejected.
- **A database cascade or trigger.** Database-specific, and payloads are
  JSON text. Rejected (ADR 0004).
- **A new erasure table or a contact tombstone.** A schema change; the
  marker in the outbox row is enough to recognize an erased event.
  Deferred.
- **A separate `contact.erased` event.** Receivers would need a new
  subscription to learn of erasures. Rejected in favor of the optional
  `reason` (decision 6).
- **Adding `contact.deleted` to webhook subscriptions automatically, or
  rejecting subscriptions without it.** Changes what deployers configured.
  Rejected; the warning (decision 8) is advisory.
- **Erase on a schedule (asynchronously).** Leaves a window in which the
  data can still be sent. Rejected.

## Consequences

- Erasure and export read every stored event of the scope, so their cost
  grows with the outbox until it is pruned, also with the index (decision
  7), which orders the scan but does not find the contact's events. The
  cost also grows when the stored `createdAt` values are tied in many
  small groups (two or three events per value), which ordinary use
  produces ([erasure guide §9](../guides/erasure.md#9-cost-and-scale)). An index on
  the subject is under consideration for a later release.
- Receivers can get `contact.deleted` for a contact whose earlier events
  they never received.
- Deleting a webhook deletes its delivery rows, and with them the record
  of what that receiver got.
- New event types that carry contact data must be added to the erasure
  matcher; `tests/unit/erasure-classification.test.ts` fails until they
  are classified.
- Receivers can get `contact.deleted` more than once for one contact, with
  and without `reason` (decision 6).
- On MySQL, a database Better Auth 1.7 creates fresh with 0.1.5 has a
  shorter `crmOutbox.scopeId` (Constraints).

Deployer responsibilities, documented in the guides:

- schedule `crmPruneWebhookEvents` and loop until `hasMore` is `false`;
  nothing is pruned automatically
  ([retention guide](../guides/retention.md));
- subscribe receivers of contact data to `contact.deleted`, review
  webhooks created before 0.1.5 by hand, and tell every other recipient of
  an erasure ([erasure guide §4](../guides/erasure.md#4-receivers));
- create the outbox index by hand on Better Auth 1.6, and keep scope ids
  at 191 characters or fewer on MySQL
  ([upgrading guide](../guides/upgrading.md));
- never expose `crmEraseContact` or `crmExportContactData` on a route
  without your own authentication, authorization and, for requests from
  data subjects, identity verification
  ([privacy guide §4](../guides/privacy.md#4-requests-from-the-people-in-your-crm));
- erase data outside the CRM: Better Auth's tables, backups, logs and
  free text that names the person
  ([erasure guide](../guides/erasure.md)).
