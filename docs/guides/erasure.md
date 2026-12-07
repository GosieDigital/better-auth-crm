# Erasing a person

What the CRM deletes, changes and keeps when you erase a contact, and what
you must do yourself. Every row below names the test (`file` › "test name")
or the code that shows the behaviour; `tests/unit/erasure-contract-docs.test.ts`
checks that each cited test still exists under that name.

This page describes the library's behaviour. Whether an erasure request
must be honoured, and which data may be kept for a legal reason, is your
decision as the controller.

## 1. Which call

| Call                                                     | Use it when                                                                                                                                                                                                                      |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crmDeleteContact` (HTTP and client, `contact:delete`)   | an operator removes a contact. Its activity records stay, with their text, unlinked from the contact.                                                                                                                            |
| `auth.api.crmEraseContact` (server-only, trusted scope)  | you act on an erasure request. With `activityRecords: "erase"` (the default) it also deletes or redacts the contact's activity records; it also completes an erasure that failed, and erases events of contacts deleted earlier. |
| `auth.api.crmExportContactData` (server-only, read-only) | you answer an access request first (see [contacts.md](../architecture/contacts.md#exporting-a-contacts-data-crmexportcontactdata-server-only)).                                                                                  |

`crmDeleteContact` detaches the contact's activity records and keeps their
text (`tests/audit/privacy-erasure-evidence.test.ts` › "crmDeleteContact
documented behaviour (AUD-015-P02): activity records are detached and keep
their text"). Prefer `crmEraseContact` whenever the contact's activity
records may hold the person's data. `activityRecords: "keep"` is the
supported way to keep them: a retention exception you must assess and
justify (for example a legal retention duty); it is not an erasure of that
text. Do not rely on a `beforeDelete` or `beforeUpdate` hook as a retention
hold: it covers only the records that existed when the call started
(section 6).

Neither call is reachable over HTTP. Never wire `crmEraseContact` or
`crmExportContactData` to a route without your own authentication and
authorization: they do not consult the `authorize` policy.

## 2. What happens to each store

"Delete" is `crmDeleteContact`; "Erase" is `crmEraseContact` on a contact
that still exists. Both run the same delete; "Erase" adds the activity
record step.

| Store                                                           | Delete                                                                                                             | Erase                                                                                                           | What remains, and what you do                                                                                                                                                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| contact row, custom attribute values                            | deleted                                                                                                            | deleted                                                                                                         | nothing                                                                                                                                                                                           | `tests/integration/contacts.test.ts` › "deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes"; `tests/integration/custom-attributes.test.ts` › "removes values with their record and with their definition"                                                                                                                                                           |
| notes about the contact, its timeline entries, tag assignments  | deleted                                                                                                            | deleted                                                                                                         | nothing                                                                                                                                                                                           | `tests/integration/contacts.test.ts` › "deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes"                                                                                                                                                                                                                                                                         |
| deal links (`crmDealContact`)                                   | deleted; the deal stays                                                                                            | deleted; the deal stays                                                                                         | the deal's own fields, if they describe the person                                                                                                                                                | `tests/integration/deals.test.ts` › "removes the link, not the deal, when the contact is deleted"                                                                                                                                                                                                                                                                                                             |
| activity records linked to the contact                          | **kept with their text**; `contactId` set to `null`                                                                | `"erase"`: deleted if linked only to the contact; else title `"[erased]"`, description and contact link cleared | Delete detaches the records and keeps their text, as does `"keep"`; the CRM can no longer find them by contact. Find them by date, owner, company or deal, or by searching their text (section 6) | `tests/audit/privacy-erasure-evidence.test.ts` › "crmDeleteContact documented behaviour (AUD-015-P02): activity records are detached and keep their text" › "keeps title/description and clears contactId, so the record can no longer be found by subject"; `tests/integration/contact-erasure-activity-records.test.ts` › "default (erase): deletes sole-subject records, redacts and detaches shared ones" |
| stored webhook events about the contact (outbox, section 3)     | payload replaced by `{ "erased": true, "subject": { "type": "contact", "id": "…" } }`; pending deliveries canceled | the same                                                                                                        | copies already delivered to receivers (section 4)                                                                                                                                                 | `tests/integration/contact-erasure.test.ts` › "T-ERASE-OUTBOX: redacts every in-scope event, cancels pending deliveries, keeps the rest"                                                                                                                                                                                                                                                                      |
| other stored events                                             | kept                                                                                                               | kept                                                                                                            | ids, and segment filters (below)                                                                                                                                                                  | `tests/unit/erasure-classification.test.ts` › "matches the legal register §16.6 exactly"                                                                                                                                                                                                                                                                                                                      |
| delivery rows                                                   | kept (they record who received data); pending ones canceled                                                        | the same                                                                                                        | ids, status and times; removed by pruning or with their webhook                                                                                                                                   | `tests/integration/contact-erasure.test.ts` › "T-ERASE-OUTBOX: redacts every in-scope event, cancels pending deliveries, keeps the rest"                                                                                                                                                                                                                                                                      |
| notes and activity records on a company or deal                 | kept                                                                                                               | kept                                                                                                            | text that mentions the person: search and edit it yourself                                                                                                                                        | `tests/integration/relationships.test.ts` › "deleting a contact applies exactly the declared actions"                                                                                                                                                                                                                                                                                                         |
| timeline entries of deals and companies                         | kept; `properties` can hold the contact's id (earlier deal links)                                                  | the same                                                                                                        | an id only; find by id if you must remove it                                                                                                                                                      | `tests/audit/privacy-round1-evidence.test.ts` › "crm.deal.contact_linked still references the contact after crmDeleteContact"; `src/core/activity-log.ts`                                                                                                                                                                                                                                                     |
| segments (`crmSegment`) and their `segment.*` events            | kept                                                                                                               | kept                                                                                                            | a filter that names the person: update or delete the segment, then prune (section 5)                                                                                                              | `src/modules/segments/schema.ts` (no reference to a contact); `tests/unit/erasure-classification.test.ts` › "matches the legal register §16.6 exactly"                                                                                                                                                                                                                                                        |
| linked Better Auth user (`linkedUserId`), owner (`ownerUserId`) | **not deleted**                                                                                                    | not deleted                                                                                                     | the user, sessions and accounts: delete the user with Better Auth if the request covers them                                                                                                      | `tests/integration/contacts.test.ts` › "deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes"                                                                                                                                                                                                                                                                         |
| another scope                                                   | untouched                                                                                                          | untouched                                                                                                       | —                                                                                                                                                                                                 | `tests/integration/contacts.test.ts` › "deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes"; `tests/integration/contact-erasure.test.ts` › "(d) scope isolation without a contact row: another scope's rows are untouched"                                                                                                                                          |

An unauthorized delete changes nothing (`tests/integration/contact-erasure.test.ts`
› "erases nothing when the delete is not authorized"). Repeating an erasure
changes nothing and does not fail
(`tests/integration/contact-erasure.test.ts` › "is idempotent: repeating
the erasure changes nothing and does not fail").

Stored webhook events and delivery rows stay until you prune them:
**nothing is pruned unless you schedule it** (see
[retention.md](retention.md#nothing-is-pruned-unless-you-schedule-it)).

## 3. Stored webhook events

With the webhooks module, every event a webhook subscribes to is stored in
the outbox until it is pruned. The events about a contact (the "in-scope"
set) are:

- `contact.created`, `contact.updated`, `contact.linked`,
  `contact.unlinked`;
- `note.created`, `note.updated` of a note about the contact;
- `activity.created`, `activity.updated`, `activity.tracked` of an activity
  record or timeline entry about the contact.

Their payloads are replaced by the erasure marker, and pending deliveries
are canceled. Every other event is kept as stored: events that carry ids
only (`contact.deleted`, `deal.contactLinked`, `tag.assigned`,
`lifecycle.stageChanged`, `*.deleted`, …), events about companies and deals,
and `segment.*` events (`tests/unit/erasure-classification.test.ts` ›
"matches the legal register §16.6 exactly"). The match is structural (the
contact id in the payload), not a text search
(`tests/unit/erasure-classification.test.ts` › "is a structural match, not
a text search").

**Erasure takes precedence over at-least-once delivery.** After a contact
is deleted or erased, its pending events may not be delivered: undelivered
events of the contact are canceled, never sent, and a retry is refused
with `409 WEBHOOK_EVENT_ERASED`
(`tests/audit/privacy-erasure-evidence.test.ts` › "redacts a deleted
contact's name/email/phone and refuses a retry"). A receiver can therefore
get `contact.deleted` for a contact whose earlier events it never received.

### Outbox modes: use `"transactional"`

| Mode                            | When events are erased                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"transactional"` (recommended) | in the delete's transaction, together with the contact; a failure rolls everything back. Needs an adapter with real transactions.                                                                                                                                                                                                                                                      |
| `"best-effort"`                 | before the transaction, and again after it (a "final pass"). A failure is reported as `500 CONTACT_ERASURE_FAILED`, never success. A call that fails after the hook pre-check can leave the contact in place with its events already erased (`tests/audit/imp05-activity-erasure-probes.test.ts` › "a 409 RECORD_CONFLICT leaves the contact; a repeated call completes the erasure"). |

We recommend `"transactional"` if you are subject to the GDPR, the Swiss
DSG or a similar law: there is no window in which the contact is deleted
but its events are not.

In both modes:

- An event written for the contact after the erasure, or fanned out while
  it ran, is never sent and is redacted by the next dispatcher run
  (`tests/integration/contact-erasure.test.ts` › "M-3 (a): an event written
  for the contact after the final pass is never sent and is redacted";
  › "AUD-015-A01: an event committed and fanned out inside the erasure
  window is never sent"; › "M-3 (b): erasure while a fan-out holds its
  lease: the fan-out is undone and nothing is sent"). So a stored copy can
  exist briefly after a successful call, but it is not sent.
- **The check-to-send window.** Each delivery checks, just before its
  request starts, that the contact still exists. A request already past
  that check when the erasure commits is still sent once; its outcome is
  discarded and it is never retried (`tests/integration/contact-erasure.test.ts`
  › "AQ-02: erasure after the final pre-send check: the outcome is
  discarded and never retried"). An erasure that commits between a
  delivery's claim and its payload read sends nothing
  (`tests/integration/contact-erasure.test.ts` › "concurrency: erasure
  between the attempt's claim and its payload read sends nothing").

## 4. Receivers

Data already delivered to a receiver is outside the CRM: erasing the
contact does not erase the receiver's copy.

A receiver learns of an erasure only through `contact.deleted`, which
carries ids only, and only if its webhook subscribes to `contact.deleted`
or `"*"`:

- `contact.deleted` reaches only webhooks subscribed to `contact.deleted`
  or to `"*"`. Creating or updating a webhook that receives contact data
  without one of these logs a warning
  (`tests/integration/webhook-erasure-warning.test.ts` › "warns once with
  the webhook id and the in-scope event names only"), and so does
  re-enabling a disabled webhook with such a stored subscription (same
  file › "warns once, with the webhook id only, when a disabled webhook
  with an unsafe stored subscription is re-enabled"). Webhooks created
  before 0.1.5 are not checked otherwise: review their subscriptions by
  hand.
- A webhook that was disabled or deleted, or that was re-subscribed so it
  no longer receives `contact.deleted`, after it received the contact's
  data, gets no `contact.deleted` either.
- Tell every other receiver of the person's data about the erasure
  yourself (GDPR Art. 19 asks the controller to inform recipients).
- Watch for the warning `crmCreateWebhook` and `crmUpdateWebhook` log for
  such a subscription, and subscribe the webhook to `contact.deleted`.

### `reason: "erasure"` on `contact.deleted`

Since 0.1.5, `contact.deleted` carries `{ contactId, scopeId, reason?:
"erasure" }`. The field is optional:

- `reason: "erasure"` means only that `crmEraseContact` recorded the event
  (`tests/integration/contact-deleted-reason.test.ts`).
- It is absent on every other path, including `crmDeleteContact`. The key
  is then missing, not `null`, so receivers built for 0.1.4 see the same
  payload as before.
- Its absence does **not** mean that the receiver may keep the contact's
  data, nor that no erasure request exists. A controller can answer an
  erasure request with `crmDeleteContact` and handle the remaining records
  itself; that event has no `reason`. A `contact.deleted` without `reason`
  is no weaker signal: both calls delete the contact and erase its stored
  webhook events. `crmDeleteContact` keeps the text of activity records
  (section 6), so it is not a complete erasure on its own.
- The field is a help for telling recipients, not a notification under
  GDPR Art. 19. Telling recipients of an erasure remains the controller's
  duty, also for receivers that are not subscribed to `contact.deleted`
  (above).

**A receiver can get `contact.deleted` more than once for one contact.** When a
contact was deleted with `crmDeleteContact` and its `contact.deleted` is
still stored, a later `crmEraseContact` with that id records a second
`contact.deleted`, this time with `reason: "erasure"`. A repeated call
records nothing more while that event is still stored in the outbox. Once
pruning has removed it ([retention guide](retention.md)), a repeated
`crmEraseContact` records and delivers another `contact.deleted` with
`reason`. The events arrive in either order;
delivery order is not guaranteed (`tests/integration/contact-deleted-reason.test.ts`
› "crmEraseContact after crmDeleteContact: a stored event without reason →
a second one with reason (D-105, R-31-S1)" and "case 2 in the other order:
the event with reason arrives first, the one without it on a later retry
(D-105)"). Receivers must already be idempotent (at-least-once delivery):
handle every one of them. The one with `reason` is not an error, and the
one without it is not a request to keep the data.

Delivery rows show which webhook received which event; the export lists
them as recipients, by `webhookId`, `origin` (scheme, host, port) and
`description`, never the full URL. That history is limited by retention: pruning deletes
old delivery rows, and deleting a webhook deletes all of its delivery rows
(`tests/integration/contact-export.test.ts` › "deleting a webhook deletes
its delivery rows: it is no longer listed as a recipient (documented)"). **Before you
delete a webhook, record its URL, description and the period it was
active** (for example in your records of processing).

## 5. What you must find yourself

- **Segment filters.** A filter can hold a literal e-mail address or name,
  both in the segment and in earlier `segment.*` events. Erasing a contact
  touches neither. Update or delete the segment, then prune the outbox
  (older `segment.*` events keep the old filter until pruned; see
  [retention.md](retention.md)). Filter by ids, tags or attributes rather
  than by a person's e-mail or name where you can.
- **Notes and records on companies and deals** that mention the person.
- **Timeline entries** of deals and companies whose `properties` hold the
  contact's id, and timeline `properties` that keep a deleted Better Auth
  user's id.
- **Activity records detached by an earlier delete** (section 6).
- **Names you chose**: tag names, pipeline and stage names, and custom
  attribute definitions are kept, and events such as
  `lifecycle.stageChanged` and `tag.assigned` keep them. They should never
  name a person; if one does, rename it.
- **Ids of deleted Better Auth users** inside timeline `properties` and
  stored events (see "References to Better Auth users" in
  [security.md](../architecture/security.md#references-to-better-auth-users)).
- **Better Auth's data**: the linked user, sessions and accounts.
- **Your application's own tables, logs and backups.**

## 6. Activity records

`crmDeleteContact`, and every delete before 0.1.5, keeps the contact's
activity records with their text and clears their `contactId`. The CRM can
then no longer find them by contact: a later `crmEraseContact` with that id
changes none of them and reports `activityRecordsDeleted: 0` and
`activityRecordsRedacted: 0`. Those zeros mean "could not be found", not
"none existed" (`tests/integration/contact-erasure-activity-records.test.ts`
› "recovery after crmDeleteContact: records already detached are not
found (documented gap, Q2)"). Find such records another way, by date,
owner, company or deal, or by searching their text, and edit or delete them.

`crmEraseContact` with `"erase"` (the default):

- runs every affected record's `activity` `beforeDelete` / `beforeUpdate`
  hook before anything is written; a veto fails the call and nothing is
  written (`tests/integration/contact-erasure-activity-records.test.ts` ›
  "a %s veto fails the whole call before anything is written");
- erases records created after that check too, without a before-hook, so a
  before-hook used as a retention hold covers only records that existed
  when the call started (`tests/integration/contact-erasure-activity-records.test.ts`
  › "a record created after the pre-check is erased too, without a
  before-hook"). `"keep"` is the supported way to keep records;
- records `activity.deleted` (ids) and `activity.updated` (the redacted
  record, never the previous text)
  (`tests/integration/contact-erasure-activity-records.test.ts` › "events:
  activity.deleted carries ids only; activity.updated carries the new
  values and field names, never the old text"). The `afterDelete` /
  `afterUpdate` hooks receive the previous record in process: a hook that
  stores or forwards it keeps the erased text alive.

With `"keep"`, the records stay with their text, detached, and their stored
webhook events are still erased
(`tests/integration/contact-erasure-activity-records.test.ts` › "keep:
records stay with their text, detached; their outbox copies are still
erased (F-3)").

## 7. Failures and recovery

- A failed erasure is reported, never success: `500 CONTACT_ERASURE_FAILED`
  (no database message, no personal data), `409 RECORD_CONFLICT`, or a
  hook's veto (`tests/integration/contact-erasure.test.ts` › "failure
  injection: a database error during the erasure is a fixed 500 without
  PII, and a repeat completes").
- **A timed-out call has not succeeded.** Repeat it, or call
  `crmEraseContact` with the same id, until it reports success. Run erasure
  where it is not cut off by a request timeout, for example in a background
  job. Pruning on a schedule keeps its duration bounded (section 9,
  [retention.md](retention.md#nothing-is-pruned-unless-you-schedule-it)).
- **The same holds for the export.** A `500 CONTACT_EXPORT_FAILED` or a
  timeout of `crmExportContactData` means "repeat", never "nothing found".
- In the `"best-effort"` mode a failure can come after the contact row was
  deleted: in the final pass, or, on an adapter without transactions, in
  any step after the delete. The call still fails with
  `500 CONTACT_ERASURE_FAILED`, never success. Before it fails, the
  `afterDelete` hooks and the in-process `contact.deleted` handler run once
  (`tests/integration/contact-erasure.test.ts` › "H-1 (legal §18.3): a
  failed final pass still runs afterDelete hooks and in-process handlers,
  once"; › "the outbox-erasure step fails after the contact row is deleted:
  500, and the hook and handler run once"). One exception: if storing
  `contact.deleted` itself fails, the hooks run but the in-process handler
  does not, because there is no event to hand it (› "recording
  contact.deleted fails after the contact row is deleted: 500, the hook
  runs, the handler does not"). An `afterDelete` hook that throws is logged
  by error class only and does not stop the `500` (› "H-1: a throwing
  afterDelete hook does not hide the incomplete erasure"; › "an afterDelete
  hook that throws after the failure does not stop the 500 or the
  handler"). `crmEraseContact` with that id completes the erasure of its
  stored events and stores `contact.deleted` with `reason: "erasure"`
  unless one with that reason is already stored (› "(c) completes an
  erasure whose final pass failed after the contact delete").
- **After any `500 CONTACT_ERASURE_FAILED`, check that your own downstream
  cleanup ran for that contact id, and run it if not.** A repeated call
  completes the CRM's own erasure; it never runs your hooks or handlers
  again (› "the outbox-erasure step fails after the contact row is
  deleted: 500, and the hook and handler run once"). Do downstream cleanup
  in an `afterDelete` hook, which runs in every case above, or check it
  after every `500`. Hooks and handlers can therefore run in a call that
  fails: make them safe to run for a contact whose erasure is then
  repeated.
- **Success is not proof.** `crmEraseContact` succeeds for an id that
  matches nothing (`contactDeleted: false`, `eventsErased: 0`), for example
  a mistyped id (`tests/integration/contact-erasure.test.ts` › "§18.5: an id
  that matches nothing succeeds and says so"). Pass the id of the contact
  that was actually deleted and check the counts.

## 8. Contacts deleted before 0.1.5

Stored events of contacts deleted with an earlier version still hold their
data. They are erased when they are pruned, or when you call
`crmEraseContact` with that contact's id
(`tests/integration/contact-erasure.test.ts` › "(e) legacy residue: redacts
a contact deleted before 0.1.5 and records contact.deleted").

## 9. Cost and scale

An erasure reads every stored event of the scope to find the contact's
events, so its time grows with the number of events the scope retains, not
with the person's own data. The data export reads the whole scope's
outbox the same way: `maxRecords` limits what it returns, not what it
reads, so run it as a background job too.
Measured on one machine (4 vCPU, PostgreSQL 16 local, SQLite in memory),
median of three runs:

| Adapter    | Stored events in the scope | Delete (ms) |
| ---------- | -------------------------: | ----------: |
| SQLite     |                      1,000 |       45–77 |
| SQLite     |                     10,000 |   966–1,031 |
| PostgreSQL |                      1,000 |       74–85 |
| PostgreSQL |                     10,000 | 1,167–1,275 |
| memory     |                     10,000 | 5,585–5,981 |

On MySQL 8.4 and MongoDB 7.0 (the CI test containers, one run per row, not
a benchmark), the worst measured cases were:

| Adapter | Stored events in the scope | `"best-effort"` (ms) | `"transactional"` (ms) |
| ------- | -------------------------: | -------------------: | ---------------------: |
| MySQL   |                      1,000 |                  207 |                    128 |
| MySQL   |                     10,000 |               10,092 |                  9,644 |
| MongoDB |                      1,000 |                  272 |                    246 |
| MongoDB |                     10,000 |                7,276 |                  8,705 |

More than 99 % of that time is the search for the contact's events, before
the delete's transaction; the transaction itself took 12–35 ms.

Reproduce with `CRM_PERF=1 pnpm exec vitest run tests/perf` (add
`CRM_TEST_ADAPTERS=postgres`, `mysql` or `mongodb` for those databases;
the MySQL and MongoDB figures come from `tests/perf/erasure-phases.test.ts`).
Growth is more than linear, and steeper on MySQL and MongoDB. It was measured up to 10,000 stored
events per scope only. No duration is promised, and erasure is never
instant.

To keep it bounded, prune the outbox on a schedule, looping while
`hasMore` is `true` (see
[retention.md](retention.md#nothing-is-pruned-unless-you-schedule-it)):
pruning limits both the stored copies and the time an erasure or export
takes.

**The outbox index (0.1.5).** The scan reads the scope's events through
the index `crmOutbox_scopeId_createdAt_idx` on `crmOutbox` (`scopeId`,
`createdAt`). The figures above were measured without it. Better Auth 1.7
creates it with its migration (on MongoDB, when the application starts);
on Better Auth 1.6 you create it by hand
([upgrading guide](upgrading.md#014--015-one-new-outbox-index)). Before it
exists, erasure and export work but are not faster. With it, each page is
read in index order instead of being sorted again; the scan still reads
every stored event of the scope, so its time still grows with the number
of events the scope retains, and pruning still matters. Measured effect:
[upgrading guide](upgrading.md#what-was-measured).

**The figures above are not an upper bound.** Their seed recorded events in
batches of 200 created within one or a few milliseconds, so values were
shared in groups of up to 200. Reads grow when the stored events'
`createdAt` values are tied in many small groups throughout the outbox (two
or three events per value). Each group the scan meets ends a read: the scan
reads the group in `id` order and starts a new read after it, so a page
costs about two reads per tie group in it. Ordinary use produces such ties
(imports, bulk updates, batch jobs that record events within the same
millisecond), so do not assume that your outbox has none. In one run on
SQLite (10,000 events in one scope, one erasure), unique values needed 100
outbox reads, groups of two 10,199, groups of three 6,799 and groups of ten
2,199 (`.coordination/v0.1.5/impl/imp15/evidence/ties-sqlite.txt`). In a
separate measurement without the index, with every `createdAt` value shared
by three events, erasing from a scope of 10,000 events took 145 s on MySQL
in one run ([upgrading guide](upgrading.md#what-was-measured), which gives
the data shape). **Create the index before you rely on any of these
figures**, on every database.

## 10. Erase a person, step by step

1. Verify the requester's identity before you act. The CRM does not
   check who is asking: this is your process.
2. Decide what you must erase and what you may keep. Records under a
   retention exception you have assessed are kept with
   `activityRecords: "keep"`, not with a hook.
3. If access was also requested, **export first**:
   `crmExportContactData`. After the erasure the export can no longer find
   the contact.
4. `crmEraseContact({ contactId, scopeId })` with the default
   `activityRecords: "erase"`, or `"keep"` from step 2. Repeat until it
   reports success, and check `contactDeleted` and the counts (section 7).
5. Check segment filters: update or delete any segment whose filter names
   the person, then let pruning remove the older `segment.*` events
   (section 5).
6. Search what the CRM cannot attribute (section 5): notes and records on
   companies and deals, and records detached by earlier deletes
   (section 6).
7. If the contact had a linked Better Auth user (`linkedUserId`) and the
   request covers the account, delete that user with Better Auth. Its CRM
   references are cleared, and no CRM data is deleted with it
   (`tests/integration/relationships.test.ts` › "deleting a Better Auth
   user clears every CRM reference to it and deletes no CRM data").
8. Tell receivers that do not get `contact.deleted` (section 4), and handle
   your application's own copies and backups.
9. If the person is also one of your operators, the data they created as an
   operator (notes, records, timeline entries) carries their user id. See
   "References to Better Auth users" in
   [security.md](../architecture/security.md#references-to-better-auth-users).
