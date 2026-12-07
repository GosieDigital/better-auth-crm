# Activities

> **Status:** ✅ Activities API and timeline read API (`activities: true`).
> Decision records: [ADR 0023](../adr/0023-activities-api.md),
> [ADR 0029](../adr/0029-timeline-read-api.md).

Activities are the CRM's interaction history: calls, meetings, emails and
tasks that CRM users log, schedule, complete and delete, linked to the
contacts, companies and deals they concern.

The `activities` module has two tables:

| Table               | What it holds                                                               | Written by                                                                                                               | Linked record deleted           |
| ------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `crmActivityRecord` | **activity records** — calls, meetings, emails, tasks (this document)       | CRM users, through the Activities API                                                                                    | activity **kept**, link cleared |
| `crmActivity`       | **timeline entries** — `crm.deal.won`, `crm.contact.updated`, … (immutable) | the CRM itself (`recordActivity`) and trusted server code ([`crmTrackActivity`](#server-only-tracking-crmtrackactivity)) | entry removed with it           |

"Activity" in the API (`crmCreateActivity`, `activity:*`) always means an
activity record. The TypeScript type is `CrmActivityRecord`; `CrmActivity`
is a timeline entry, read with `crmListTimeline` ([Timeline](#timeline)).

## Model (`crmActivityRecord`)

| Field                                | Type   | Notes                                                                                     |
| ------------------------------------ | ------ | ----------------------------------------------------------------------------------------- |
| `id`                                 | string |                                                                                           |
| `scopeId`                            | string | from the server-resolved scope; never changes                                             |
| `type`                               | string | `call` \| `meeting` \| `email` \| `task`; immutable after creation                        |
| `title`                              | string | 1–200 characters, trimmed                                                                 |
| `description`                        | string | optional, ≤ 10,000 characters                                                             |
| `status`                             | string | tasks only: `open` \| `completed` \| `cancelled`; `null` for other types                  |
| `dueAt`                              | date   | tasks only, optional                                                                      |
| `completedAt`                        | date   | server-managed: set when `status` becomes `completed`, `null` otherwise                   |
| `occurredAt`                         | date   | when the call/meeting/email happened or is scheduled; for tasks, when logged; default now |
| `ownerUserId`                        | string | CRM operator responsible (Better Auth user id); optional; `set null` on user deletion     |
| `contactId` / `companyId` / `dealId` | string | optional, independent links; each exists when its module is enabled; `set null`           |
| `createdAt` / `updatedAt`            | date   |                                                                                           |

Indexes: `type`, `status`, `ownerUserId`, `scopeId`, each link, and
`(link, occurredAt)` per enabled subject module.

### Types

`call`, `meeting`, `email`, `task` — `CRM_ACTIVITY_RECORD_TYPES`. Anything else
is a validation error. There is deliberately no `note` type: notes have their
own model (`crmNote`) and API. Application-defined events (`feature_used`, …)
belong on the timeline.

### Task status

| Change                            | `completedAt`            |
| --------------------------------- | ------------------------ |
| create without `status`           | `status: "open"`, `null` |
| create with `status: "completed"` | set to now               |
| → `completed`                     | set to now               |
| `completed` → `completed`         | unchanged (no-op)        |
| → `open` or `cancelled`           | cleared (`null`)         |

Any status may follow any other; there is no transition table.
`status` and `completedAt` are always written together, so
"`completedAt` is set exactly when `status` is `completed`" holds under any
interleaving of requests. `status` and `dueAt` on a call, meeting or email
are rejected with `400 TASK_ONLY_FIELD` (`dueAt: null` is accepted as a no-op).

## API

Registered with `activities: true` (which requires contacts, companies or
deals). All endpoints are HTTP endpoints (session + server-resolved scope +
`authorize`), also callable as `auth.api.*` with the caller's `headers`, and
on the client as `authClient.crm.activity.*` with
`crmClient<typeof models, { activities: true }>()`.

| Key                 | Route                       | Input                                                                                                                                                                 | Authorization                                                                        |
| ------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `crmCreateActivity` | `POST /crm/activity/create` | `{ type, title, description?, occurredAt?, status?, dueAt?, ownerUserId?, contactId?, companyId?, dealId? }`                                                          | `activity:create`; `activity:assign` with an owner; `<entity>:read` per link         |
| `crmGetActivity`    | `GET /crm/activity/get`     | `{ activityId }`                                                                                                                                                      | `activity:read`                                                                      |
| `crmListActivities` | `GET /crm/activity/list`    | `{ limit?, cursor?, type?, status?, ownerUserId?, contactId?, companyId?, dealId?, occurredAfter?, occurredBefore?, dueAfter?, dueBefore?, sortBy?, sortDirection? }` | `activity:list`                                                                      |
| `crmUpdateActivity` | `POST /crm/activity/update` | `{ activityId, title?, description?, occurredAt?, status?, dueAt?, ownerUserId?, contactId?, companyId?, dealId? }`; `null` clears optional fields and links          | `activity:update`; `activity:assign` for owner changes; `<entity>:read` per new link |
| `crmDeleteActivity` | `POST /crm/activity/delete` | `{ activityId }`                                                                                                                                                      | `activity:delete`                                                                    |

Dates are `Date` objects (server) or ISO 8601 date-time strings with an
offset (`2026-12-01T09:00:00Z`). Unknown keys are stripped: `scopeId`, `id`,
`type` (on update), `completedAt` and timestamps can never be set.

```ts
// Log a call with a contact, about a deal
const call = await auth.api.crmCreateActivity({
  body: {
    type: "call",
    title: "Discovery call",
    description: "Budget confirmed for Q1",
    occurredAt: "2026-11-27T14:00:00Z",
    contactId: contact.id,
    companyId: company.id,
    dealId: deal.id,
  },
  headers,
});

// Schedule a task for a teammate (needs activity:assign)
const task = await authClient.crm.activity.create({
  type: "task",
  title: "Send proposal",
  dueAt: "2026-12-01T09:00:00Z",
  ownerUserId: teammateId,
  dealId: deal.id,
});

// Complete it (sets completedAt), reopen it (clears completedAt)
await auth.api.crmUpdateActivity({ body: { activityId: task.id, status: "completed" }, headers });
await auth.api.crmUpdateActivity({ body: { activityId: task.id, status: "open" }, headers });

// Move the call to another contact and drop the company link
await auth.api.crmUpdateActivity({
  body: { activityId: call.id, contactId: otherContact.id, companyId: null },
  headers,
});

// A deal's timeline of logged interactions, newest first
const page = await auth.api.crmListActivities({
  query: { dealId: deal.id, sortBy: "occurredAt", sortDirection: "desc", limit: 20 },
  headers,
});

// My open tasks due this week
await auth.api.crmListActivities({
  query: {
    type: "task",
    status: "open",
    ownerUserId: me.id,
    dueAfter: "2026-11-30T00:00:00Z",
    dueBefore: "2026-12-07T00:00:00Z",
  },
  headers,
});
```

### Listing

- Filters are AND-ed equality filters (`type`, `status`, `ownerUserId`,
  `contactId`, `companyId`, `dealId`) plus half-open ranges:
  `occurredAfter ≤ occurredAt < occurredBefore`,
  `dueAfter ≤ dueAt < dueBefore`. A due-date range never matches activities
  without a due date (explicit `dueAt ≠ null`; adapters disagree on comparing
  `null`).
- A link filter for a disabled module matches nothing.
- Sorting: `sortBy` `createdAt` (default) or `occurredAt` — both always set —
  and `sortDirection` `desc` (default) or `asc`. Nullable fields such as
  `dueAt` are not sortable, because adapters order `null` differently.
- Pagination: the shared opaque keyset cursor (`limit` 1–100, default 25;
  [crm-api-foundation.md](crm-api-foundation.md#5-pagination)). Activities
  with the same sort timestamp are ordered by `id`, so every activity
  appears exactly once across pages. A cursor is only valid for the
  `sortBy` and `sortDirection` it was issued for.
- `crmListActivities` is authorized with `activity:list` (a policy may
  return a list constraint, e.g. `{ where: { ownerUserId } }`) and returns
  only activities that also pass `activity:read`; a page containing an
  unreadable one fails with `403` ([ADR 0025](../adr/0025-list-authorization.md),
  [security.md](security.md#list-authorization)).

## Permissions

| Action                                        | Needed for                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `activity:read`                               | `crmGetActivity`                                                                     |
| `activity:list`                               | `crmListActivities`                                                                  |
| `activity:create`                             | `crmCreateActivity`                                                                  |
| `activity:update`                             | `crmUpdateActivity` (fields, links, task status; clearing a link)                    |
| `activity:delete`                             | `crmDeleteActivity`                                                                  |
| `activity:assign`                             | setting, changing or clearing `ownerUserId` (create and update), with `targetUserId` |
| `contact:read` / `company:read` / `deal:read` | each **new** link, on the linked record; `crmListTimeline`, on the subject record    |

The policy receives `entity: { type: "activity", id, scopeId, ownerUserId }`
for get/update/delete/assign, so "reps may change the activities they own" is
a one-line rule. No policy → everything is denied.

## Security

- **Scope.** Every read and write is confined to the server-resolved scope;
  input never carries a scope. Activities of another scope are invisible.
- **Hidden records.** A missing, other-scope or denied activity is
  `404 ACTIVITY_NOT_FOUND` on get, update and delete alike; ids cannot be
  probed.
- **References.** A missing, other-scope or unreadable contact, company,
  deal, or an owner that does not exist or is not in the scope
  ([scope membership](multi-tenancy.md#user-references-must-belong-to-the-scope)),
  is `400 INVALID_REFERENCE` — the same error for each case, so
  linking cannot be used to probe other records. Filtering a list by another
  scope's ids returns nothing.
- **Linked ids are visible to readers.** Whoever may read an activity sees
  the ids it links to, but not the linked records themselves (those need
  their own read action), as for deals' `companyId`.

## Relationship integrity

| Event                            | Effect on activity records                                            |
| -------------------------------- | --------------------------------------------------------------------- |
| Contact / company / deal deleted | activities **kept**; only that link is cleared (same scope only)      |
| All linked records deleted       | activity kept with no links; still readable and listable in its scope |
| Owner's Better Auth user deleted | activity kept; `ownerUserId` cleared                                  |
| Activity deleted                 | only the activity; linked records and users untouched                 |

This comes from the declared references (`set null`) and the relationship
engine (`applyCrmDeleteActions`, [relationships.md](relationships.md)), so
it holds on adapters without foreign keys too. The timeline entries of a
deleted record are still removed with it; activity records are not.

### Concurrency

| Situation                                                                 | Behavior                                                                     |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Linked record deleted between the reference check and the write           | re-checked inside the transaction → `400 INVALID_REFERENCE`, nothing written |
| Owner deleted (or removed from the scope) between the check and the write | re-checked inside the transaction → `400 INVALID_REFERENCE`                  |
| Linked record deleted while an unrelated field is updated                 | updates write only changed fields → the cleared link is not restored         |
| Two status changes from the same status                                   | compare-and-set → the second gets `409 STATUS_CONFLICT`, writes nothing      |
| Activity deleted between read and update                                  | `404 ACTIVITY_NOT_FOUND`                                                     |
| Two edits of other fields                                                 | last write wins (no versioning)                                              |

The interleavings above are tested deterministically (a competing request
runs between the check and the write) on SQLite and the memory adapter.

## Errors

| Code                 | Status | When                                                                         |
| -------------------- | ------ | ---------------------------------------------------------------------------- |
| `ACTIVITY_NOT_FOUND` | 404    | unknown, other-scope or denied `activityId`                                  |
| `INVALID_REFERENCE`  | 400    | link missing, other-scope or not readable; owner missing or not in the scope |
| `TASK_ONLY_FIELD`    | 400    | `status` or `dueAt` on a call, meeting or email                              |
| `STATUS_CONFLICT`    | 409    | the task's status changed concurrently; reload and retry                     |
| `FORBIDDEN`          | 403    | create/list/assign denied by the policy                                      |
| `VALIDATION_ERROR`   | 400    | unknown type or status, bad dates, empty title, …                            |

## Events

`activity.created { activity }`, `activity.updated { activity, changes }`
(`changes` lists field names, never values) and
`activity.deleted { activityId, scopeId }`, after the transaction commits.
Activity writes add no timeline entries: the activity record is the history.
`crmTrackActivity` emits `activity.tracked { activity }` (a timeline entry,
`CrmActivity`) after its transaction commits.

## Server-only tracking (`crmTrackActivity`)

Decision record: [ADR 0028](../adr/0028-server-only-activity-tracking.md).

`auth.api.crmTrackActivity` lets **your backend** record application events
(`feature_used`, `billing.invoice_paid`, …) on the timeline of one contact,
company or deal. It writes a **timeline entry** (`crmActivity`), through the
same `recordActivity` path the CRM uses for its own entries, not an activity
record.

```ts
// Server code only: a webhook handler, a job, a service method.
const entry = await auth.api.crmTrackActivity({
  body: {
    scopeId: workspace.id, // required with a scope resolver; optional in single-scope mode
    contactId: contact.id, // exactly one of contactId / companyId / dealId
    type: "feature_used", // your event name; "crm." is reserved
    properties: { feature: "analytics" }, // optional JSON object, ≤ 16 KiB
    occurredAt: new Date(), // optional, default now
    actorUserId: user.id, // optional: the Better Auth user who caused it
  },
});
// entry: CrmActivity { id, scopeId, contactId, type, properties, occurredAt, actorUserId, createdAt }
```

|                 | `crmTrackActivity`                                                | Activity record endpoints (`crmCreateActivity` …)          |
| --------------- | ----------------------------------------------------------------- | ---------------------------------------------------------- |
| Surface         | **server-only**: `auth.api` only, no HTTP route, no client method | HTTP, `auth.api` with headers, `authClient.crm.activity.*` |
| Caller          | trusted server code; no session; `authorize` not consulted        | session + `authorize` policy                               |
| Scope           | `scopeId` in the body (`crmTrustedAccess`)                        | resolved from the session                                  |
| Writes          | `crmActivity` (timeline entry, immutable)                         | `crmActivityRecord` (editable)                             |
| Subjects        | exactly one contact, company or deal                              | optional, independent links                                |
| Subject deleted | entry removed                                                     | record kept, link cleared                                  |
| Event           | `activity.tracked { activity }`                                   | `activity.created` / `updated` / `deleted`                 |

Rules:

- Registered with `activities: true`. The subject's module must be enabled.
- **Scope:** optional in single-scope mode (only `"default"` is accepted),
  required with a scope resolver: `400 INVALID_SCOPE`. Headers are ignored.
- **Subject:** must exist in the scope: otherwise `400 INVALID_REFERENCE`,
  the same error for a missing id, an id of another scope or type, and a
  disabled module. Checked again inside the write's transaction.
- **`type`:** `activityTypeSchema` (1–100 characters,
  `[a-zA-Z0-9][a-zA-Z0-9_.:-]*`), not starting with `crm.`.
- **`properties`:** a plain object of JSON values, at most 16 KiB as UTF-8
  JSON and 10 levels deep (`CRM_TRACK_PROPERTIES_LIMITS`). `undefined`,
  `Date`, `NaN`, `bigint`, class instances, cycles, symbol keys and
  `__proto__` keys are rejected, so the stored value always equals the
  input. A detached copy is stored. Omitted → `{}`.
- **`actorUserId`:** must be an existing user (`400 INVALID_REFERENCE`). It
  is attribution: scope membership is not checked (ADR 0026). Deleting the
  user clears it.
- Invalid input → `400 VALIDATION_ERROR`; nothing is written and no event
  fires.
- Every call stores one entry and emits one `activity.tracked`, after the
  transaction commits. There is no deduplication.

Typed properties: augment `CrmActivityTypeRegistry` and check inputs with
`TrackActivityInput<T>`:

```ts
declare module "@gosiedigital/better-auth-crm" {
  interface CrmActivityTypeRegistry {
    invoice_paid: { invoiceId: string; amount: number };
  }
}

const input = {
  companyId,
  type: "invoice_paid",
  properties: { invoiceId: "inv_1", amount: 49 },
} satisfies TrackActivityInput<"invoice_paid">;
await auth.api.crmTrackActivity({ body: input });
```

Tracked entries are read back with `crmListTimeline` ([Timeline](#timeline)).

## Timeline

The timeline (`crmActivity`) is a record's history: every contact, company
and deal write records immutable entries such as `crm.contact.created`,
`crm.contact.updated`, `crm.deal.won` or `crm.lifecycle.stage_changed`
(`CRM_ACTIVITY_TYPES`, typed `properties` in `CrmBuiltInActivityProperties`),
and trusted server code adds application events with
[`crmTrackActivity`](#server-only-tracking-crmtrackactivity). Each entry
belongs to exactly one contact, company or deal and is removed with it. Built-in entries carry ids, stage ids
and field names, never field values. Design: [ADR 0029](../adr/0029-timeline-read-api.md).

| Key               | Route                    | Input                                                                        | Authorization                         |
| ----------------- | ------------------------ | ---------------------------------------------------------------------------- | ------------------------------------- |
| `crmListTimeline` | `GET /crm/timeline/list` | `{ contactId \| companyId \| dealId (exactly one), type?, limit?, cursor? }` | `<entity>:read` on the subject record |

Returns `CrmPage<CrmActivity>`: `{ items, nextCursor }`, newest first.

```ts
// A deal's history, newest first
const page = await auth.api.crmListTimeline({ query: { dealId: deal.id, limit: 20 }, headers });
for (const entry of page.items) {
  console.log(entry.occurredAt, entry.type, entry.properties, entry.actorUserId);
}

// Only stage changes of a contact, on the client
await authClient.crm.timeline.list({
  query: { contactId: contact.id, type: "crm.lifecycle.stage_changed" },
});
```

| Field                                | Notes                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| `id`, `scopeId`                      | the entry and its subject's scope                                                     |
| `contactId` / `companyId` / `dealId` | exactly one is set: the subject; the other columns are `null` or absent               |
| `type`                               | `crm.*` for built-in entries; application-defined types written by `crmTrackActivity` |
| `properties`                         | JSON object or `null`; typed per built-in type in `CrmBuiltInActivityProperties`      |
| `occurredAt`                         | when it happened; the sort field                                                      |
| `actorUserId`                        | Better Auth user who caused it; `null` when unknown or the user was deleted           |
| `createdAt`                          | when the entry was stored                                                             |

- **Subject.** Exactly one of `contactId`, `companyId`, `dealId`; none or
  several is `400 VALIDATION_ERROR`.
- **Authorization.** `contact:read`, `company:read` or `deal:read` on the
  subject, checked against the stored record exactly as `crmGet<Entity>`
  does. Missing, other-scope and denied subjects, and subjects of a disabled
  module, are all `404 CONTACT_NOT_FOUND` / `COMPANY_NOT_FOUND` /
  `DEAL_NOT_FOUND`. No other action is consulted: `<entity>:list` alone does
  not grant a timeline, and a reader of the record sees its whole timeline.
- **Isolation.** Entries are read with `scopeId = scope AND <subject>Id = id`
  and re-checked, so entries of other records or scopes never appear. A
  deal's entries (for example `crm.deal.contact_linked`) are on the deal's
  timeline, not on the linked contact's.
- **Filter.** `type` is an equality filter; built-in (`crm.`) and
  application-defined types are both accepted.
- **Ordering and pagination.** `occurredAt` descending, with the shared
  opaque cursor (`limit` 1–100, default 25;
  [crm-api-foundation.md](crm-api-foundation.md#5-pagination)). One write
  often records several entries in the same millisecond, so ties are
  routine: entries with the same `occurredAt` are ordered by `id`, and
  walking the pages returns every entry exactly once.
- **Limitation.** The policy cannot restrict a record's timeline separately
  from the record (ADR 0029); to be revisited with the post-0.1
  access-control work.

## Limits

- **Erasure.** `crmDeleteContact` keeps the activities linked to the
  contact and clears only the link, so free text that mentions the person
  (title, description) remains. `crmEraseContact` (server-only) by default
  (`activityRecords: "erase"`) deletes the records whose only subject is
  the contact, and keeps those also linked to a company or deal with their
  title replaced by `[erased]`, their description cleared and the contact
  link removed. With `"keep"` it behaves like `crmDeleteContact`.
  Activities that name the person but are not linked to
  them are never touched. See [contacts.md](contacts.md#completing-an-erasure-crmerasecontact-server-only)
  and the [erasure guide](../guides/erasure.md).

- One contact, one company and one deal per activity. Several contacts per
  meeting would need a join table (ADR 0023, alternatives).
- No recurring tasks, reminders, calendar or email sync.
- Edits other than status are last-write-wins.
- On Better Auth 1.6's MySQL adapter (untested), two concurrent changes to
  the _same_ status may both succeed (see [deals.md](deals.md#api)).
- Stored dates (`occurredAt`, `dueAt`, and `occurredAt` of tracked entries)
  must lie between 1970-01-02 and 2038-01-18 (UTC), the range MySQL's
  `timestamp` columns can hold; others are rejected with `400`. Filters are
  not limited ([compatibility › MySQL](better-auth-compatibility.md#mysql)).
- Tested on SQLite (foreign keys enforced) and the memory adapter, and in CI
  on PostgreSQL 16, MySQL 8.4 and MongoDB 7.
