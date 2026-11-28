# 0028. Server-only activity tracking (`crmTrackActivity`)

- **Status:** Accepted
- **Date:** 2026-11-28
- **Refines:** [0009](0009-mvp-scope.md) ("activities, including server-only
  tracking"), [0023](0023-activities-api.md) (timeline vs. activity records),
  [0026](0026-scope-membership-of-user-references.md) (attribution),
  [0027](0027-configuration-matches-runtime.md) (`activity.tracked` returns
  with its emitter)

## Context

The CRM writes **timeline entries** (`crmActivity`) for its own changes
(`crm.contact.created`, `crm.deal.won`, …) through `recordActivity`. ADR 0009
puts server-only tracking in the MVP: application backends need to record
their own events (`feature_used`, `billing.invoice_paid`) on a contact's,
company's or deal's timeline. The MVP roadmap (B-02) and
[api-design.md](../api/api-design.md) sketched the shape:
`{ scopeId, contactId | companyId | dealId, type, properties, occurredAt? }`.

Everything needed already existed but had no caller:
`crmTrustedAccess`, `SERVER_ONLY_METADATA`, `RESERVED_ACTIVITY_PREFIX`,
`activityTypeSchema` and `CrmActivityTypeRegistry`.

The timeline **read** API (B-01) is a separate change. Tracking does not
depend on it: both use the existing `crmActivity` model.

## Decision

1. **A server-only endpoint, no HTTP route.** `auth.api.crmTrackActivity` is a
   path-less `createAuthEndpoint` with `SERVER_ONLY_METADATA`. It has no
   route under `auth.handler` (404 on any `/crm/…/track` path) and no client
   method: Better Auth's client inference drops `SERVER_ONLY` endpoints. It
   is registered exactly when `activities: true`, like the other activity
   endpoints.
2. **Trusted caller, explicit scope.** The endpoint uses `crmTrustedAccess`:
   the `authorize` policy is **not** consulted and no session is needed.
   `scopeId` is optional in single-scope mode (it must then be `"default"`)
   and required with a scope resolver (`400 INVALID_SCOPE`). Request headers
   are never a scope source. No new `CrmAction` is added: trusted code is
   authorized by being server code.
3. **One model, one write path.** A tracked entry is a `crmActivity` row
   written by `recordActivity`, the same function the contact, company and
   deal services use. `recordActivity` now returns the stored row (or `null`
   when the activities module is disabled); existing callers ignore it. There
   is no new table, column or index. Tracked entries are removed with their
   subject, like every timeline entry.
4. **Input** (`trackActivityInputSchema`, unknown keys stripped):

   | Field                                | Rule                                                                                                                                                                                                            |
   | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `contactId` / `companyId` / `dealId` | **exactly one** (a timeline entry has exactly one subject)                                                                                                                                                      |
   | `type`                               | `activityTypeSchema`: 1–100 chars, `[a-zA-Z0-9][a-zA-Z0-9_.:-]*`, not starting with `crm.`                                                                                                                      |
   | `properties`                         | optional plain object of JSON values (strings, finite numbers, booleans, `null`, arrays, plain objects), ≤ 16 KiB as UTF-8 JSON, ≤ 10 levels deep (`CRM_TRACK_PROPERTIES_LIMITS`). Stored as `{}` when omitted. |
   | `occurredAt`                         | optional `Date` or ISO 8601 date-time; default now                                                                                                                                                              |
   | `actorUserId`                        | optional Better Auth user id                                                                                                                                                                                    |
   | `scopeId`                            | see 2.                                                                                                                                                                                                          |

   Values that `JSON.stringify` would drop or change (`undefined`, `Date`,
   `NaN`, `bigint`, class instances, cycles, symbol keys) and `__proto__`
   keys (dropped or turned into prototypes by object copies) are rejected
   rather than stored differently from what was sent. The validated object
   is stored as a detached JSON copy. Schema failures are
   `400 VALIDATION_ERROR`.
5. **References.**
   - The subject must exist **in the scope** and its module must be enabled;
     otherwise `400 INVALID_REFERENCE` (one error for missing, other-scope,
     wrong-type and disabled-module ids). It is checked before the write and
     re-checked inside the write's transaction (ADR 0021).
   - `actorUserId` must be an existing user (`400 INVALID_REFERENCE`), also
     re-checked in the transaction. It is **attribution**, so scope
     membership is not checked (ADR 0026, decision 5). It is cleared when the
     user is deleted (existing `set null` + cleanup hook).
6. **Event.** `activity.tracked { activity }` returns to `CrmEventMap`, with
   source `["activities"]` in `CRM_EVENT_SOURCES`. It fires once per stored
   entry, after the transaction committed, never for a rejected call, and
   never for the CRM's own `crm.` entries. A failing handler does not fail or
   undo the write (as for every CRM event).
7. **Result.** The stored `CrmActivity` row.
8. **Typing.** `properties` on `auth.api.crmTrackActivity` are
   `Record<string, unknown>`: Better Auth endpoint inputs are not generic.
   `TrackActivityInput<T>` applies `CrmActivityTypeRegistry` and exactly one
   subject; applications check literal inputs with
   `satisfies TrackActivityInput<"invoice_paid">`.

## Alternatives considered

| Option                                                        | Verdict                                                                                                               |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| An HTTP endpoint with a `timeline:track` action               | Rejected for the MVP: clients would write arbitrary history about records. Can be added later with its own action.    |
| Write `crmActivityRecord` rows (calls, meetings, …)           | Rejected: activity records are user-managed and typed (ADR 0023). Application events belong on the timeline.          |
| Several subjects per call (fan-out to contact + company + …)  | Rejected: a timeline entry has one subject. Callers make one call per subject.                                        |
| Batch variant                                                 | Deferred (api-design question 2).                                                                                     |
| Idempotency keys / deduplication                              | Deferred: every call stores one entry. Retries can duplicate.                                                         |
| Check `actorUserId` scope membership (`isUserInScope`)        | Deferred: would widen `CrmUserReferenceKind`, a public contract. Attribution is not checked anywhere else (ADR 0026). |
| Generic endpoint typing `properties` per `type` on `auth.api` | Not possible with Better Auth endpoint types; `TrackActivityInput<T>` instead.                                        |

## Consequences

- Application events land on the same timeline as CRM changes and will be
  returned by the timeline read API without changes to either.
- Trusted code can write timeline entries for any record of any scope it
  names. That is the server-only contract; it must not be wrapped in an
  unauthenticated HTTP route by applications.
- `recordActivity` returns the row; no behavior change for existing callers.
- **Post-0.1.0 security review:** the trusted boundary (no policy, any scope),
  the unchecked actor membership, the 16 KiB / depth-10 bounds, and the
  absence of rate limits and idempotency should be revisited with the
  security campaign and Better Auth Access Control integration.
