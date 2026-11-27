# 0023. Activities API: activity records separate from the timeline, kept when links are deleted

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The CRM needs an Activities API: calls, meetings, emails and tasks that CRM
users create, edit, complete and delete, linked to the contacts, companies and
deals they concern. Activities are the CRM's interaction history.

The schema already has `crmActivity` (ADR 0010, 0021). It is the **system
timeline**: every contact, company and deal write records an immutable entry
through `recordActivity` (`crm.deal.won`, `crm.contact.updated`, …). Each entry
has exactly one subject and is removed with it (`cascade`), and entries carry
only ids and field names, so deleting a contact leaves no copied data behind.

User-managed activities need almost the opposite:

| Property                  | Timeline entry (`crmActivity`) | Activity record                         |
| ------------------------- | ------------------------------ | --------------------------------------- |
| Written by                | the CRM itself                 | CRM users, through the API              |
| Mutable                   | no                             | yes (title, links, owner, task status)  |
| Subjects                  | exactly one                    | none, one, or contact + company + deal  |
| When a subject is deleted | removed with it (`cascade`)    | **kept**, link cleared (`set null`)     |
| Fields                    | `type`, `properties` (JSON)    | title, description, status, due date, … |

The relationship engine (`core/relationships.ts`, ADR 0021) attaches one
`onDelete` action to a **field**, not to a row, so one table cannot cascade
timeline entries and preserve activities through the same `contactId`.
Join tables to `crmActivity` are ruled out too: `crmActivity` is itself
removed by `cascade`, and the engine forbids referencing a cascaded model
(no nested cascades).

## Decision

1. **A separate model, `crmActivityRecord`, in the existing `activities`
   module.** `crmActivity` stays the system timeline, unchanged. One toggle
   (`activities: true`) enables both. The public API uses the plain word
   "activity" (`crmCreateActivity`, `/crm/activity/*`, `activity:*`); the
   TypeScript type is `CrmActivityRecord` because `CrmActivity` already names
   timeline entries.
2. **Fields.** `scopeId`, `type`, `title`, `description?`, `status?`,
   `dueAt?`, `completedAt?`, `occurredAt`, `ownerUserId?`, `contactId?`,
   `companyId?`, `dealId?`, `createdAt`, `updatedAt`. `title` rather than
   `subject`, because "subject" already means the record an activity or note
   is attached to.
3. **A closed set of types: `call`, `meeting`, `email`, `task`.** Validated by
   the schema and not extensible through input. **No `note` type:** notes have
   their own model (`crmNote`) and planned API; a second notes concept would
   duplicate it. Application-defined event types belong on the timeline (the
   planned `crmTrackActivity`). Configurable activity types can be added later
   without a schema change (`type` is a string column).
4. **Task semantics, no state machine.** Only tasks have `status`
   (`open` → default, `completed`, `cancelled`, any change allowed) and
   `dueAt`; other types reject them (`400 TASK_ONLY_FIELD`). `completedAt` is
   **server-managed**: set to the time of completion when `status` becomes
   `completed`, cleared otherwise, and always written together with `status`.
   `type` is immutable after creation (changing it would change which fields
   apply). Status changes go through `crmUpdateActivity`; no separate
   completion endpoint, because it would only duplicate update with the same
   permission.
5. **Links are three independent nullable fields** (ADR 0021: 0..1 references
   on the owning record, no polymorphic table), all declared
   `onDelete: "set null"`. Deleting a contact, company or deal therefore keeps
   every activity linked to it and clears only that link — through the
   existing `applyCrmDeleteActions` in every delete path, on every adapter. An
   activity whose links are all cleared stays in its scope, readable and
   listable. Better Auth user deletion clears `ownerUserId`.
6. **Relationship writes follow ADR 0021.** A new link needs the linked
   entity's read action (`contact:read`, `company:read`, `deal:read`) on a
   record of the same scope (`assertCrmReference`) and is re-checked inside the
   write transaction (`assertCrmRecordInScope`). Clearing a link needs only
   `activity:update`. Missing, other-scope and unreadable references all
   return `400 INVALID_REFERENCE`.
7. **Permissions extend the existing `activity` resource** to
   `read`, `list`, `create`, `update`, `delete`, `assign` (it declared
   `read`/`create` without any endpoint). `activity` becomes a
   `CrmEntityType`, so get/update/delete use the shared hidden-record lookup
   (`404 ACTIVITY_NOT_FOUND` for missing, other-scope and denied).
8. **Updates write only changed fields**, so an update that read a link
   before a concurrent delete cleared it never writes the stale id back.
   **Status changes are compare-and-set** on the status that was read, with
   the same content check as deal stage moves (`crmMoveDealStage`): a lost race is
   `409 STATUS_CONFLICT` and writes nothing.
9. **Events** `activity.created`, `activity.updated` (`changes` = field
   names) and `activity.deleted` (ids only) fire after commit, like the other
   modules' events. Activity writes do not add timeline entries: the activity
   record is itself the history.
10. **User-deletion hook.** The plugin registered its `user.delete.after`
    cleanup only when contacts or companies were enabled, which skipped
    deal owners and activity owners in a deals-only configuration on adapters
    without foreign keys. It is now registered whenever any declared reference
    targets `user`.

## Alternatives considered

- **Extend `crmActivity`.** One table for everything, but the per-field
  `onDelete` forces a choice: `cascade` destroys user activities with their
  contact, `set null` leaves orphaned system entries (some carrying user ids)
  behind and breaks the "exactly one subject" invariant. Mixed per-row
  behavior would need ad hoc cleanup outside the engine. Rejected.
- **Join tables (`crmActivityContact`, …).** Several contacts per meeting, but
  three more tables, unique-pair races on Better Auth 1.6, and more round
  trips per read, for a need the MVP does not have. Can be added later next
  to the 0..1 links.
- **Rename the timeline to free `crmActivity`.** Cleaner names, but a
  breaking rename across every module, the public types and the tests, outside
  this feature's scope.
- **Soft delete of activities.** Not needed for preservation (deleting a linked
  record never deletes an activity); deleting an activity itself is an
  explicit, permission-guarded user action.

## Consequences

- History survives contact, company, deal and user deletion on SQLite and
  the memory adapter (tested); the generic integrity tests cover the new
  references automatically.
- Two activity concepts exist; docs call them "timeline entries" and
  "activity records" (API: "activities").
- `CrmEntityType` and `CrmEntityRef["type"]` gain `"activity"`: policies that
  switch exhaustively over entity types must handle it.
- `crmCreateActivity` reuses `activity:create`, which was reserved for timeline
  tracking. `crmTrackActivity`, when built, can add its own action.
- Limits: list sorting is `createdAt` or `occurredAt` with offset cursors, so
  rows with equal timestamps can shift between pages under concurrent writes;
  field edits other than status are last-write-wins; the
  Better Auth 1.6 MySQL `update` caveat of deal stage moves applies to status
  changes (two concurrent changes to the same status may both succeed).
