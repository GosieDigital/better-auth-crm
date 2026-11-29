# Extensibility strategy

The MVP must stay small. The architecture must still let the following grow
without rewrites: webhooks, automations, segmentation, custom fields and
external integrations.

## Extension points

| Extension point           | Status     | Mechanism                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **New modules**           | ✅         | `CrmModuleDefinition` + static registry ([module conventions](module-conventions.md))                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Typed domain events**   | ✅ partial | `CrmEventMap<M>` + `events` option. Emitted today: `contact.created/updated/deleted/linked/unlinked`, `company.created/updated/deleted`, `deal.created/updated/deleted/won/lost`, `deal.contactLinked/contactUnlinked`, `activity.created/updated/deleted`, `tag.created/updated/deleted/assigned/unassigned`, `lifecycle.stageChanged`. The map holds only emitted events; `crm()` rejects a handler whose event cannot fire under the configuration ([ADR 0027](../adr/0027-configuration-matches-runtime.md)). |
| **Lifecycle models**      | ✅         | `lifecycle.models` ([lifecycle.md](lifecycle.md)). New entity kinds go through the reserved `entity` field.                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Custom activity types** | ✅ types   | Open strings outside the reserved `crm.` prefix, typed by augmenting `CrmActivityTypeRegistry`.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Schema customization**  | ✅         | `schema` option (Better Auth `mergeSchema` convention)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Authorization policy**  | 🧱         | `authorize` option + `crmStatements` / `crmAccessControl`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Better Auth hooks**     | ✅ partial | `databaseHooks` returned from `init`: `user.delete.after` clears contact references. Contact provisioning on user creation stays an application hook.                                                                                                                                                                                                                                                                                                                                                             |
| **Custom attributes**     | ⏳         | ADR 0008                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Segments**              | ⏳         | Filter AST compiled to adapter `where` clauses                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Events as the integration backbone

Webhooks, automations and integrations are all **consumers of domain
events**. The plan is therefore:

1. **Now:** a typed, in-process event map. Handlers are configured in options
   and run after the write. A handler failure never fails the write; it is
   reported to Better Auth's logger (`error` level).
2. **Later (webhooks):** an outbox table (`crmOutbox`) written in the same
   adapter transaction as the change, plus a delivery worker. This gives
   at-least-once delivery without a message broker. It needs adapter
   transaction support, which varies by adapter ❓.
3. **Later (automations):** declarative rules that subscribe to event names.
   They are a separate module built on the same map.

Event payloads must stay serializable, so they can be persisted to an outbox
unchanged.

## What is intentionally not extensible yet

- No plugin-of-the-plugin system (third-party CRM modules). The module contract
  is internal until it stabilizes.
- No runtime registration. Modules are a static list, so the schema is
  deterministic for migrations.
