# Extensibility strategy

The MVP must stay small. The architecture must still let the following grow
without rewrites: webhooks, automations, segmentation, custom fields and
external integrations.

## Extension points

| Extension point           | Status     | Mechanism                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **New modules**           | ✅         | `CrmModuleDefinition` + static registry ([module conventions](module-conventions.md))                                                                                                                                                                                                                             |
| **Typed domain events**   | ✅         | `CrmEventMap<M>` + `events` option; handlers get `(payload, meta)`. Every emitted event is listed under [Domain events](#domain-events). The map holds only emitted events; `crm()` rejects a handler whose event cannot fire under the configuration ([ADR 0027](../adr/0027-configuration-matches-runtime.md)). |
| **Webhooks**              | ✅         | `webhooks: true`: signed, retried HTTP delivery of the same events through a transactional outbox ([webhooks.md](webhooks.md), ADR 0034)                                                                                                                                                                          |
| **Lifecycle models**      | ✅         | `lifecycle.models` ([lifecycle.md](lifecycle.md)). New entity kinds go through the reserved `entity` field.                                                                                                                                                                                                       |
| **Custom activity types** | ✅ types   | Open strings outside the reserved `crm.` prefix, typed by augmenting `CrmActivityTypeRegistry`.                                                                                                                                                                                                                   |
| **Schema customization**  | ✅         | `schema` option (Better Auth `mergeSchema` convention)                                                                                                                                                                                                                                                            |
| **Authorization policy**  | 🧱         | `authorize` option + `crmStatements` / `crmAccessControl`                                                                                                                                                                                                                                                         |
| **Lifecycle hooks**       | ✅         | `hooks` option: typed `before*` / `after*` hooks for create, update and delete of every CRM resource ([guide](../guides/hooks.md), ADR 0035)                                                                                                                                                                      |
| **Better Auth hooks**     | ✅ partial | `databaseHooks` returned from `init`: `user.delete.after` clears contact references. Contact provisioning on user creation stays an application hook.                                                                                                                                                             |
| **Custom attributes**     | ✅         | `customAttributes: true`: runtime-defined, typed fields on contacts, companies and deals; emits `attribute.created/updated/deleted` ([custom-attributes.md](custom-attributes.md), ADR 0033)                                                                                                                      |
| **Segments**              | ✅         | `segments: true`: saved [query model](query.md) filters, members computed on every read; emits `segment.created/updated/deleted` ([segments.md](segments.md), ADR 0033)                                                                                                                                           |

## Domain events

Every event below is emitted by the CRM when its module is enabled.
In-process `events` handlers can subscribe to each one, and so can
[webhooks](webhooks.md). No other events exist: the map holds only events the
code emits, and `crm()` rejects a handler (and the API rejects a webhook) for
an event the configuration can never emit.

| Event                                         | Module (condition)                           | Payload                                                                                                                |
| --------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `contact.created` / `updated` / `deleted`     | contacts                                     | `{ contact }` / `{ contact, changes }` / `{ contactId, scopeId }`                                                      |
| `contact.linked` / `contact.unlinked`         | contacts                                     | `{ contact, userId }`                                                                                                  |
| `company.created` / `updated` / `deleted`     | companies                                    | `{ company }` / `{ company, changes }` / `{ companyId, scopeId }`                                                      |
| `deal.created` / `updated` / `deleted`        | deals                                        | `{ deal }` / `{ deal, changes }` / `{ dealId, scopeId }`                                                               |
| `deal.won` / `deal.lost`                      | deals, with a stage of that outcome          | `{ deal }`                                                                                                             |
| `deal.contactLinked` / `deal.contactUnlinked` | deals + contacts                             | `{ dealId, contactId }`                                                                                                |
| `lifecycle.stageChanged`                      | any lifecycle model                          | `{ model, entity, recordId, from, to }` (`from` is `null` on create)                                                   |
| `activity.created` / `updated` / `deleted`    | activities                                   | `{ activity }` / `{ activity, changes }` / `{ activityId, scopeId }`                                                   |
| `activity.tracked`                            | activities (`trackCrmActivity`, server only) | `{ activity }`                                                                                                         |
| `note.created` / `updated` / `deleted`        | notes                                        | `{ note }` / `{ note, changes }` / `{ noteId, scopeId }`                                                               |
| `tag.created` / `updated` / `deleted`         | tags                                         | `{ tag }` / `{ tag, changes }` / `{ tagId, scopeId }`                                                                  |
| `tag.assigned` / `tag.unassigned`             | tags                                         | `{ tag, entityType, entityId }`                                                                                        |
| `attribute.created` / `updated` / `deleted`   | customAttributes                             | `{ attribute }` / `{ attribute, changes }` / `{ attributeId, scopeId }` ([custom-attributes.md](custom-attributes.md)) |
| `segment.created` / `updated` / `deleted`     | segments                                     | `{ segment }` / `{ segment, changes }` / `{ segmentId, scopeId }` ([segments.md](segments.md))                         |

`src/core/events.ts` (`CrmEventMap`, `CRM_EVENT_SOURCES`) is the source of
truth for exact payload types.

### Event metadata

Since 0.1.3, every emitted event has metadata, passed to handlers as an
optional second argument. One-argument handlers keep working unchanged.

```ts
crm({
  events: {
    "deal.won": async ({ deal }, meta) => {
      // meta: { id: "evt_…", event: "deal.won", version: 1, createdAt: Date, scopeId }
      await analytics.track({ id: meta.id, deal: deal.id, at: meta.createdAt });
    },
  },
});
```

- `id`: a stable, unique id (`evt_` + 32 hex characters). A webhook delivery
  of the same event carries the same id (`X-CRM-Event-Id`). Use it to
  deduplicate.
- `version`: the payload schema version (`CRM_EVENT_VERSION`, currently 1).
- `createdAt`: when the change happened, set inside the write's transaction.
- `scopeId`: the CRM scope of the change.

`CrmEventEnvelope` is the serialized form sent to webhooks:
`{ id, type, version, createdAt, scopeId, data }`, with dates as ISO strings.
`serializeCrmEventPayload` is the strict serializer used for it.

## Events as the integration backbone

Webhooks, automations and integrations are all **consumers of domain
events**:

1. **In-process handlers** (since 0.1.0). They run once, after the write has
   committed, in the order the events were recorded. A handler failure never
   fails the write; it is reported to Better Auth's logger (`error` level),
   with the event id but without the payload. They are not retried and do not
   survive a crash. Use them for cache invalidation, metrics and similar
   work.
2. **Webhooks** (since 0.1.3, [webhooks.md](webhooks.md)). Events are written
   to an outbox table (`crmOutbox`) in the same adapter transaction as the
   change, and delivered by a dispatcher your application schedules. Delivery
   is durable, signed, retried and at least once, with no message broker.
   Use webhooks for anything that must not be lost.
3. **Later (automations):** declarative rules that subscribe to event names,
   as a separate module built on the same map and outbox.

Event payloads must stay serializable, so they can be stored in the outbox
unchanged. A payload that cannot be serialized faithfully fails the write
while webhooks are enabled.

## Lifecycle hooks

Since 0.1.3, `crm({ hooks })` runs application code as part of the create,
update and delete operations of contacts, companies, deals, activities,
notes, tags, custom attribute definitions and segments, and of the
operations that are not one: deal stage moves, contact ↔ user and deal ↔
contact links, tag assignments and server-side activity tracking.
[ADR 0035](../adr/0035-lifecycle-hooks.md) records the decision, and the
[hooks guide](../guides/hooks.md) shows usage.

- **`before*` hooks** run after authorization and record loading, before the
  write transaction. They can reject the operation by throwing, and nothing
  is written. `beforeCreate` and `beforeUpdate` can also return a
  replacement input, which is validated again with the endpoint's schema and
  passes every service check.
- **Concurrent writes** between a `before*` hook and the write of an
  existing record are detected with an optimistic check on the record's
  `version` ([ADR 0037](../adr/0037-record-version-counter.md)) and
  answered with `409 RECORD_CONFLICT`
  ([details and limits](../guides/hooks.md#6-transactions-and-after-commit)).
- **`after*` hooks** run after the commit and before the in-process `events`
  handlers. Failures are logged and never fail the request.
- **Hooks are not events.** They record no events of their own. The events
  and webhooks of an operation are those of its final write.

Hooks, events and webhooks have separate roles (examples in the
[integration guide](../guides/integration.md)):

| Mechanism | Role                                                       | Delivery                               |
| --------- | ---------------------------------------------------------- | -------------------------------------- |
| `hooks`   | Veto (or rewrite) input; react in-process to one operation | In the request, once                   |
| `events`  | React in-process to any domain event                       | After commit, once, not retried        |
| Webhooks  | Notify other systems                                       | Outbox, signed, retried, at least once |

What remains outside hooks:

- **Operations without hooks:** cascaded deletes and the cleanup of user
  references when a Better Auth user is deleted. They emit domain events
  where they change CRM data; react to those.
- **Better Auth `databaseHooks` are not triggered by CRM writes.** The CRM
  writes through the adapter directly. Its only database hook is
  `user.delete.after`, which clears references to a deleted user.
- **Better Auth `hooks.before`** on CRM paths still works for checks at the
  request level.

## What is intentionally not extensible yet

- No plugin-of-the-plugin system (third-party CRM modules). The module contract
  is internal until it stabilizes.
- No runtime registration. Modules are a static list, so the schema is
  deterministic for migrations.
