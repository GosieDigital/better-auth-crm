---
"better-auth-crm": minor
---

Activities API (ADR 0023): calls, meetings, emails and tasks.

- New model `crmActivityRecord` in the `activities` module (run your Better
  Auth migration). The `crmActivity` timeline is unchanged.
- New HTTP endpoints with `activities: true` (session + scope + `authorize`,
  also on `auth.api` and `authClient.crm.activity.*`): `crmCreateActivity`,
  `crmGetActivity`, `crmListActivities` (filters: type, status, owner,
  contact, company, deal, occurred/due date ranges; sort by `createdAt` or
  `occurredAt`; cursor pagination), `crmUpdateActivity`, `crmDeleteActivity`.
  They appear in `auth.api`'s type with a literal `activities: true`; on the
  client use `crmClient<M, { activities: true }>()`.
- Types `call`, `meeting`, `email`, `task` (`CRM_ACTIVITY_RECORD_TYPES`).
  Tasks have `status` (`open` / `completed` / `cancelled`,
  `CRM_TASK_STATUSES`) and `dueAt`; `completedAt` is set by the server when a
  task is completed and cleared when it is reopened or cancelled. Status and
  due date on other types are `400 TASK_ONLY_FIELD`; a status change that
  lost a race is `409 STATUS_CONFLICT`.
- Optional links to a contact, company and deal (each needs read access to
  the linked record of the same scope). Deleting a linked contact, company or
  deal **keeps** the activity and clears only that link; deleting a user
  clears `ownerUserId`. Activity titles and descriptions therefore outlive
  the contact they were about: to erase a person's data, delete or edit their
  activities (`crmListActivities({ contactId })`) before deleting the contact.
- `activity` actions are now `read`, `list`, `create`, `update`, `delete` and
  `assign`. `CrmEntityType` / `CrmEntityRef["type"]` include `"activity"`:
  policies that switch exhaustively over entity types must handle it.
- New error codes `ACTIVITY_NOT_FOUND`, `TASK_ONLY_FIELD`, `STATUS_CONFLICT`;
  new events `activity.created`, `activity.updated`, `activity.deleted`; new
  types `CrmActivityRecord`, `CrmActivityRecordType`, `CrmTaskStatus`,
  `CreateActivityInput`, `UpdateActivityInput`, `ListActivitiesInput`.
- Fix: the Better Auth user-deletion cleanup now runs whenever any CRM field
  references users. Previously a configuration without contacts and companies
  (deals only) left `crmDeal.ownerUserId` dangling on adapters without
  foreign keys.
