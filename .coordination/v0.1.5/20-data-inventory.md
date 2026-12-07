# v0.1.5 — Data inventory and data flows (WP-02, deliverable 1)

Owner: DX Engineer · Status: **verified by DX session (WP-04), for WP-05 audit** · Date: 2026-12-05, revised 2026-12-06 ·
Baseline: `feature/v0.1.5-privacy-compliance` = `v0.1.4` (`2533f41`).

All paths are relative to the repository root. `file:line` points at the
code as of the baseline. "Fact" = read in code or test; "Assumption" is
marked explicitly. No code was executed for this inventory (static reading
only); "tested" is claimed only where a test is cited.

## 0. Category legend

| Code   | Category                   | Meaning                                                                                              |
| ------ | -------------------------- | ---------------------------------------------------------------------------------------------------- |
| **DI** | Direct identifier          | Identifies a natural person on its own (name, e-mail, phone).                                        |
| **CD** | Contact data               | Means of reaching a person (e-mail, phone, website of a sole trader).                                |
| **FT** | Free text that may hold PD | Operator- or app-written text / opaque JSON; content is uncontrolled.                                |
| **PR** | Pseudonymous reference     | Opaque id that identifies a person only with another table (Better Auth `user.id`, `crmContact.id`). |
| **—**  | None                       | Technical/metadata (ids of non-person records, timestamps, status, counters).                        |

Every CRM-owned row also has `id`, `scopeId` (opaque tenant string,
`src/core/schema.ts:95-99`), and most have `createdAt`/`updatedAt`
(`src/core/schema.ts:69-86`) and `version` (`src/core/schema.ts:46-50`).
These are **—** and are omitted below unless relevant. Timestamps attached
to a person's record are personal data _by association_ (Assumption; for
Legal, WP-01).

## 1. Lifecycle mechanics (facts that apply to every table)

- **CRM record delete** applies the declared `onDelete` actions explicitly,
  in the same transaction, before deleting the row
  (`src/core/relationships.ts:138-158`): `cascade` → `deleteMany`,
  `set null` → `updateMany`. Cascades are one level deep
  (`src/core/relationships.ts:113-116`).
- **Better Auth user delete** → `user.delete.after` database hook registered
  in `init` (`src/plugin.ts:181-228`) → `clearDeletedUserReferences`
  (`src/core/user-cleanup.ts:18-24`) → `applyCrmDeleteActions` with
  `scopeId: null`, i.e. across all scopes. References to `user` can only be
  `set null` (`src/core/relationships.ts:108-112`). Only **declared FK
  columns** are touched; JSON columns are not inspected. Tested:
  `tests/integration/relationships.test.ts:329` ("deleting a Better Auth
  user clears every CRM reference to it and deletes no CRM data") on SQLite
  and memory adapter (`relationships.test.ts:168`).
- **Scope removal**: the plugin owns no tenant table (`src/core/scope.ts:21-26`)
  and registers no hook other than `user.delete.after` (`src/plugin.ts:212-228`).
  Fact: **nothing happens** to CRM rows when an application deletes a
  workspace/tenant/organization. There is no "purge scope" API
  (no match for organization/scope deletion in `src/`).

## 2. Per-model inventory

Column "Contact del." = effect of `crmDeleteContact`
(`src/modules/contacts/service.ts:793-835`); "User del." = effect of
deleting the Better Auth user referenced by the field; "Scope rem." is
always "kept (no mechanism)" per §1 and is listed only where it differs.

### 2.1 `crmContact` — `src/modules/contacts/schema.ts:26-74`

| Field                                                   | Cat.                               | Source                                                            | Contact del. | User del.                                                                                                                                       |
| ------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `firstName`, `lastName` (`:29-30`)                      | DI                                 | HTTP input (operator) / hook replacement                          | row deleted  | kept                                                                                                                                            |
| `email` (`:32`, indexed; `(scopeId,email)` index `:72`) | DI/CD                              | HTTP input, lower-cased (`src/modules/contacts/validation.ts:25`) | row deleted  | kept                                                                                                                                            |
| `phone` (`:33`)                                         | CD                                 | HTTP input                                                        | row deleted  | kept                                                                                                                                            |
| `jobTitle` (`:34`)                                      | DI (contextual)                    | HTTP input                                                        | row deleted  | kept                                                                                                                                            |
| `description` (`:35`)                                   | FT                                 | HTTP input                                                        | row deleted  | kept                                                                                                                                            |
| `lifecycleStage` (`:36`, `src/core/schema.ts:146-158`)  | — (profiling-relevant, Assumption) | input / transitions                                               | row deleted  | kept                                                                                                                                            |
| `ownerUserId` (`:37-42`)                                | PR (operator)                      | input, `contact:assign`                                           | row deleted  | `set null`                                                                                                                                      |
| `linkedUserId` (`:43-48`)                               | PR (the contact's own identity)    | `crmLinkContactUser` / create                                     | row deleted  | `set null`; contact and all its PD **kept** (by design, `docs/architecture/security.md:28-33`; tested `tests/integration/contacts.test.ts:218`) |
| `companyId` (`:52-61`)                                  | —                                  | input                                                             | row deleted  | —                                                                                                                                               |

Note: deleting the Better Auth user of a person who is also a contact does
**not** remove the contact's PD (fact above). `contact.unlinked` is not
emitted in that case (`src/core/events.ts:67`).

### 2.2 `crmCompany` — `src/modules/companies/schema.ts:23-42`

| Field                           | Cat.                                 | Contact del. | User del.  |
| ------------------------------- | ------------------------------------ | ------------ | ---------- |
| `name` (`:26`)                  | — / DI for sole traders (Assumption) | kept         | kept       |
| `description` (`:27`)           | FT                                   | kept         | kept       |
| `domain`, `website` (`:28,:30`) | — / CD for sole traders              | kept         | kept       |
| `industry` (`:29`)              | —                                    | kept         | kept       |
| `phone` (`:31`)                 | CD (may be personal)                 | kept         | kept       |
| `ownerUserId` (`:33-38`)        | PR (operator)                        | kept         | `set null` |

Company delete: contacts/deals/activity records detached (`set null`),
timeline entries, notes, tags, attribute values cascade
(`src/core/schema.ts:109-136`, `src/modules/contacts/schema.ts:57-60`).

### 2.3 `crmDeal` / `crmDealContact` — `src/modules/deals/schema.ts:12-82`

| Field                                  | Cat.                                              | Contact del.              | User del.  |
| -------------------------------------- | ------------------------------------------------- | ------------------------- | ---------- |
| `crmDeal.name` (`:18`)                 | FT (often names a person/company)                 | kept                      | kept       |
| `crmDeal.description` (`:31`)          | FT                                                | kept                      | kept       |
| `crmDeal.amount/currency/…` (`:27-30`) | — (financial, linked to person via deal contacts) | kept                      | kept       |
| `crmDeal.ownerUserId` (`:32-37`)       | PR                                                | kept                      | `set null` |
| `crmDealContact.contactId` (`:64-69`)  | PR                                                | **cascade** (row deleted) | —          |
| `crmDealContact.role` (`:70`)          | FT (short)                                        | cascade                   | —          |

### 2.4 `crmActivity` (system timeline) — `src/modules/activities/schema.ts:38-63`

| Field                                                       | Cat.                                                                                                                         | Contact del.                                                                                        | User del.                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `contactId/companyId/dealId` (`src/core/schema.ts:109-136`) | PR                                                                                                                           | entries **of the contact** cascade                                                                  | —                                            |
| `type` (`:41`)                                              | —                                                                                                                            | —                                                                                                   | —                                            |
| `properties` (`:42`, `json`)                                | built-in: PR (user ids, contact ids); tracked: **FT, opaque JSON ≤ 16 KiB** (`src/modules/activities/validation.ts:117-122`) | cascade only for the contact's own entries; **deal entries keep `properties.contactId`** (see §3.1) | **user ids inside `properties` kept** (§3.2) |
| `occurredAt` (`:43`)                                        | —                                                                                                                            |                                                                                                     |                                              |
| `actorUserId` (`:44-48`, not indexed)                       | PR                                                                                                                           |                                                                                                     | `set null`                                   |

Built-in `properties` shapes: `src/core/activity-log.ts:58-86` — values of
changed fields are **not** copied (`crm.*.updated` stores field names only,
`:61-62`); owner changes store user ids (`:63-64, :73-74, :78-79`),
`crm.contact.linked/unlinked` store `userId` (`:65-67`),
`crm.deal.contact_linked/unlinked` store `contactId` (`:82-83`).
Retention: append-only, no TTL (`docs/architecture/lifecycle.md:175-178`).

### 2.5 `crmActivityRecord` (calls, meetings, emails, tasks) — `src/modules/activities/schema.ts:66-89`

| Field                                            | Cat. | Contact del.                               | User del.  |
| ------------------------------------------------ | ---- | ------------------------------------------ | ---------- |
| `title` (`:70`)                                  | FT   | **kept**                                   | kept       |
| `description` (`:71`)                            | FT   | **kept**                                   | kept       |
| `status/dueAt/completedAt/occurredAt` (`:73-77`) | —    | kept                                       | kept       |
| `ownerUserId` (`:78-83`)                         | PR   | kept                                       | `set null` |
| `contactId/companyId/dealId` (`:18-35`)          | PR   | **`set null`** (record kept, link cleared) | —          |

Documented caveat: `docs/architecture/activities.md:386-390`,
`docs/architecture/security.md:33-37`. Tested:
`tests/integration/relationships.test.ts:170` (record kept, `contactId:
null`). After the delete the record can no longer be found by
`contactId` (Fact: the only link is cleared).

### 2.6 `crmNote` — `src/modules/notes/schema.ts:17-41`

| Field                                  | Cat. | Contact del. | User del.  |
| -------------------------------------- | ---- | ------------ | ---------- |
| `content` (`:34`)                      | FT   | cascade      | kept       |
| `authorUserId` (`:29-33`, not indexed) | PR   | cascade      | `set null` |
| subject refs                           | PR   | cascade      | —          |

### 2.7 Tags — `src/modules/tags/schema.ts:35-109`

| Field                                          | Cat.                                                                                                          | Contact del.         | User del. |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------- | --------- |
| `crmTag.name/slug/description` (`:40-43`)      | — by convention ("labels, not a place for personal data", `docs/architecture/security.md:37-39`); could be FT | kept                 | —         |
| `crmContactTag.contactId` (`:53-57`)           | PR                                                                                                            | cascade              | —         |
| `crmCompanyTag.companyId`, `.tagId` (`:65-77`) | — (company, tag ids; no `scopeId`)                                                                            | kept (company kept)  | —         |
| `crmDealTag.dealId`, `.tagId` (`:79-91`)       | — (deal, tag ids; no `scopeId`)                                                                               | kept (deal kept)     | —         |
| `crmActivityRecordTag` (`:95-106`)             | —                                                                                                             | kept (activity kept) | —         |

### 2.8 Custom attributes — `src/modules/custom-attributes/schema.ts:28-65`

| Field                                                          | Cat.                                                            | Contact del.                                                     | User del. |
| -------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- | --------- |
| `crmAttributeDefinition.key/label/options` (`:33-37`)          | — (schema of app-defined fields)                                | kept                                                             | —         |
| `crmAttributeValue.valueString/Number/Boolean/Date` (`:53-56`) | **any category** (app-defined; may be DI, CD, special category) | cascade (`subjectReferenceFields`, `src/core/schema.ts:109-136`) | kept      |

### 2.9 `crmSegment` — `src/modules/segments/schema.ts:10-30`

| Field                                     | Cat.                                                                                                                                                                                           | Contact del. | User del.  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------- |
| `name/description` (`:16-17`)             | FT                                                                                                                                                                                             | kept         | kept       |
| `filter` (`:18`, json)                    | FT/DI possible: a filter may contain literal e-mails, names or contact ids (`email` etc. are queryable, `src/core/query/engine.ts:93-95`; values ≤ 255 chars, `src/core/query/types.ts:72-73`) | kept         | kept       |
| `createdByUserId` (`:19-23`, not indexed) | PR                                                                                                                                                                                             | kept         | `set null` |

### 2.10 Webhook models — `src/modules/webhooks/schema.ts:24-96`

| Field                                                                                  | Cat.                                                                                                                                                                | Contact del.            | User del.  | Retention                                                                                                                                             |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crmWebhook.url` (`:29`)                                                               | — (recipient address; identifies the third party)                                                                                                                   | —                       | —          | until deleted                                                                                                                                         |
| `crmWebhook.description` (`:30`)                                                       | FT                                                                                                                                                                  | —                       | —          | until deleted                                                                                                                                         |
| `crmWebhook.events` (`:31`)                                                            | —                                                                                                                                                                   |                         |            |                                                                                                                                                       |
| `crmWebhook.secret/previousSecret` (`:33-34`)                                          | — (encrypted secret)                                                                                                                                                |                         |            |                                                                                                                                                       |
| `crmWebhook.createdByUserId` (`:37-41`)                                                | PR                                                                                                                                                                  | —                       | `set null` |                                                                                                                                                       |
| `crmOutbox.payload` (`:50`, json `{json:"…"}`, `src/modules/webhooks/outbox.ts:33-34`) | **copy of the full event payload**: DI, CD, FT, PR (see §3.3)                                                                                                       | **kept**                | **kept**   | until `crmPruneWebhookEvents` (manual; default age 30 d, `src/modules/webhooks/maintenance.ts:124`; `failed` rows kept unless `includeFailed`, `:33`) |
| `crmOutbox.lastError` (`:56`)                                                          | — (sanitized, `src/modules/webhooks/delivery.ts:101-117`, `dispatcher.ts:212`)                                                                                      |                         |            |                                                                                                                                                       |
| `crmWebhookDelivery.eventId/event/status/responseStatus` (`:77-81`)                    | —                                                                                                                                                                   |                         |            | prune                                                                                                                                                 |
| `crmWebhookDelivery.lastError` (`:82`)                                                 | — (sanitized string: `HTTP nnn`, timeout, network error code, "webhook disabled/deleted"; `delivery.ts:101-117,141-145`, `service.ts:224`, `dispatcher.ts:282-290`) |                         |            | prune                                                                                                                                                 |
| `crmWebhookDelivery.outboxId` (`:71-76`)                                               | —                                                                                                                                                                   | cascade with outbox row |            |                                                                                                                                                       |

Webhook delete cascades its deliveries but **not** the outbox rows; those rows are then removed by a **default** prune, because no delivery references them any more (verified by execution: `tests/audit/privacy-round1-evidence.test.ts:155`)
(`src/modules/webhooks/service.ts:235-262`); disabling cancels pending
deliveries (`service.ts:211-226`), whose rows (and the referenced outbox
payload) are then kept by a default prune (`canceled` needs
`includeFailed`, `maintenance.ts:185-197`).

### 2.11 Data outside the database

- **Logs** (Better Auth logger): fan-out/delivery failures log event id /
  delivery id and an error class/code only (`src/modules/webhooks/dispatcher.ts:200-204,385-389,344-348`);
  failing event handlers and hooks are logged with name and the thrown
  error object (`src/core/events.ts:388-399`, `src/core/hooks.ts:511-517,614`); MongoDB index preparation logs the driver error object (`src/core/mongodb.ts:46`);
  invalid hook results log field paths, not values (`hooks.ts:563-567`);
  invalid list constraints log a reason built from keys only
  (`src/core/access.ts:289`, `src/core/list-constraint.ts:111-137`).
  Tested: `tests/integration/webhooks.test.ts:583` ("logs fan-out failures
  without payloads or driver messages"). Assumption: an application's own
  handler/hook error message may contain PD; the library passes it through.
- **Error responses**: fixed messages without record data
  (`docs/architecture/security.md:43-48`); query errors echo field names and
  operators, not values (`src/core/query/engine.ts:156-255`).
- **URLs**: `crmListContacts` is `GET` with an `email` query parameter
  (`src/modules/contacts/endpoints.ts:93-94`, `validation.ts:96`;
  `docs/api/api-design.md:60`), so an e-mail address can appear in request
  URLs (reverse-proxy/access logs, browser history). List cursors are
  base64url JSON carrying the last row's sort value
  (`src/core/listing.ts:45-49,188-193`); for name-sorted lists (companies,
  deals, `src/core/query/engine.ts:101,108`) the cursor contains that
  name, unencrypted.
- **Client package** (`src/client/index.ts:42-65`): type-only reference to
  the server plugin, error codes and `crmContactDisplayName`; stores and
  sends nothing itself. Server-only endpoints are absent from the client
  (ADR 0028 decision 1).

## 3. Copies of personal data (where a datum lives besides its home row)

### 3.1 Contact ids after contact deletion (Fact)

- `crmActivity.properties.contactId` of **deal** timeline entries
  `crm.deal.contact_linked/unlinked` (`src/modules/deals/service.ts:589-595,640-646`):
  the entry's subject is the deal, so it does not cascade with the contact.
- `crmOutbox.payload` of every earlier event about the contact (§3.3).
- `crmSegment.filter` if a filter used the contact's id/email (§2.9).

### 3.2 Better Auth user ids after user deletion (Fact; known as H-4 in `docs/roadmap/0.1.2-quality-plan.md:81`, still open)

- `crmActivity.properties.{from,to}` of `crm.{contact,company,deal}.owner_changed`
  and `properties.userId` of `crm.contact.linked/unlinked`
  (`src/core/activity-log.ts:63-79`; written e.g. at
  `src/modules/contacts/service.ts:327-334,567-572`). Evidence that ids are
  stored: `tests/integration/companies.test.ts:530`. No test covers them
  after user deletion.
- Tracked `properties` may hold anything the app put there (FT).
- `crmOutbox.payload`: `ownerUserId`, `linkedUserId`, `authorUserId`,
  `actorUserId`, `userId` of `contact.linked/unlinked` (§3.3).

### 3.3 Event payloads (in-process handlers and `crmOutbox.payload`)

Payload shapes: `src/core/events.ts:58-131`. Written to the outbox only if
an enabled webhook of the scope subscribes to the event
(`src/modules/webhooks/outbox.ts:86-111`), serialized strictly
(`src/core/events.ts:219-270`), stored once and shared by all deliveries
(ADR 0034 decision 4).

| Event                                                         | PD in payload                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contact.created/updated/linked/unlinked` (`events.ts:60-68`) | **full contact row incl. custom attributes**: names, e-mail, phone, jobTitle, description, ownerUserId, linkedUserId (`src/modules/contacts/service.ts:337-344,589-591`); `updated` carries current values + changed field **names** |
| `contact.deleted` (`:64`)                                     | ids only                                                                                                                                                                                                                             |
| `company.*` (`:69-76`)                                        | full company row incl. attributes (`src/modules/companies/service.ts:173-175`)                                                                                                                                                       |
| `deal.created/updated/won/lost` (`:77-88`)                    | full deal incl. description, ownerUserId, attributes (`src/modules/deals/service.ts:220-221`)                                                                                                                                        |
| `deal.contactLinked/Unlinked` (`:85-86`)                      | deal id + contact id                                                                                                                                                                                                                 |
| `activity.created/updated` (`:90-92`)                         | full activity record: title, description, ownerUserId, links (`src/modules/activities/service.ts:220,369`)                                                                                                                           |
| `activity.tracked` (`:99`)                                    | full timeline entry incl. tracked `properties`, `actorUserId` (`src/modules/activities/tracking.ts:105`)                                                                                                                             |
| `note.created/updated` (`:101-103`)                           | note incl. `content`, `authorUserId` (`src/modules/notes/service.ts:128,228`)                                                                                                                                                        |
| `tag.assigned/unassigned` (`:116-118`)                        | tag + entity id                                                                                                                                                                                                                      |
| `segment.*` (`:126-130`)                                      | segment incl. `filter`                                                                                                                                                                                                               |
| `*.deleted`                                                   | ids only                                                                                                                                                                                                                             |

Envelope sent to the webhook URL: `{id,type,version,createdAt,scopeId,data}`
with `data` = stored payload verbatim (`src/modules/webhooks/delivery.ts:189-204`).
Test webhook (`crmTestWebhook`) sends only `{webhookId}`
(`src/modules/webhooks/service.ts:331-338`).

### 3.4 Lifecycle hooks (in-process, application code)

`before*`/`after*` hooks receive frozen copies of inputs and records
(`src/core/hooks.ts:31-45,140-150`); `contact.beforeDelete/afterDelete`
receive the contact **with attributes** (`src/modules/contacts/service.ts:801-805,833`).
Hook context has no database handle (`hooks.ts:119-133`). Data leaving
through hooks/handlers is under the deployer's control (Assumption: outside
the library's responsibility, for Legal).

## 4. Data flows

### 4.1 Inbound

| Flow                                                                                              | Surface                                                              | Trust               | Evidence                                                                                             |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| CRUD of contacts, companies, deals, activity records, notes, tags, attributes, segments, webhooks | HTTP `/crm/*` (session + `authorize` policy + server-resolved scope) | untrusted           | ADR 0011; `docs/architecture/security.md:1-17`; e.g. `src/modules/contacts/endpoints.ts:77-135`      |
| `crmTrackActivity` (opaque `properties` ≤ 16 KiB, depth 10)                                       | server-only, `crmTrustedAccess`, no policy                           | trusted server code | `src/modules/activities/endpoints.ts:68-69`, `tracking.ts:73-111`, `validation.ts:117-209`, ADR 0028 |
| Hook replacement input (`beforeCreate/beforeUpdate`)                                              | in-process                                                           | app code            | `src/core/hooks.ts:36-42`                                                                            |
| Better Auth `user` deletion                                                                       | DB hook                                                              | internal            | `src/plugin.ts:212-228`                                                                              |

### 4.2 Internal

```
HTTP / auth.api ─▶ service ─┬─▶ CRM tables (record)
                            ├─▶ crmActivity  (recordActivity: ids / field names; tracked: opaque JSON)
                            └─▶ crmEventWriter.record ─▶ crmOutbox.payload (same transaction, only if subscribed)
after commit: after* hooks ─▶ events handlers (in-process, full payload)
```
Evidence: `src/core/activity-log.ts:127-149`; `src/core/event-writer.ts:109-120,151-160`;
`src/modules/webhooks/outbox.ts:86-111`; `src/core/hooks.ts:42-45`.

### 4.3 Outbound

| Flow                                                                  | Recipient                                                                     | PD sent                                                                                            | Evidence                                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Webhook delivery (dispatcher, app-scheduled)                          | third-party HTTPS URL configured per scope by CRM users with `webhook:create` | full payloads per §3.3; signed HMAC; https only by default; no redirects; response bodies not read | `src/modules/webhooks/dispatcher.ts`, `delivery.ts:60-89,189-204`, `options.ts:306-309`, `docs/architecture/security.md:179-216` |
| Manual re-delivery (`crmRetryWebhookDelivery`, HTTP, `webhook:retry`) | same receiver as the original delivery                                        | the **stored** payload, even if its subject was deleted since (no subject check)                   | `src/modules/webhooks/service.ts:394-435`; tested (defect) `tests/audit/privacy-erasure-evidence.test.ts:74` (TGAP-02)           |
| In-process `events` handlers                                          | application code (may forward anywhere)                                       | full payloads                                                                                      | `src/core/events.ts:354-370`                                                                                                     |
| Lifecycle hooks                                                       | application code                                                              | records and inputs                                                                                 | `src/core/hooks.ts`                                                                                                              |
| Logs                                                                  | Better Auth logger                                                            | ids, error classes; app-thrown error objects                                                       | §2.11                                                                                                                            |
| HTTP responses                                                        | CRM operators (per policy)                                                    | records                                                                                            | ADR 0011/0018/0025                                                                                                               |

### 4.4 Write modes of the outbox (added in WP-04)

`webhooks.outbox` is `"transactional"` (default) or `"best-effort"`
(`src/modules/webhooks/options.ts:38-40`). In `"transactional"` mode the
outbox row is written in the transaction of the change; on an adapter
without transactions the writer refuses (`src/core/event-writer.ts:93`).
`"best-effort"` accepts such adapters, so the record write and its outbox
row are not atomic. Any erasure clean-up of the outbox inherits the same
property (TGAP-05).

### 4.5 Ordering of a contact deletion (added in WP-04)

```
crmDeleteContact
  ├─ beforeDelete hook (contact with attributes)
  ├─ transaction: version check → applyCrmDeleteActions (cascade/set null)
  │                → delete contact row → outbox row for contact.deleted (ids only)
  │                   ✗ earlier crmOutbox rows about the contact untouched (TGAP-01, 04)
  │                   ✗ their pending/failed deliveries untouched (TGAP-02, 03)
  ├─ afterDelete hook
  └─ in-process events handlers
```

Evidence: `src/modules/contacts/service.ts:793-834`.

## 5. Change log of this file

| Date       | By                  | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-05 | Orch. helper        | Initial version (static reading).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-12-06 | DX session (WP-04)  | Re-verified §1–§4 against `2533f41`. Corrected `outbox.ts` line references (file has 124 lines: `:33-34` encoding, `:86-111` subscription gate). Corrected the contact index reference (`contacts/schema.ts:72`, not `:77`). Added the default-prune behaviour after a webhook delete (§2.10, from audit round 1). Added the MongoDB logger call (§2.11), the manual re-delivery flow (§4.3), outbox write modes (§4.4) and delete ordering (§4.5). No other fact found wrong in a sample of 12 references (event-writer, plugin user hook, deal timeline, tracking limits, list endpoint, prune defaults, retry, relationships). |
| 2026-12-06 | DX session (WP-04d) | §2.7: `crmCompanyTag` and `crmDealTag` listed explicitly (AUD-015-D05 item 4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
