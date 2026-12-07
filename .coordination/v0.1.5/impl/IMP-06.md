# IMP-06 — `crmExportContactData` (server-only contact export)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (SQLite, memory,
PostgreSQL 16.15 local; MySQL and MongoDB → IMP-14) · submitted for
**audit** (new code)

Requirement ids: LEG-002, R-05, DSR-01/02, M-1, M-6 · findings P04, RR-08,
RR-11, TGAP-10 · legal §24 (Q1–Q9, deals), AQ-06, F-5 · D-41.
Implementation id: TECH-160.

## Call

`auth.api.crmExportContactData({ body: { contactId, scopeId?, maxRecords? } })`

- Server-only: path-less `createAuthEndpoint` + `SERVER_ONLY_METADATA`,
  `crmTrustedAccess` (same guard as `crmEraseContact`); `authorize` not
  consulted. Read-only: no write, event or hook.
- `maxRecords`: positive integer, default 10,000, no upper cap.
- `404 CONTACT_NOT_FOUND` for another scope and for an unknown id,
  identical (status, body, message). Other failures:
  `500 CONTACT_EXPORT_FAILED` (new code), logging only the error class name.
- No schema change, no migration. v0.1.4 APIs unchanged (new endpoint and
  error code only). Types are not added to the public index (as for
  `crmEraseContact`).

## §24 Musts → where

| #   | Must                                                                                     | Code / docs / test                                                                                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | flag, not 413; default 10,000, no cap; per section; docs                                 | `section()` keeps `max + 1`, cuts, sets `truncated`; `complete` = no section truncated; tests at max−1/max/max+1, 0, webhook section, 230 rows past one page; docs "Size and completeness"                                |
| 2   | erased events: no content, `erasedEventCount`, recipients listed                         | `webhookSections`: markers go to `erasedEvents` (`eventId`, `event`, `createdAt`, `recipients` only); test "erased events"                                                                                                |
| 3   | recipients origin + path + `webhookId` + `description`; Should: deployer names recipient | superseded by R1: `crmExportOrigin`, origin only (see R1); docs paragraph "Recipients"                                                                                                                                    |
| 4   | timeline `contactId` only; docs on `properties` mentions                                 | `section(... activity, contactId)`; exclusion list                                                                                                                                                                        |
| 5   | exclusion list ("search yourself")                                                       | `docs/architecture/contacts.md` "Not in the export"; completeness test checks the phrases                                                                                                                                 |
| 6   | no content logged; error codes only                                                      | tests: a successful export logs nothing; a failure logs neither data, contact id nor the database message                                                                                                                 |
| 7   | never "complete Art. 15 response"                                                        | docs say "raw material … not a response ready to hand over"                                                                                                                                                               |
| 8   | server-only + test                                                                       | HTTP test (three candidate paths → 404; endpoint has no `path`); type test: client has no `export`/`exportData`/`erase`                                                                                                   |
| 9   | 404 parity; same contact id in two scopes                                                | test compares the two rejections deep-equal; another scope's rows carrying this contact id are absent; that scope's own export of its contact holds only its rows (contact ids are primary keys, so the row is per scope) |
| 10  | completeness against the inventory                                                       | test parses every `### \`crm…\``store of`docs/legal/data-inventory.md`; each is mapped to an export section or a documented exclusion; the map must equal the inventory (a new store fails the test)                      |
| 11  | AQ-06 separate fields; no dedup; separate queries documented                             | rows as stored (`authorUserId`, `actorUserId`, `ownerUserId`, `properties`); test with two identical notes; docs "Consistency"                                                                                            |
| 12  | deals                                                                                    | **Included** (see below)                                                                                                                                                                                                  |

**Deals (item 12): included.** `name`, `pipeline`, `stage`, `status`,
`amount`, `currency`, `expectedCloseDate`, `closedAt` plus the link `role`,
and the contact's company `name`. Reason: §24 shows these are about the
person when the deal is with a private customer, they are cheap to read
(one scoped `in` query), and AQ-06 chose "include whole, deployer reviews".
Left out and listed as "search yourself": deal `description`, owner and
custom attributes (free text or other people's data), and every company
field but its name.

**F-5:** the docs say to verify identity before calling (pointer to the
privacy guide, IMP-09).

## Isolation

Every read carries the trusted scope: contact (`id` + scope, then a
`scopeId` check), list sections (scope in `where` and a row filter),
outbox (same), deliveries (`outboxId in …` + scope), webhooks, tags, deals,
company (`id in …` + scope). Join tables (`crmContactTag`,
`crmDealContact`, `crmActivityRecordTag`) have no `scopeId`; they are read
only by the ids of the scope-checked contact or records, and the rows they
point to are read with the scope again.

## Findings to report (not worked around)

1. **Deleting a webhook deletes its delivery rows** (`crmWebhookDelivery.webhookId`
   is `onDelete: "cascade"`, applied by `deleteWebhook`). The export can
   then no longer list that webhook as a recipient, also for erased
   events. §24 Q3 relies on "the delivery rows were kept (AQ-01)", which
   holds for erasure, not for webhook deletion or pruning. Documented
   ("keep your own record of past recipients if you delete webhooks or
   prune") and tested; no code changed. Decision for Legal/Orchestrator.
2. **After a contact is deleted the export answers 404**, so the recipients
   of its erased events cannot be listed through this call (the delivery
   rows stay, keyed by outbox id). `erasedEvents` therefore only appears
   for a live contact with markers (legacy or imported data). Noted for
   Legal; no code changed.

## Tests

`tests/integration/contact-export.test.ts` (per adapter kind):

| Group        | Cases                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| sections     | every section filled; recipients with stripped URL; only in-scope events; no URL secret; JSON round trip; section counts                         |
| AQ-06 / Q5   | other people's fields kept separate; two identical notes both listed                                                                             |
| isolation    | another contact's rows and another scope's rows naming the contact (note, record, timeline, outbox) absent; that scope gets 404 for this contact |
| 404 parity   | other-scope contact vs unknown id: deep-equal rejection; the other scope's own export holds only its rows                                        |
| erased       | markers excluded, counted, recipients listed with status and `deliveredAt`, no old text                                                          |
| recipients   | deleting a webhook removes it as recipient (finding 1)                                                                                           |
| truncation   | max−1, max, max+1, 0 notes; webhook events cut per section; 230 rows past one page in order; `maxRecords: 1_000_000`                             |
| validation   | `maxRecords` 0, −1, 1.5 → 400; foreign `scopeId` → 400 `INVALID_SCOPE`                                                                           |
| modules      | disabled modules give empty sections                                                                                                             |
| errors, logs | adapter failure → 500 `CONTACT_EXPORT_FAILED`, log holds no data, id or database message; a successful export logs nothing                       |
| server-only  | no HTTP route; endpoint has no path                                                                                                              |
| helpers      | `crmExportOrigin` (R1): query, fragment, credentials, bare origin, invalid, undefined                                                            |
| completeness | inventory stores = coverage map; each exclusion named in the docs; every §24 exclusion phrase present                                            |

`tests/type-tests/contacts.test-d.ts`: client has no `export`,
`exportData`, `erase`, `exportContactData`; server input typed.

Mutation checks (each reverted; `export.ts` restored byte-identical):

| Mutation                                              | Result           |
| ----------------------------------------------------- | ---------------- |
| full URL kept                                         | 8 of 46 fail     |
| truncation flag never set                             | 4 fail           |
| `complete` always `true`                              | 4 fail           |
| erased events' recipients dropped                     | 2 fail           |
| erased marker exported as a live event                | 2 fail           |
| raw error rethrown (no 500 wrap)                      | 2 fail           |
| error message logged                                  | 2 fail           |
| deal content dropped                                  | 2 fail           |
| list sections: no scope `where` **and** no row filter | 2 fail           |
| contact: no scope `where` **and** no `scopeId` check  | 4 fail           |
| outbox: no scope `where` **and** no row filter        | 2 fail           |
| any **one** scope layer removed alone                 | 0 fail (survive) |

The single-layer survivors are expected: each scope check has a second,
independent layer (query filter and row filter), so removing one does not
change behaviour; removing both is caught.

## Docs and changeset

- `docs/architecture/contacts.md` "Exporting a contact's data": call,
  raw-material warning, identity (F-5), server-only, errors, no logging,
  field table, recipients (and finding 1), AQ-06, no dedup, size and
  completeness, consistency, "Not in the export (search yourself)".
- `.changeset/contact-data-export.md`: `patch` (D-18, not
  maintainer-confirmed).
- IMP-08/IMP-09 guide text is not part of this package.

## Commands run

| Command                                                          | Result                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run tests/integration/contact-export.test.ts`  | 46 passed (sqlite + memory)                                                                                                                                                                 |
| `pnpm test`                                                      | 86 files (2 skipped); 2514 passed, 21 skipped                                                                                                                                               |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PostgreSQL 16.15, local) | 86 files (2 skipped); 2514 passed, 21 skipped                                                                                                                                               |
| skipped by name                                                  | `tests/perf/erasure-latency.test.ts` 8, `tests/perf/erasure-phases.test.ts` 8 (`CRM_PERF` gate), `custom-attributes` 1, `lifecycle-cas` 2, `version-counter` 2: all pre-existing, unchanged |
| `pnpm test:types`                                                | 14 files, 96 passed                                                                                                                                                                         |
| `pnpm lint` / `pnpm typecheck`                                   | clean / exit 0                                                                                                                                                                              |

## R1 — export URL origin only (AUD-015-A09; D-50, D-52)

Status: **TESTED**, for re-audit (criterion: probe 1 inverted).
Requirements: LEG-002, RR-11; Legal §24 Q8, §24.2.

| Deliverable                                    | Where                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. origin only                                 | `src/modules/contacts/export.ts`: `crmExportUrl` → **`crmExportOrigin`**, returns `new URL(value).origin` (`null` for an opaque origin such as `data:` and for invalid input)                                                                                                                                             |
| 1. tests                                       | `tests/integration/contact-export.test.ts`: helper cases (query, credentials, fragment, port, `/services/T0/B0/<token>`, bare origin, `data:`, invalid, undefined) and one case asserting no path, query, fragment or user info; integration expectations now the origin; the JSON of a full export contains no `/crm/in` |
| 2. probe 1 inverted                            | `tests/audit/imp06-export-probes.test.ts`: only the assertion changed, to `.not.toContain(PATH_TOKEN)` (title and setup unchanged)                                                                                                                                                                                        |
| 3. docs + changeset                            | `docs/architecture/contacts.md` "Recipients": "origin only: scheme, host and port"; path left out because it can carry a credential; deployer names the recipient's organization or category (Q8 MUST, §24.2); `.changeset/contact-data-export.md`                                                                        |
| 4. naming                                      | field stays `url` (the probe reads `.url`, and the field still holds the URL's origin; docs say "origin only"); the helper is renamed to `crmExportOrigin` (not in the public index)                                                                                                                                      |
| No opt-in flag; no "erased-events-only" export | none added (D-50, D-52; F-12 is future)                                                                                                                                                                                                                                                                                   |

Mutation (reverted; `export.ts` restored from backup): helper returns
origin + pathname again → **14 of 56 fail**, including probe 1 on both
adapter kinds, both integration expectations and every helper case.

R1 commands: `pnpm test` and `CRM_TEST_ADAPTERS=postgres pnpm test`: 90 files
(2 skipped), 2598 passed, 21 skipped; `pnpm test:types` 97 passed; lint and
typecheck exit 0. Export test file + probes: 56 passed.

## F1 — recipient field `url` → `origin` (D-57, D-58; Legal §24.3)

| Item              | Where                                                                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| type              | `CrmContactExportRecipient.origin: string \| null` (was `url`) in `src/modules/contacts/export.ts`; the builder sets `origin`                                                                                                                        |
| integration tests | `tests/integration/contact-export.test.ts`: the two recipient expectations use `origin`                                                                                                                                                              |
| audit probe       | `tests/audit/imp06-export-probes.test.ts`: accessor `.url` → `.origin` only; assertion and title unchanged                                                                                                                                           |
| type test         | `tests/type-tests/contacts.test-d.ts` "names a recipient by its origin, never a url": `origin` is `string \| null`, no `url`, for live and erased events' recipients and the exported type. Mutation: field back to `url` → 1 of 98 type tests fails |
| docs              | `contacts.md` "Recipients": `origin` field; Legal §24.3 SHOULD sentence "If a receiver's host name itself contains a secret, remove it before you hand the export over."; `erasure.md` §4 names `webhookId`, `origin`, `description`                 |
| changeset         | `.changeset/contact-data-export.md`: `origin`                                                                                                                                                                                                        |

Breaking only against unreleased code (the field is new in 0.1.5).
