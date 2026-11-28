---
"better-auth-crm": minor
---

Timeline read API (ADR 0029): `crmListTimeline` (`GET /crm/timeline/list`)
returns the timeline entries (`crmActivity`) of one contact, company or deal,
newest first.

- Query: exactly one of `contactId`, `companyId`, `dealId`, plus an optional
  `type` filter (built-in `crm.*` or application-defined) and the shared
  `limit` / `cursor` pagination. Returns `CrmPage<CrmActivity>`.
- Authorized with `<entity>:read` on the subject record, as `crmGet<Entity>`.
  Missing, other-scope, denied and module-disabled subjects are
  `404 <ENTITY>_NOT_FOUND`. No new permission statement.
- Registered with `activities: true`: on `auth.api` (in its type with a
  literal `activities: true`) and on the client as `authClient.crm.timeline.list`
  with `crmClient<M, { activities: true }>()`.
- New type `ListTimelineInput`. No schema change.
