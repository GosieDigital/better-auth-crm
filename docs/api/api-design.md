# API reference and design

> **Status:** Implemented in `0.1.0`: plugin registration, configuration, the
> client plugin, and the Contacts, Companies, Deals, Activities, Notes and
> Tags HTTP APIs, the timeline read API and server-side tracking
> ([contacts.md](../architecture/contacts.md),
> [companies.md](../architecture/companies.md),
> [deals.md](../architecture/deals.md#api),
> [activities.md](../architecture/activities.md),
> [notes.md](../architecture/notes.md), [tags.md](../architecture/tags.md)).
> Added in `0.1.2`: the custom attributes, query and segments APIs
> ([custom-attributes.md](../architecture/custom-attributes.md),
> [query.md](../architecture/query.md),
> [segments.md](../architecture/segments.md)).
> Endpoint names are stable from `0.1.0` on
> ([ADR 0031](../adr/0031-0-1-0-release-baseline.md)).

## Setup (✅ works today)

```ts
import { betterAuth } from "better-auth";
import { crm } from "@gosiedigital/better-auth-crm";

export const auth = betterAuth({
  plugins: [crm({ contacts: true, activities: true, notes: true, tags: true })],
});
```

## A correction to the initial sketch

The early sketch used a namespaced server API: `auth.api.crm.getContact(...)`.
**Better Auth does not namespace server endpoints.** Every plugin's
`endpoints` object is merged into one flat `auth.api` object, so keys must be
globally unique. The **client**, however, _is_ namespaced, by path:
`/crm/contact/get` becomes `authClient.crm.contact.get()`.

The resulting conventions are:

| Surface                   | Convention                 | Example                           |
| ------------------------- | -------------------------- | --------------------------------- |
| Endpoint key / `auth.api` | `crm` + Verb + Noun        | `auth.api.crmGetContact(...)`     |
| HTTP path                 | `/crm/<resource>/<action>` | `POST /crm/note/create`           |
| Client                    | Derived from the path      | `authClient.crm.note.create(...)` |

## Two surfaces

|               | HTTP endpoints                           | Server-only endpoints                                                                       |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| Created with  | `createAuthEndpoint(crmPath("/…"), …)`   | `createAuthEndpoint({ …, metadata: SERVER_ONLY_METADATA }, …)` (path-less; works on 1.6.0+) |
| Reachable via | `auth.handler`, `authClient`, `auth.api` | `auth.api` only                                                                             |
| Auth          | session + `authorize` policy             | trusted caller                                                                              |
| Typical use   | Admin UIs, self-service profile          | Tracking from backend code, imports, jobs                                                   |

## Implemented endpoints ✅

| Key                                                                                                                                                             | Surface     | Input (typed from configuration)                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crmCreateContact`                                                                                                                                              | http        | `{ firstName?, lastName?, email?, phone?, jobTitle?, description?, lifecycleStage?, ownerUserId?, linkedUserId?, companyId? }` — a name or email required (`contact:create`)                                                 |
| `crmGetContact`                                                                                                                                                 | http        | query `{ contactId }` or `{ linkedUserId }` (`contact:read`)                                                                                                                                                                 |
| `crmListContacts`                                                                                                                                               | http        | query `{ limit?, cursor?, lifecycleStage?, ownerUserId?, linkedUserId?, email?, createdAfter?, createdBefore? }` (`contact:list`)                                                                                            |
| `crmUpdateContact`                                                                                                                                              | http        | `{ contactId, …fields }`; `null` clears (`contact:update`, `contact:assign` for owner changes)                                                                                                                               |
| `crmLinkContactUser`                                                                                                                                            | http        | `{ contactId, userId }` (`contact:update` + `contact:link`)                                                                                                                                                                  |
| `crmUnlinkContactUser`                                                                                                                                          | http        | `{ contactId }` (`contact:update` + `contact:link`)                                                                                                                                                                          |
| `crmDeleteContact`                                                                                                                                              | http        | `{ contactId }` (`contact:delete`)                                                                                                                                                                                           |
| `crmCreateCompany`                                                                                                                                              | http        | `{ name, description?, domain?, industry?, website?, phone?, ownerUserId?, lifecycleStage? }` (`company:create`, `company:assign` with an owner)                                                                             |
| `crmGetCompany`                                                                                                                                                 | http        | query `{ companyId }` (`company:read`)                                                                                                                                                                                       |
| `crmListCompanies`                                                                                                                                              | http        | query `{ limit?, cursor?, ownerUserId?, domain?, industry?, lifecycleStage?, createdAfter?, createdBefore? }` (`company:list`)                                                                                               |
| `crmUpdateCompany`                                                                                                                                              | http        | `{ companyId, …fields }`; `null` clears (`company:update`, `company:assign` for owner changes)                                                                                                                               |
| `crmDeleteCompany`                                                                                                                                              | http        | `{ companyId }` (`company:delete`); detaches contacts, deals and activities                                                                                                                                                  |
| `crmCreateDeal`                                                                                                                                                 | http        | `{ name, pipeline?, stage?, amount?, currency?, expectedCloseDate?, description?, ownerUserId?, companyId? }`; `stage` typed per `pipeline` (`deal:create`, `deal:assign` with an owner)                                     |
| `crmGetDeal`                                                                                                                                                    | http        | query `{ dealId }` (`deal:read`)                                                                                                                                                                                             |
| `crmListDeals`                                                                                                                                                  | http        | query `{ limit?, cursor?, pipeline?, stage?, status?, ownerUserId?, companyId?, createdAfter?, createdBefore? }` (`deal:list`)                                                                                               |
| `crmUpdateDeal`                                                                                                                                                 | http        | `{ dealId, …fields }` except pipeline/stage; `null` clears (`deal:update`, `deal:assign` for owner changes)                                                                                                                  |
| `crmMoveDealStage`                                                                                                                                              | http        | `{ dealId, stage, pipeline? }`; `stage` narrowed when `pipeline` is given (`deal:update`)                                                                                                                                    |
| `crmDeleteDeal`                                                                                                                                                 | http        | `{ dealId }` (`deal:delete`); removes its links, tags, timeline entries and notes; detaches activities                                                                                                                       |
| `crmLinkDealContact`                                                                                                                                            | http        | `{ dealId, contactId, role? }` (`deal:update` + `contact:read`)                                                                                                                                                              |
| `crmUnlinkDealContact`                                                                                                                                          | http        | `{ dealId, contactId }` (`deal:update`)                                                                                                                                                                                      |
| `crmListDealContacts`                                                                                                                                           | http        | query `{ dealId, limit?, cursor? }` (`deal:read` + `contact:list`)                                                                                                                                                           |
| `crmListContactDeals`                                                                                                                                           | http        | query `{ contactId, limit?, cursor? }` → link rows (`contact:read` + `deal:list`); contacts and deals enabled                                                                                                                |
| `crmCreateActivity`                                                                                                                                             | http        | `{ type, title, description?, occurredAt?, status?, dueAt?, ownerUserId?, contactId?, companyId?, dealId? }`; `status`/`dueAt` for tasks only (`activity:create`, `activity:assign` with an owner, `<entity>:read` per link) |
| `crmGetActivity`                                                                                                                                                | http        | query `{ activityId }` (`activity:read`)                                                                                                                                                                                     |
| `crmListActivities`                                                                                                                                             | http        | query `{ limit?, cursor?, type?, status?, ownerUserId?, contactId?, companyId?, dealId?, occurredAfter?, occurredBefore?, dueAfter?, dueBefore?, sortBy?, sortDirection? }` (`activity:list`)                                |
| `crmUpdateActivity`                                                                                                                                             | http        | `{ activityId, …fields }` except type; `null` clears; status sets/clears `completedAt` (`activity:update`, `activity:assign` for owner changes)                                                                              |
| `crmDeleteActivity`                                                                                                                                             | http        | `{ activityId }` (`activity:delete`); linked records untouched                                                                                                                                                               |
| `crmListTimeline`                                                                                                                                               | http        | query `{ contactId \| companyId \| dealId (exactly one), type?, limit?, cursor? }`; timeline entries newest first (`<entity>:read` on the subject; [activities.md](../architecture/activities.md#timeline))                  |
| `crmCreateNote`                                                                                                                                                 | http        | `{ contactId \| companyId \| dealId (exactly one), content }`; author = caller (`note:create` + `<entity>:read` on the subject; [notes.md](../architecture/notes.md))                                                        |
| `crmGetNote`                                                                                                                                                    | http        | query `{ noteId }` (`note:read` + `<entity>:read` on its subject)                                                                                                                                                            |
| `crmListNotes`                                                                                                                                                  | http        | query `{ contactId \| companyId \| dealId (exactly one), limit?, cursor? }`; newest first (`note:list` + `<entity>:read` on the subject)                                                                                     |
| `crmUpdateNote`                                                                                                                                                 | http        | `{ noteId, content }`; subject and author never change (`note:update` + subject read)                                                                                                                                        |
| `crmDeleteNote`                                                                                                                                                 | http        | `{ noteId }` (`note:delete` + subject read); the record is untouched                                                                                                                                                         |
| `crmTrackActivity`                                                                                                                                              | server-only | `{ scopeId?, contactId \| companyId \| dealId, type, properties?, occurredAt?, actorUserId? }`; timeline entry; no route, no client method, no policy ([ADR 0028](../adr/0028-server-only-activity-tracking.md))             |
| `crmCreateTag` / `crmGetTag` / `crmListTags` / `crmUpdateTag` / `crmDeleteTag`, `crmAssignTag` / `crmUnassignTag`, `crmListRecordTags` / `crmListTaggedRecords` | http        | `/crm/tag/*` (`tag:*`, plus the record's `update` / `read` / `list`); see [tags.md](../architecture/tags.md)                                                                                                                 |
| `crmCreateAttribute` / `crmGetAttribute` / `crmListAttributes` / `crmUpdateAttribute` / `crmDeleteAttribute`                                                    | http        | `/crm/attribute/*` (`attribute:*`), with `customAttributes: true`. Values go through `attributes` on contact, company and deal create/update; see [custom-attributes.md](../architecture/custom-attributes.md)               |
| `crmQueryContacts` / `crmQueryCompanies` / `crmQueryDeals`                                                                                                      | http        | `POST /crm/<entity>/query` `{ filter?, sortBy?, limit?, cursor? }` (`<entity>:list` + per-record `read`); see [query.md](../architecture/query.md)                                                                           |
| `crmCreateSegment` / `crmGetSegment` / `crmListSegments` / `crmUpdateSegment` / `crmDeleteSegment`, `crmListSegmentMembers`                                     | http        | `/crm/segment/*` (`segment:*`; members also need `<entity>:list` + per-record `read`), with `segments: true`; see [segments.md](../architecture/segments.md)                                                                 |

HTTP endpoints never accept a scope: it is resolved server-side
([multi-tenancy.md](../architecture/multi-tenancy.md)). Server-only
endpoints (`crmTrackActivity`; imports later) take `scopeId` from trusted code.

### Server-side tracking ✅

`crmTrackActivity` is **not** an endpoint of the CRM's HTTP API. It exists
only on `auth.api` in your server code: `auth.handler` has no route for it
and `authClient` has no method for it. Call it where your backend already
knows what happened, after your own authentication and authorization:

```ts
// e.g. in a server action, webhook handler or background job
export async function onReportExported(workspaceId: string, contactId: string, userId: string) {
  await auth.api.crmTrackActivity({
    body: {
      scopeId: workspaceId, // trusted code names the scope (optional in single-scope mode)
      contactId, // or companyId / dealId: exactly one
      type: "report_exported", // application event; "crm." is reserved
      properties: { format: "csv" }, // optional JSON object, ≤ 16 KiB
      actorUserId: userId, // optional
    },
  });
}
```

Errors: `400 VALIDATION_ERROR` (input), `400 INVALID_SCOPE` (scope),
`400 INVALID_REFERENCE` (subject or actor). Details:
[activities.md](../architecture/activities.md#server-only-tracking-crmtrackactivity).

### Notes ✅

```ts
// HTTP (session + authorize): also callable server-side with headers
await auth.api.crmCreateNote({
  body: {
    contactId: "contact_123",
    content: "Interested in enterprise features",
  },
  headers,
});

// Client (crmClient<M, { notes: true }>())
await authClient.crm.note.create({ contactId: "contact_123", content: "…" });
```

The roadmap sketched the create key as `crmAddNote`; it is `crmCreateNote`
so that the key's verb matches the path's action like every other endpoint
([ADR 0030](../adr/0030-notes-api.md)).

### Webhooks (`webhooks: true`, 0.1.3)

`crmCreateWebhook`, `crmGetWebhook`, `crmListWebhooks`, `crmUpdateWebhook`,
`crmDeleteWebhook`, `crmRotateWebhookSecret`, `crmTestWebhook`,
`crmListWebhookDeliveries`, `crmRetryWebhookDelivery` (http, `webhook:*`
actions) and `crmDispatchWebhooks`, `crmPruneWebhookEvents` and
`crmGetWebhookStats` (server only). Inputs, validation and error codes:
[webhooks.md](webhooks.md).

### Lifecycle hooks (`hooks`, 0.1.3)

Not endpoints: the `hooks` option of `crm()` runs application code inside the
create, update and delete endpoints of contacts, companies, deals,
activities, notes, tags, custom attribute definitions and segments, and
inside `crmMoveDealStage`, `crmLinkContactUser`, `crmUnlinkContactUser`,
`crmLinkDealContact`, `crmUnlinkDealContact`, `crmAssignTag`,
`crmUnassignTag` and `crmTrackActivity`. A `before*` hook can reject a
request (its thrown `APIError` reaches the caller); `beforeCreate` and
`beforeUpdate` can also rewrite the input. A rewritten input that fails the
endpoint's schema answers `500 INVALID_HOOK_RESULT`. A record that changed
between a `before*` hook and the write answers `409 RECORD_CONFLICT`.
Endpoint inputs, outputs and types do not change. Arguments, order and guarantees:
[guides/hooks.md](../guides/hooks.md).

## Conventions

1. **CRM records are addressed by CRM ids**, within the request's scope
   ([ADR 0019](../adr/0019-independent-crm-domain-and-scope.md)). A Better
   Auth user id is only an optional lookup key for a linked contact
   (`{ linkedUserId }`), never the record's identity or scope.
2. **Reads use `GET` + `query`, writes use `POST` + `body`.** This matches
   first-party plugins.
3. **Lists** take `{ limit ≤ 100 (default 25), cursor }` plus explicit,
   per-endpoint filters, and return `{ items, nextCursor }`. Cursors are
   opaque ([crm-api-foundation.md](../architecture/crm-api-foundation.md#5-pagination)).
4. **Errors** use `APIError` with codes from `CRM_ERROR_CODES`, so clients
   can match on `error.code` ([error table](../architecture/crm-api-foundation.md#4-errors)).
5. ~~**Lazy contacts.**~~ Dropped: contacts are independent records, not
   per-user profiles, so there is no implicit "contact of a user" to upsert.
6. **Timestamps** are `Date` objects on the server and ISO strings over HTTP,
   as in Better Auth itself.

## Unresolved design questions ❓

1. ~~**Conditional endpoint typing.**~~ Resolved: endpoints follow the configuration (deals appear only with a pipeline, [ADR 0017](../adr/0017-type-inference-strategy.md)).
2. **`track` throughput.** Is a synchronous adapter write per event acceptable?
   Should there be a batch variant (`crmTrackActivities`)?
3. ~~**Listing authorization.**~~ Resolved: `<entity>:list` actions, authorized once per scope ([ADR 0018](../adr/0018-tenant-scoped-access-and-list-contract.md)).
4. **Contact provisioning.** Applications that want a contact per signed-up
   user can link one from a `user.create.after` hook today. Is a built-in
   option worth it?
5. ~~**Endpoint naming.**~~ Resolved: the `crmVerbNoun` keys (`crmGetContact`)
   and `/crm/<resource>/<action>` paths are kept and stable from `0.1.0` on
   ([ADR 0031](../adr/0031-0-1-0-release-baseline.md)).
6. ~~**Self-service endpoints.**~~ Partly resolved: `crmGetContact({ linkedUserId })`
   plus a policy on `entity.linkedUserId`. A dedicated "me" endpoint is still open.
7. **OpenAPI.** Endpoints should carry `metadata.openapi`, so Better Auth's
   `openAPI()` plugin documents them.
