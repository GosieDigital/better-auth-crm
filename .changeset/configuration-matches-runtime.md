---
"better-auth-crm": minor
---

Configuration now fails at `crm()` when a setting cannot take effect (audit F5, ADR 0027).

**Breaking (configuration validation):**

- `lifecycle.recordTransitions: true` without `activities: true` throws
  `CrmConfigurationError`. Stage changes are timeline entries, which the
  activities module stores; before, the setting was silently ignored.
  Omitting the option is unchanged. Fix: enable `activities` or remove the
  option.
- `events` handlers are validated: an unknown event name, a handler that is
  not a function, or an event whose module is disabled (for example
  `"deal.won"` without `deals: true`, `"deal.contactLinked"` without
  contacts, `"lifecycle.stageChanged"` without lifecycle models,
  `"deal.won"` / `"deal.lost"` when no deal pipeline has a stage with that
  `outcome`) throws instead of registering a handler that never runs.
  `undefined` entries and `events: null` are still accepted as "no handler".
- The never-emitted events `note.created` and `activity.tracked` are removed
  from `CrmEventMap`. They return with the notes API and `crmTrackActivity`.

Every event in `CrmEventMap` is now covered by a test that drives the
endpoints and checks it is emitted.

Docs: `notes: true` is documented as schema only (the `crmNote` table, no API
yet); the lifecycle configuration example enables activities.
