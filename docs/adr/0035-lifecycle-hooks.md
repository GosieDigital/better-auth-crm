# 0035. Type-safe lifecycle hooks in the service layer

- **Status:** Accepted
- **Date:** 2026-12-04
- **Builds on:** [ADR 0034](0034-webhooks-transactional-outbox.md) (event
  writer and outbox), [ADR 0027](0027-configuration-matches-runtime.md),
  [ADR 0017](0017-type-inference-strategy.md).
- **Revises:** the "Hooks: what exists and what does not" section of
  [extensibility.md](../architecture/extensibility.md), which had postponed
  hooks until their contract was settled.
- **Amended** before release (still 0.1.3): operation hooks (decision 2) and
  optimistic concurrency after before-hooks (decision 8).
- **Superseded in part** by [ADR 0037](0037-record-version-counter.md)
  (0.1.4): decision 8 compares an integer `version` instead of `updatedAt`.

## Context

Applications need to run their own logic as part of CRM writes:

- reject an operation (a blocked email domain, a locked deal);
- normalize or enrich input (lower-case domains, default colors);
- react in-process once a change exists (analytics, caches).

`events` handlers and webhooks cover reactions to committed changes, but
nothing could veto or rewrite input, short of a Better Auth `hooks.before`
on the endpoint. That sees the raw request, not the validated input or the
loaded record.

The 0.1.3 review listed the open questions:

- which input hooks see;
- whether they run inside the transaction;
- what an error maps to;
- how they interact with compare-and-set and the outbox;
- which operations they cover.

A probe on this code base settled the transaction question. On SQLite
(Kysely, one connection), an adapter query issued while a transaction is open
blocks until the transaction ends. A hook inside the transaction that calls
`auth.api`, or any adapter-backed service, would deadlock.

## Decision

1. **One `hooks` option, per resource and operation.**
   - The resources are `contact`, `company`, `deal`, `activity`, `note`,
     `tag`, `attribute` and `segment`.
   - Each has the record hooks `beforeCreate`, `afterCreate`,
     `beforeUpdate`, `afterUpdate`, `beforeDelete` and `afterDelete`.
   - Keys and record argument names are those of the event payloads.
   - A hook is a function or an array of functions, which run sequentially.
   - `crm()` rejects unknown resources and names, resources of disabled
     modules, and non-functions (`CrmConfigurationError`).
2. **Hooks map to service operations, not endpoints or database writes.**
   - They run inside the existing service functions, so every caller of a
     service gets them.
   - Operations that are not a create, update or delete get their own
     **operation hooks**, on the resource that owns the operation, instead
     of being forced into `beforeUpdate`:
     - `deal`: `before`/`afterMoveStage` (`{ deal, from, to }`, and
       `previous` after), `before`/`afterLinkContact`,
       `before`/`afterUnlinkContact`;
     - `contact`: `before`/`afterLinkUser`, `before`/`afterUnlinkUser`;
     - `tag`: `before`/`afterAssign`, `before`/`afterUnassign`;
     - `activity`: `before`/`afterTrack` for server-side tracking, the one
       hooked operation without a session (`ctx.userId` is `null`).

     `ctx.operation` names the operation. Each resource accepts only its own
     names (`crm()` and the types reject the others).
   - Operation hooks are **veto-only**. Their inputs are identifiers and
     stage ids, which a rewrite could not meaningfully change without
     bypassing the endpoint's own checks.
   - No hooks exist for operations the CRM does not have as such: cascaded
     deletes and the cleanup of user references.
   - After-hooks run only when the operation wrote something: not for an
     assignment that already existed or an unlink of a missing link.
     Before-hooks run unless the service detects the no-op before the write
     (a move to the current stage, a link to the already linked user, an
     unlink of an unlinked contact).
3. **`before*` hooks run after authorization and loading, before preparation
   and before the write transaction.** They do not run inside the
   transaction. This is the documented alternative to "inside the
   transaction", for these reasons:
   - It avoids the deadlock above.
   - Hooks get no transaction handle, so running inside would make nothing
     of theirs atomic.
   - A rewritten input must pass the service's checks, and most of those run
     before the transaction.
   - Arbitrary user code should not hold database connections or locks.

   The guarantee that matters still holds. A throw happens before any write,
   so nothing of the operation is persisted.
4. **Transformation is supported with a strict contract.**
   - A hook returns a full replacement input, or nothing.
   - The replacement is validated again with the endpoint's zod schema,
     which strips unknown keys, and then goes through all of the service's
     checks, authorization included.
   - Update hooks never see or change the id.
   - An invalid replacement is `500 INVALID_HOOK_RESULT`, because the
     application, not the caller, is at fault. The log names only the
     invalid field paths.
   - Hooks get deep-frozen copies, built with `structuredClone`, so the
     caller's objects are never mutated.
5. **`after*` hooks run after the commit and before the in-process event
   handlers.**
   - They follow the event-handler error convention: errors are logged with
     the resource and hook name, never the record, and do not fail the
     request or stop later hooks.
   - They do not run when the write fails or rolls back, or when the
     contact-create undo (P-15) fires.
   - No side effect is moved into a transaction to simulate this.
6. **Hooks extend the event system and do not duplicate it.**
   - Hooks record no events.
   - The events and outbox rows of an operation are those of its final
     write.
   - A vetoed operation produces none.
7. **Types are inferred per resource and operation** from the same input
   types as the endpoints (`CreateContactInput<Stage>`, …) and the event
   payload types (`CrmEventMap<M>`). Stage fields follow `lifecycle`.
   `CrmHooks<M>`, `CrmResourceHooks`, `CrmHookContext` and the other public
   types are exported.

8. **Optimistic concurrency after before-hooks.** A record can change
   between the moment a `before*` hook saw it and the write. When a
   `before*` hook is registered for an operation that writes an existing
   record (update and delete of every resource, stage moves, contact ↔ user
   links), the write is a compare-and-set on the `updatedAt` the hook saw:
   - The condition is a closed range (`updatedAt >= t AND updatedAt <= t`)
     rather than equality, because the memory adapter compares `Date`
     values by reference. The written row is checked by content, as in the
     existing compare-and-set (Better Auth 1.6's MySQL adapter re-reads the
     row whether or not the update matched). No database-specific SQL.
   - A delete first "touches" the row under the same condition inside its
     transaction, so nothing is removed when the record changed.
   - A failed check is `409 RECORD_CONFLICT`. A stage move whose stage
     itself changed stays `409 STAGE_CONFLICT`.
   - Without a registered `before*` hook nothing changes: the condition is
     added only when a hook could have acted on stale data.
   - Not guarded: creates, deal ↔ contact links, tag assignments and
     tracking, which write no existing row a hook saw. `updatedAt` has
     millisecond precision, so two writes in the same millisecond are not
     told apart, and writes that bypass the CRM may not move `updatedAt`.

## Alternatives considered

- **Before hooks inside the transaction.** Rejected because of the SQLite
  deadlock. It would also hold locks during user code, and it gives no
  atomicity to hooks that have no handle.
- **Passing the transaction adapter to hooks.** This would let hook writes
  be atomic with the CRM write. Rejected for now: it exposes internal
  database objects, ties hooks to adapter semantics (memory and D1 have no
  transactions), and makes every hook a potential source of lock contention.
  It can be reconsidered as an explicit, separate API.
- **Patch-style results (merge the returned fields).** Rejected. A merge
  cannot remove a field, and "return the whole input" is predictable and
  matches the frozen-copy model.
- **Stage moves, links and assignments as `beforeUpdate`.** Rejected. Their
  input is not an update input, `changes` would be synthetic, and a hook
  written for field edits would silently start vetoing links.
- **Pessimistic locking (`SELECT … FOR UPDATE`) for the hook window.**
  Rejected. It is database-specific, unavailable on MongoDB and the memory
  adapter, and would hold locks while user code runs.
- **Mapping invalid hook results to `400`.** Rejected. The caller did
  nothing wrong, and a `400` would hide a server bug.
- **After hooks as a second event system,** for example running them from
  the outbox. Rejected. Webhooks already provide durable delivery.
  After-hooks are deliberately in-process and best-effort.

## Consequences

- Applications can veto and normalize CRM writes with typed, tested code,
  through every service caller.
- A record that changed between a before-hook and the write is detected for
  the guarded operations (`409 RECORD_CONFLICT`); callers retry. Hooks must
  still not be used to keep invariants across records or requests.
- Contacts, companies and deals load custom attribute values once more for
  update and delete, but only when such a hook is registered.
- **Follow-up work:** a typed way to fail with a domain error.
