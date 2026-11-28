# 0029. Timeline read API: one list endpoint per subject, authorized by the subject's read action

- **Status:** Accepted
- **Date:** 2026-11-28

## Context

Every contact, company and deal write records immutable entries in
`crmActivity` through `recordActivity` (ADR 0023): `crm.contact.updated`,
`crm.deal.won`, `crm.lifecycle.stage_changed`, … Until now no endpoint read
them back, so the timeline was write-only
([MVP completion plan](../roadmap/mvp-completion-plan.md), B-01).

Constraints from the existing design:

- Each entry has exactly one subject (`contactId`, `companyId` or `dealId`),
  is confined to its subject's scope, and is removed with the subject.
- Built-in entries hold ids, stage ids and field names, never field values.
- `crmActivity` already has `(subject, occurredAt)` indexes per enabled
  subject module, so "one record's history, newest first" needs no schema
  change.
- Every list endpoint shares `CrmPage`, `paginationSchema` and `findCrmPage`
  (crm-api-foundation.md §5).

## Decision

1. **One endpoint, `crmListTimeline` (`GET /crm/timeline/list`).** Query:
   exactly one of `contactId`, `companyId`, `dealId`, plus `type?`, `limit?`,
   `cursor?`. Returns `CrmPage<CrmActivity>` sorted by `occurredAt`
   descending. Client: `authClient.crm.timeline.list`. Registered with
   `activities: true`, the module that owns the table.
2. **Authorization is `<entity>:read` on the subject** (roadmap decision
   D2). The timeline is part of the record's history. The subject is loaded
   with `findCrmRecord`, so a missing, other-scope, denied or
   module-disabled subject is `404 <ENTITY>_NOT_FOUND`, exactly as
   `crmGet<Entity>`. No new statement and no list grant: the query is always
   confined to one readable record.
3. **Entries are read with `scopeId = scope AND <subject>Id = id`**, plus the
   optional `type` equality filter, all AND-ed by `crmListWhere`. The result
   is re-checked against scope and subject.
4. **Pagination is the shared `findCrmPage`.** The timeline has no
   pagination code of its own; it inherits the ordering guarantees of every
   other CRM list, including the keyset pagination of roadmap B-04
   (`(occurredAt, id)` order, each entry exactly once).
5. **`type` accepts built-in (`crm.`) and application-defined types**
   (same character rules as activity types; the reserved prefix is allowed
   for reading).

## Alternatives considered

- **Entity-specific endpoints** (`crmListContactTimeline`, …, under
  `/crm/contact/timeline`). Three endpoints with identical behavior, and one
  more for every future subject type. The existing API already addresses a
  record's related items by query field (`crmListActivities({ dealId })`,
  `crmListDealContacts({ dealId })`), so a single endpoint with a subject
  field fits better.
- **`{ entityType, entityId }`**, as tags use. Tags need it because they
  attach to four record types including activity records. The timeline's
  subjects are exactly its three columns, and naming the column keeps the
  query identical to `crmListActivities`.
- **Extending `crmListActivities`.** It reads a different table
  (`crmActivityRecord`) with different fields and authorization
  (`activity:list`).
- **A `timeline:read` statement or `activity:list`.** Either would let a
  policy grant a record's history without the record, or require a new
  permission for every existing role. Deferred: the policy cannot tell a
  timeline read from a record read today (see Consequences).
- **A validation error for a subject of a disabled module.** The roadmap
  suggested it. `crmListRecordTags` and every get endpoint already answer
  `404 <ENTITY>_NOT_FOUND` for records of a disabled module, so the timeline
  does the same and needs no new error code.

## Consequences

- The timeline is readable over HTTP, `auth.api` and the client; server-only
  tracking (`crmTrackActivity`, ADR 0028) is read back through it.
- Whoever may read a record may read its whole timeline, including the
  application `properties` that `crmTrackActivity` attaches. A policy cannot
  restrict the timeline separately from the record. Revisit with the
  post-0.1 access-control work if that distinction is needed.
- A timeline read asks the policy exactly one question (`<entity>:read`),
  so there is no per-entry check: entries are not records with their own
  owners.
- Entries with identical `occurredAt` are routine (one update can write
  several entries in the same millisecond). The keyset pagination of B-04
  orders them by `id`, so each is returned exactly once
  (crm-api-foundation.md §5).
