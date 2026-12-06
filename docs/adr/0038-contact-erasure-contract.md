# 0038. The contact erasure contract

<!-- PENDING: ADR-0038 -->

- **Status:** Proposed (pending maintainer confirmation)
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
  compound index; scope ids of 192–255 characters then fail there, as
  they already do in five other tables since 0.1.4
  ([upgrading guide](../guides/upgrading.md#mysql-crmoutboxscopeid-on-fresh-databases)).
- Delivery rows must stay: they are the only record of which receiver got
  which event.
- Not every adapter has real transactions.

## Decision

1. **`crmDeleteContact` erases the contact's stored events.** In the same
   call, every stored event whose payload carries the contact's data is
   replaced by `{ "erased": true, "subject": { "type": "contact", "id" } }`
   and its pending deliveries are canceled. The match is structural (the
   contact id in the payload), not a text search. Events that carry only
   ids are kept. Delivery rows are kept.
2. **Erasure takes precedence over at-least-once delivery.** Fan-out and
   every attempt check that the contact still exists; an erased event is
   never sent, and a retry is refused with `409 WEBHOOK_EVENT_ERASED`.
   **The check-to-send window (AQ-02):** an attempt that has already passed
   its final pre-send check when the erasure commits still sends its
   request once. No awaited I/O runs between that check and the start of
   the request (the secret is decrypted before the check), the attempt's
   outcome is discarded, and it is never retried. A test covers it
   (`tests/integration/contact-erasure.test.ts` › "AQ-02: erasure after the
   final pre-send check: the outcome is discarded and never retried").
3. **`crmEraseContact` completes an erasure** (server-only). It deletes
   the contact like `crmDeleteContact`, handles its activity records
   (`activityRecords`: `"erase"` by default, or `"keep"`), and, for a
   contact that is already gone, re-runs the event erasure and records a
   missing `contact.deleted`. It is idempotent and never reports success
   after a partial erasure.
4. **`crmExportContactData` returns what the CRM holds about a contact**
   (server-only, read-only), as raw material for an access request, with
   a documented list of what it does not search.
5. **The library's part and the deployer's part are documented, not
   implied.** The CRM does not reach webhook receivers, backups, logs,
   Better Auth's own tables or free text that names the person outside the
   records linked to them. The [erasure guide](../guides/erasure.md) and
   the [retention guide](../guides/retention.md) list each, with the test
   behind every statement.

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
- **Erase on a schedule (asynchronously).** Leaves a window in which the
  data can still be sent. Rejected.

## Consequences

- Erasure and export read every stored event of the scope, so their cost
  grows with the outbox until it is pruned (see the guide's cost section).
  An index on the subject is under consideration for a later release.
- Receivers can get `contact.deleted` for a contact whose earlier events
  they never received.
- Deleting a webhook deletes its delivery rows, and with them the record
  of what that receiver got.
- New event types that carry contact data must be added to the erasure
  matcher; `tests/unit/erasure-classification.test.ts` fails until they
  are classified.
