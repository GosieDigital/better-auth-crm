# @gosiedigital/better-auth-crm

## 0.1.3

### Patch Changes

- 8b93b5b: **Webhooks and event metadata (0.1.3).** Upgrading from 0.1.2 is backward compatible. Configurations, handlers and code written for 0.1.2 keep working. The changes:
  
  - **New optional `webhooks` module** (`crm({ webhooks: true })`). Webhooks send signed, retried HTTP deliveries of CRM events, per scope:
    - **Data:** a transactional outbox (`crmOutbox`), webhooks (`crmWebhook`) and deliveries (`crmWebhookDelivery`).
    - **Endpoints:** `crmCreateWebhook`, `crmGetWebhook`, `crmListWebhooks`, `crmUpdateWebhook`, `crmDeleteWebhook`, `crmRotateWebhookSecret`, `crmTestWebhook`, `crmListWebhookDeliveries`, `crmRetryWebhookDelivery`, plus the server-only `crmDispatchWebhooks`. Each one is authorized through new `webhook:*` policy actions, denied by default.
    - **Signing:** HMAC-SHA256 signatures (`X-CRM-Signature`, `X-CRM-Timestamp`), with `verifyCrmWebhookSignature` for receivers. Secrets are encrypted at rest and can be rotated with a grace period.
    - **Network safety:** SSRF protection, with DNS checked when the connection is made. Redirects are never followed.
    - **Retries:** exponential backoff with jitter, a dead letter after the last attempt, and manual retry. Leases make concurrent dispatchers safe.
    - Guide: `docs/guides/webhooks.md`. Design: `docs/architecture/webhooks.md`, ADR 0034.
  - **Migration only if you enable webhooks.** Run Better Auth's migration after turning on `webhooks`. It adds `crmWebhook`, `crmWebhookDelivery` and `crmOutbox`. No existing table changes. MongoDB needs no migration.
  - **Webhooks require database transactions by default.** With `webhooks` enabled, `crm()` refuses to start on an adapter that does not run real transactions. Two ways around it:
    - Enable the adapter's transactions, for example `transaction: true`.
    - Set `webhooks.outbox: "best-effort"`, and accept that a crash between a change and its event can lose the event.
  - **Event metadata.** Every `events` handler now receives a second argument, `meta`: `{ id, event, version, createdAt, scopeId }`. `meta.id` (`evt_…`) is the same id that webhooks send as `X-CRM-Event-Id`. One-argument handlers are unaffected.
    - **Tests:** if you assert handler calls with exact arguments, for example `toHaveBeenCalledWith(payload)`, add `expect.anything()` as the second argument.
  - **Handler error logs changed.** The log line for a throwing handler now includes the event id: `[crm] the "X" event handler threw (event evt_…)`. The payload is still never logged.
  - **New exports:**
    - Event helpers: `CRM_EVENT_VERSION`, `serializeCrmEventPayload`, `CrmEventSerializationError`.
    - Event types: `CrmEventMetadata`, `CrmEventHandler`, `CrmEventEnvelope`, `CrmSerialized`.
    - Webhook values: `CRM_WEBHOOK_HEADERS`, `CRM_WEBHOOK_TEST_EVENT`, `CRM_WEBHOOK_DEFAULTS`, `CRM_WEBHOOK_LIMITS`, `CRM_WEBHOOK_DELIVERY_STATUSES`.
    - Webhook functions: `signCrmWebhookPayload`, `verifyCrmWebhookSignature`, `crmWebhookRetryDelay`, `isBlockedIpAddress`, `crmNodeWebhookTransport`, `crmFetchWebhookTransport`.
    - The webhook types.
    - Client: `crmClient<M, { webhooks: true }>()` exposes `authClient.crm.webhook.*`.
  - **Writes that were not transactional now run in one transaction:** `crmUpdateSegment` and `crmUpdateNote`. This is needed so that their events reach the outbox atomically. The behavior is otherwise unchanged.

- **Lifecycle hooks (0.1.3).** A new, optional `hooks` option of `crm()` runs application code inside CRM operations. Without `hooks`, nothing changes, and no migration is needed. Guide: `docs/guides/hooks.md`; when to use hooks, events or webhooks, with examples: `docs/guides/integration.md`; decision: ADR 0035.

  - **Record hooks on every resource** (contacts, companies, deals, activities, notes, tags, custom attribute definitions, segments): `beforeCreate`, `afterCreate`, `beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`.
  - **Operation hooks** for the operations that are not a create, update or delete:
    - `deal`: `beforeMoveStage` / `afterMoveStage` (`{ deal, from, to }`, plus `previous` after the move), `beforeLinkContact` / `afterLinkContact`, `beforeUnlinkContact` / `afterUnlinkContact`;
    - `contact`: `beforeLinkUser` / `afterLinkUser`, `beforeUnlinkUser` / `afterUnlinkUser`;
    - `tag`: `beforeAssign` / `afterAssign`, `beforeUnassign` / `afterUnassign`;
    - `activity`: `beforeTrack` / `afterTrack` for `crmTrackActivity` (no session: `ctx.userId` is `null`).
  - **`before*` hooks** run after authorization and before the write transaction. A throw rejects the operation and nothing is written; a thrown `APIError` reaches the caller unchanged. `beforeCreate` / `beforeUpdate` may return a replacement input, which is validated again with the endpoint's schema and goes through every normal check, authorization included; an invalid one fails with `500 INVALID_HOOK_RESULT`. Operation hooks are veto-only.
  - **`after*` hooks** run after the commit and before `events` handlers, and only when something was written. A failing after hook is logged (`[crm] the "<resource>.<hook>" hook threw`, never the record) and never fails the request.
  - **Optimistic concurrency.** When a `before*` hook is registered, updates and deletes of every resource, stage moves and contact ↔ user links only write if the record's `updatedAt` is still the one the hook saw; otherwise they fail with the new error code `409 RECORD_CONFLICT` and nothing is written. Creates, deal ↔ contact links, tag assignments and tracking are not guarded. Without before-hooks, behavior is unchanged.
  - Hooks receive deep-frozen copies and `ctx` (`{ resource, operation, scopeId, userId }`), with types inferred from the configuration, lifecycle stages included. Hooks record no events of their own.
  - **New exports:** `CRM_HOOK_RESOURCES`, `CRM_HOOK_NAMES` (hook names per resource); types `CrmHooks`, `CrmResourceHooks`, `CrmContactLinkHooks`, `CrmDealOperationHooks`, `CrmTagAssignmentHooks`, `CrmActivityTrackHooks`, `CrmTrackHookInput`, `CrmHookContext`, `CrmHookResource`, `CrmHookName`, `CrmHookOperation`, `CrmHookList`, `CrmDeepReadonly`.

- **Webhook monitoring and retention (0.1.3).** Two server-only endpoints, without HTTP routes, like `crmDispatchWebhooks`:

  - `crmGetWebhookStats({ scopeId? })`: counts per status of outbox events and deliveries, retrying deliveries, the oldest pending event and delivery, the last fan-out, delivery and attempt, and the ten most recent failed deliveries with their sanitized errors.
  - `crmPruneWebhookEvents({ olderThanSeconds?, includeFailed?, limit?, scopeId? })`: deletes, in bounded batches, `succeeded` deliveries (with `includeFailed`, also `failed` and `canceled` ones) and then `processed` outbox events (with `includeFailed`, also `failed` ones) older than the retention (default 30 days) that no delivery references. Pending rows, and the event of a kept delivery, are never deleted.
  - **New exports:** `CRM_WEBHOOK_MAINTENANCE_DEFAULTS`; types `CrmWebhookStats`, `CrmWebhookStatsInput`, `CrmWebhookFailure`, `CrmWebhookPruneInput`, `CrmWebhookPruneResult`. `CRM_WEBHOOK_LIMITS` gains `maxPruneLimit` and `maxPruneAgeSeconds`.

## 0.1.2

### Patch Changes

- e77a1d3: **Upgrading from 0.1.1.** 0.1.2 is a patch release. Configurations and
  code written for 0.1.1 keep working, except for the points below.
  
  - **No database migration unless you enable a new module.** The tables of
    0.1.1's modules are unchanged. Run Better Auth's migration only when you
    turn on `customAttributes: true` (adds `crmAttributeDefinition` and
    `crmAttributeValue`) or `segments: true` (adds `crmSegment`). MongoDB needs
    no migration.
  - **`customAttributes: true` and `segments: true` are accepted.** In 0.1.1
    both were planned modules and `crm()` rejected them with
    `CrmConfigurationError`. Like notes, each needs contacts, companies or
    deals enabled.
  - **`attributes` in a request body is no longer ignored.** 0.1.1 silently
    dropped an `attributes` field on contact, company and deal create and
    update. 0.1.2 validates it: a non-empty `attributes` object is rejected
    with `400 ATTRIBUTES_DISABLED` while `customAttributes` is off, and with
    `400 UNKNOWN_ATTRIBUTE` or `400 INVALID_ATTRIBUTE_VALUE` when it does not
    match the scope's definitions. Remove the field from such requests, or
    enable the module and define the attributes.
  - **Deprecated segment types.** `CrmSegmentOperator`, `CrmSegmentCondition`
    and `CrmSegmentFilter` are still exported, unchanged, so code importing them
    compiles as before. The plugin no longer uses them: switch to
    `CrmQueryOperator`, `CrmQueryCondition` and `CrmQueryFilter`. They will be
    removed in a later minor release, marked **Breaking** (ADR 0033 §4).
  - **Draft types now describe the implemented records.** `CrmSegment`,
    `CrmAttributeDefinition`, `CrmAttributeType` and `CrmAttributeEntity` keep
    their names but have the shapes of the stored records (for example
    `entityType` instead of `entity`, a `scopeId`, `filter: CrmQueryFilter`;
    `CrmAttributeType` adds `multiEnum`, `CrmAttributeEntity` adds `deal`).
    0.1.1 could not store such records; update code that built values of the
    0.1.1 drafts.
  - **Concurrent links of one user** to two contacts in a scope: one request
    now fails with `409 USER_ALREADY_LINKED` (rarely both do; retry).
  - **MongoDB:** `crm()` creates the CRM's indexes when Better Auth starts. If
    the database user lacks `createIndex`, a warning is logged; create the
    indexes yourself. Contacts, companies and deals created from 0.1.2 on store
    unset optional fields as `null`. Documents created by 0.1.1 are not
    rewritten, so treat a missing field as `null` on them.
- 9726669: **Custom attributes** (`customAttributes: true`, ADR 0033): fields your CRM
  users define at runtime, per scope, on contacts, companies and deals, with
  no database migration per field. The module was reserved as `planned` until
  now and is additive.
  
  - Definition endpoints `crmCreateAttribute`, `crmGetAttribute`,
    `crmListAttributes`, `crmUpdateAttribute` and `crmDeleteAttribute`, with
    the new `attribute:*` statements and `attribute.created`, `.updated` and
    `.deleted` events.
  - Types: `string`, `number` (safe integers), `boolean`, `date`, `enum` and
    `multiEnum`. `key`, `type` and record type are immutable. An option still
    in use cannot be removed.
  - Contact, company and deal create/update accept `attributes`; responses
    include them. Values are validated server-side on every path. Unknown keys,
    wrong values and `attributes` with the module off are rejected with `400`,
    never dropped. Concurrent writes to one record never duplicate values.
  - Values follow the record's authorization. Events and timeline entries name
    changed attributes (`attributes.<key>`), never their values.
  - Optional compile-time typing through `CrmAttributeRegistry`.
  
  Enabling the module needs one Better Auth migration
  (`crmAttributeDefinition`, `crmAttributeValue`). Nothing changes when it is
  off.
- 9726669: **MongoDB is now tested** (MongoDB 7, replica set, full suite in CI). Two
  MongoDB issues found by the new job are fixed:
  
  - **First writes stalled for about a minute on a fresh database.** Better
    Auth's MongoDB adapter (≥ 1.7) builds compound indexes lazily, outside the
    transaction that triggers them, and that build waits on the open
    transaction until MongoDB aborts it. `crm()` now builds its indexes once at
    initialization, outside any transaction. A missing `createIndex` permission
    is logged, not fatal.
  - **Unset fields were missing instead of `null`.** Contacts, companies and
    deals created without an optional field now store it as `null` on every
    adapter, so records read the same on MongoDB and SQL databases.
  
  See docs/architecture/better-auth-compatibility.md › MongoDB for the setup
  (pass `client` to `mongodbAdapter`; transactions need a replica set).
- 6bb638e: **One linked contact per user per scope now holds under concurrency**
  (roadmap P-15). Two concurrent requests that linked the same Better Auth user
  to two different contacts (`crmLinkContactUser`, or `crmCreateContact` with
  `linkedUserId`) could both succeed. This affected every database, SQLite and
  the memory adapter included. It broke the identity-linking invariant that
  self-service policies (`entity.linkedUserId === session.user.id`) and
  `crmGetContact({ linkedUserId })` rely on.
  
  The "user not linked yet" check is now repeated inside the write transaction,
  and verified again after commit. A request that finds another contact
  holding the link undoes its own write and returns
  `409 USER_ALREADY_LINKED`. A rejected create leaves no contact behind. No
  event is emitted and no timeline entry is kept for an undone write. In the
  rare case where both racing requests see each other, both are rejected and
  the client can retry. No API, schema or migration change.
- 9726669: **Query model** (ADR 0033): `crmQueryContacts`, `crmQueryCompanies` and
  `crmQueryDeals` (`POST /crm/<entity>/query`) filter records with one
  validated language over standard fields and custom attributes.
  
  - `and` / `or` groups, nesting depth 4, at most 20 conditions.
  - Operators: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`,
    `contains`, `startsWith`, `endsWith`, `isNull`, `isNotNull`. Each is
    checked against the field's type, and values are checked too.
  - Missing values never match a comparison, on every database.
  - Sorting by `createdAt`, `updatedAt` and `name`; the same keyset cursor as
    every list.
  
  Authorization is that of the entity's list endpoint: `<entity>:list` with
  the policy's list constraint, and `<entity>:read` per record. No OR clause is
  ever passed to the database adapter, so scope isolation does not depend on
  how an adapter combines connectors. Conditions the final query cannot answer
  (attributes, `or` groups) are evaluated to bounded id sets: above 5,000
  matches a query fails with `400 QUERY_TOO_BROAD`. New error codes:
  `INVALID_QUERY`, `QUERY_TOO_BROAD`. Additive; the existing list endpoints are
  unchanged.
- 9726669: **Segments** (`segments: true`, ADR 0033): named, saved query-model filters
  over contacts, companies or deals. The module was reserved as `planned` until
  now and is additive.
  
  - Endpoints: `crmCreateSegment`, `crmGetSegment`, `crmListSegments`,
    `crmUpdateSegment`, `crmDeleteSegment` and `crmListSegmentMembers`
    (members, paged and sorted like `crmQuery*`). They come with the new
    `segment:*` statements and the `segment.created`, `.updated` and
    `.deleted` events.
  - Filters are validated when saved (`400 INVALID_QUERY`) and again on every
    read. A filter whose custom attribute or option no longer exists is
    `409 SEGMENT_INVALID`; it is never evaluated without that condition.
  - **A segment never widens access.** Reading members needs `segment:read`
    and the record type's own `list` (with the policy's constraint) and
    per-record `read`.
  - Membership is always computed, never cached. At most 200 segments per scope.
  
  Segments use the query model's types (`CrmQueryFilter`, `CrmQueryCondition`,
  `CrmQueryOperator`). The draft types exported by 0.1.1 (`CrmSegmentFilter`,
  `CrmSegmentCondition`, `CrmSegmentOperator`) are still exported, unchanged,
  but are now **deprecated**: the plugin never uses them, and they will be
  removed in a later minor release (ADR 0033). `CrmSegment` now describes the
  stored segment. Enabling the module needs one Better Auth migration
  (`crmSegment`).

## 0.1.1

### Patch Changes

- 0c38ae0: First published release. `0.1.0` was versioned but never published to npm;
  `0.1.1` contains everything described under 0.1.0 plus these fixes from a
  security and correctness review:
  
  - **Deal ↔ contact links:** `crmLinkDealContact` re-checks the deal inside
    its write transaction. A deal already deleted at that point is
    `404 DEAL_NOT_FOUND` and nothing is written (previously: an orphaned link
    and timeline entry on MySQL and the memory adapter, a raw 500 elsewhere). A
    delete that commits after the re-check is still a race; see Known
    limitations.
  - **Contact ↔ user links are compare-and-set:** `crmLinkContactUser` and
    `crmUnlinkContactUser` no longer overwrite or clear a link that changed
    concurrently; they return the new `409 LINK_CONFLICT` (reload and retry).
  - **Deal amounts** are limited to `0`…`CRM_DEAL_AMOUNT_MAX` (2,147,483,647
    minor units, new export), the range PostgreSQL and MySQL store. Larger
    amounts are rejected with `400` on every database instead of failing with a
    500 on PostgreSQL and MySQL.
  - **Event handler failures are logged** to Better Auth's logger (`error`
    level). They still never fail the write.
  - **`authorize` must be a function:** any other non-null value now fails at
    `crm()` with `CrmConfigurationError` instead of a 500 on every request.
  
  **Known limitations** (documented, not regressions): a delete racing a write
  that references the deleted record can leave an orphaned reference on MySQL
  and fails with a raw database error on PostgreSQL; concurrent links of one
  user to two contacts in a scope can both succeed on PostgreSQL and MySQL.

## 0.1.0

### Minor Changes

- 96c80eb: First release: a headless, framework-agnostic and database-agnostic CRM
  plugin for Better Auth 1.6 and 1.7.
  
  **Modules** (enable each in `crm({ … })`; disabled modules add no tables and
  no endpoints, at runtime and in `auth.api`'s type):
  
  - **Contacts** (default on): CRM records with their own identity; linking
    one to a Better Auth user is optional (`crmLinkContactUser`). Create, get
    (by id or linked user), list with filters, update, delete. Linking and
    unlinking are compare-and-set: a link changed concurrently returns
    `409 LINK_CONFLICT`.
  - **Companies** (`companies: true`): independent of Better Auth
    organizations. Contacts and deals belong to at most one company.
  - **Deals** (`deals: true` plus a pipeline in `lifecycle.models`): pipelines
    and stages from your configuration, an amount in integer minor units
    (`0` to `CRM_DEAL_AMOUNT_MAX`, 2,147,483,647) with a currency, expected
    close date, owner, company and any number of contacts
    (`crmLinkDealContact`, `crmListDealContacts`, `crmListContactDeals`).
    Stages change only through `crmMoveDealStage`; reaching an outcome stage
    sets `status` (`won` / `lost`) and `closedAt`.
  - **Activities** (`activities: true`): calls, meetings, emails and tasks
    (status, due date) linked to a contact, company and deal; kept when those
    are deleted. Also the record **timeline**: every contact, company and deal
    write is recorded and read back with `crmListTimeline`, and server code
    adds its own events with the **server-only** `crmTrackActivity` (no HTTP
    route, no session, no policy).
  - **Notes** (`notes: true`): notes on one contact, company or deal, authored
    by the caller, removed with the record.
  - **Tags** (`tags: true`): tags shared per scope, on contacts, companies,
    deals and activities.
  
  **Lifecycles:** no built-in stages. You define lifecycle models for contacts,
  companies and deal pipelines (stages, labels, metadata, outcomes, final
  stages, optional transition allow-lists). Stage names become TypeScript
  unions in inputs, results and events. Stage changes are compare-and-set: a
  concurrent change returns `409 STAGE_CONFLICT`.
  
  **Security model:**
  
  - HTTP endpoints need a session and are **denied by default**: configure an
    `authorize` policy. Policies receive the action, the stored record and the
    scope. `crmStatements` / `crmAccessControl` describe every action.
  - **CRM scope** (`scope` option): omit it for a single-tenant CRM, pass
    `{ resolve, isUserInScope }` for your own tenancy, or use
    `crmOrganizationScope()` for Better Auth organizations. Every read, write,
    list and relationship check is confined to the resolved scope. Missing,
    other-scope and denied records get the same `404`.
  - Owners and linked users must belong to the scope.
  - Lists never return a record the caller may not read: return a list
    constraint (`{ where: { ownerUserId } }`) for `<entity>:list`; a page with
    an unreadable record fails with `403`.
  
  **Also included:** typed in-process events (`events` option, validated at
  `crm()`), the client plugin `crmClient()` (`authClient.crm.*`), keyset cursor
  pagination, `CRM_ERROR_CODES` with stable codes, and `$Infer` types.
  
  **Compatibility:** Better Auth `>=1.6.0 <1.8.0`, and 1.8 betas from
  `1.8.0-beta.11` (1.8.0 stable is admitted once it is released and tested).
  Node.js ESM. The full test suite runs on SQLite, PostgreSQL 16, MySQL 8.4
  and Better Auth's memory adapter; MongoDB is not tested.
  
  **Before you start:** run Better Auth's migration (`npx @better-auth/cli
  migrate` or `generate`) after enabling modules. Known limitations are listed
  in each module document, notably: enabling `companies` or `deals` later on an
  existing PostgreSQL database needs the generated SQL reordered; dates stored
  from input must lie between 1970-01-02 and 2038-01-18 (MySQL `timestamp`);
  deal amounts above `CRM_DEAL_AMOUNT_MAX` are rejected with `400` on every
  database (PostgreSQL and MySQL store them in a 32-bit `integer` column);
  activity record text outlives a deleted contact. While the version is `0.x`,
  minor releases may contain breaking changes, each called out in this
  changelog (ADR 0031).
