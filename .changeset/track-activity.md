---
"better-auth-crm": minor
---

Server-side activity tracking: `auth.api.crmTrackActivity` (ADR 0028).

- New **server-only** endpoint with `activities: true`. It records an
  application event (`feature_used`, `billing.invoice_paid`, …) as a timeline
  entry (`crmActivity`) of exactly one contact, company or deal, through the
  same write path as the CRM's own entries. It has no HTTP route and no
  client method, needs no session and does not consult `authorize`: call it
  only from trusted server code.
- Body: `{ scopeId?, contactId | companyId | dealId, type, properties?, occurredAt?, actorUserId? }`.
  `scopeId` is required with a scope resolver (`400 INVALID_SCOPE`); the
  subject must exist in that scope and its module must be enabled, and the
  actor must be an existing user (`400 INVALID_REFERENCE`). `type` must not
  start with `crm.`; `properties` is a plain JSON object of at most 16 KiB
  and 10 levels (`CRM_TRACK_PROPERTIES_LIMITS`). Invalid input is
  `400 VALIDATION_ERROR`. Returns the stored `CrmActivity`.
- New event `activity.tracked { activity }`, emitted once per tracked entry
  after the write commits (accepted by `crm()` only with `activities: true`).
- New type `TrackActivityInput<T>`: typed `properties` per registered type
  (`CrmActivityTypeRegistry`) for `satisfies` checks.
- No schema change and no migration.
