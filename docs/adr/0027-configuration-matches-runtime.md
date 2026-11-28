# 0027. Configuration matches runtime: settings that cannot take effect fail at `crm()`

- **Status:** Accepted
- **Date:** 2026-11-28

## Context

[ADR 0007](0007-modular-architecture.md) promises that "the API never
pretends a capability exists": enabling a planned module throws. An audit of
module toggles, scope configuration and runtime behaviour (finding F5) found
three places where the configuration still claimed more than runs:

1. **`lifecycle.recordTransitions`** writes `crm.lifecycle.stage_changed`
   timeline entries, which live in the activities module. An explicit `true`
   without `activities: true` was accepted and recorded nothing. The
   configuration example in `lifecycle.md` did exactly that.
2. **Event handlers.** `CrmEventMap` declared `note.created` and
   `activity.tracked`, which no code emits (contrary to the module
   conventions: events are added with the code that emits them). Handlers for
   them, for misspelled event names, and for events of disabled modules
   (`"deal.won"` without `deals: true`) were accepted and never called.
3. **Notes** are an `available` module that only contributes the `crmNote`
   table: no endpoints, service or events yet. The README said so; the
   option's documentation and the setup examples did not.

Scope resolution, authorization, endpoint registration and schema composition
were checked and agree with the module toggles: a disabled module adds no
table, endpoint or relation, links to disabled modules are rejected, the
timeline is written only with activities, and trusted (server-only) access has
no public endpoint yet.

## Decision

- A setting that depends on a disabled module fails at `crm()` with
  `CrmConfigurationError`. `lifecycle.recordTransitions: true` requires
  `activities: true`. Omitting it keeps the default (`true` with activities,
  nothing to record without), so existing configurations that do not set it
  are unaffected.
- `CrmEventMap` contains only emitted events. `note.created` and
  `activity.tracked` are removed and return with the notes API and
  `crmTrackActivity`.
- `CRM_EVENT_SOURCES` declares, for every event, what must be configured for
  it to be emitted: the modules that must be enabled; for
  `lifecycle.stageChanged`, at least one lifecycle model (every model governs
  an enabled entity whose records emit the event when created); for
  `deal.won` / `deal.lost`, a deal pipeline with a stage of that `outcome`
  (deal status comes only from stage outcomes). It is typed as a record over
  every event name, so a new event cannot be added without declaring its
  source. `crm()` rejects unknown event names, non-function handlers, and
  handlers whose event cannot fire under the configuration. `undefined`
  entries and `events: null` mean "no handler", as before.
- Validation stops at "can this event fire at all". It does not check which
  entity a `lifecycle.stageChanged` handler cares about: the payload is
  discriminated by `model`, and filtering is the handler's job.
- **Notes stay `available` as a schema-only module** for now. Their option
  documentation, the getting-started guide, the API design setup and the
  example say so explicitly. Making them `planned` until the API exists
  would follow ADR 0007 literally, but it removes the `crmNote` table from
  existing configurations and breaks `notes: true` everywhere. That is a
  product decision, left open below.

## Alternatives considered

- **Log a warning instead of throwing.** Non-breaking, but warnings are easy
  to miss and the project's configuration errors already fail fast (planned
  modules, lifecycle models of disabled entities, deals without pipelines).
- **Encode the rules in types only.** The `events` option is typed by
  lifecycle models, not by module toggles, and JavaScript callers get no type
  checks. Runtime validation covers both; the removed event names are also
  type errors now.
- **Keep the reserved events.** They document intent, but a typed handler
  slot that can never fire is the exact mismatch this ADR removes. The
  intent is kept in `api-design.md` and the README status table.

## Consequences

- Configurations that set `recordTransitions: true` without activities, or
  register handlers that could never run, now fail at startup with a message
  naming the missing module. The package is unpublished (`0.0.0`); the
  changeset calls the change out.
- ~~Open question: make `notes` `planned` until the notes API lands (breaking:
  `notes: true` throws, no `crmNote` table), or keep schema-only. Decide
  before 0.1.~~ Resolved by [ADR 0030](0030-notes-api.md): the notes API
  ships and `notes` stays `available`; `note.created`, `note.updated` and
  `note.deleted` are emitted and declared in `CRM_EVENT_SOURCES`.
- Follow-up when notes or tracking are implemented: add their events to
  `CrmEventMap` and `CRM_EVENT_SOURCES` in the same change; the integration
  test that drives every endpoint fails if an accepted event is never emitted.
