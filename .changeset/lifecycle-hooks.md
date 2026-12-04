---
"@gosiedigital/better-auth-crm": patch
---

**Lifecycle hooks.** A new, optional `hooks` option of `crm()` runs application code in the create, update and delete operations of contacts, companies, deals, activities, notes, tags, custom attribute definitions and segments. Upgrading is backward compatible: without `hooks`, nothing changes, and no migration is needed.

- **Six hooks per resource:** `beforeCreate`, `afterCreate`, `beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`. Each is a function or an array of functions, run in order and awaited.
- **`before*` hooks** run after authorization and before the write transaction.
  - A throw rejects the operation, and nothing is written. A thrown `APIError` reaches the caller unchanged.
  - `beforeCreate` / `beforeUpdate` may return a replacement input. It is validated again with the endpoint's schema and goes through every normal check, authorization included. An invalid replacement fails with the new error code `500 INVALID_HOOK_RESULT`.
- **`after*` hooks** run after the commit and before `events` handlers. A failing after hook is logged (`[crm] the "<resource>.<hook>" hook threw`) and never fails the request. After hooks do not run when the write fails or rolls back.
- **Hooks receive frozen copies** of the input, the record (`previous` and `changes` for updates) and `ctx` (`{ resource, operation, scopeId, userId }`), with types inferred from the configuration, lifecycle stages included.
- **Not hooked:** deal stage moves, links, tag assignments, `trackCrmActivity` and cascaded deletes. These still emit their domain events.
- **New exports:**
  - Values: `CRM_HOOK_RESOURCES`, `CRM_HOOK_NAMES`.
  - Types: `CrmHooks`, `CrmResourceHooks`, `CrmHookContext`, `CrmHookResource`, `CrmHookName`, `CrmHookOperation`, `CrmHookList`, `CrmDeepReadonly`.
- Guide: `docs/guides/hooks.md`. Decision: ADR 0035.
