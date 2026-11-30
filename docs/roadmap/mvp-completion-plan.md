# MVP completion plan

> **Historical.** The MVP this plan describes was completed before `0.1.0`:
> B-01 timeline read API (#19), B-02 server-only tracking (#18), B-03 notes
> API (#20), B-04 keyset pagination (#17) and B-09 MySQL CI (#21) were
> merged, plus the contact → deals read `crmListContactDeals` (#22) found in
> a later sales-pipeline audit. B-12 (release readiness) is the `0.1.0`
> release PR. B-06 (getting-started walkthrough and example app) and B-08
> (renamed-models suite) were moved after `0.1.0`. The text below is the
> plan as written on 2026-11-28 and is not updated.

> **Status:** Assessment and plan, 2026-11-28. Nothing in this document is
> implemented by the PR that adds it. Identifiers such as `MVP-PR 3` and
> `B-03` are planning identifiers, not GitHub PR or issue numbers.
>
> **Baseline:** `main` at `e5e8e62` (PR #15 merged). Re-check this plan
> against `main` before starting each PR.

## Contents

1. [Executive summary](#1-executive-summary)
2. [Verified repository state](#2-verified-repository-state)
3. [MVP scope definition and evidence](#3-mvp-scope-definition-and-evidence)
4. [Feature inventory and status](#4-feature-inventory-and-status)
5. [Detailed gap analysis](#5-detailed-gap-analysis)
6. [Functional reliability assessment](#6-functional-reliability-assessment)
7. [Test coverage assessment](#7-test-coverage-assessment)
8. [Prioritized backlog](#8-prioritized-backlog)
9. [Sequential implementation roadmap](#9-sequential-implementation-roadmap)
10. [Post-MVP backlog](#10-post-mvp-backlog)
11. [MVP completion criteria](#11-mvp-completion-criteria)
12. [Decisions and unresolved questions](#12-decisions-and-unresolved-questions)

---

## 1. Executive summary

Most of the MVP is built. Contacts, companies, deals with pipelines,
configurable lifecycles, activity records (calls, meetings, emails, tasks),
tags, relationships, CRM scope and multi-tenancy, authorization with list
constraints, typed events and the client plugin all work. They have HTTP,
`auth.api` and client surfaces, integration tests on SQLite, the memory
adapter and PostgreSQL 16, and a Better Auth 1.6–1.8-beta matrix in CI.

Three capabilities named in the MVP scope ([ADR 0009](../adr/0009-mvp-scope.md))
and in the README roadmap (step 5) are still missing:

| #   | Gap                                                                                                                                                                                                                                      | Why it blocks the MVP                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 1   | **The timeline can be written but not read.** Contacts, companies, deals and lifecycle moves write `crmActivity` timeline entries (`recordActivity`), and no endpoint returns them.                                                      | The README sells "activity timelines". Stage history (`crm.lifecycle.stage_changed`) is invisible to users. |
| 2   | **No server-only tracking** (`crmTrackActivity`).                                                                                                                                                                                        | ADR 0009 lists "activities (including server-only tracking)" in the MVP.                                    |
| 3   | **Notes are schema only.** `notes: true` adds `crmNote` and nothing else: no endpoints, no service, no events. Whether to keep the toggle in that state is an open question in [ADR 0027](../adr/0027-configuration-matches-runtime.md). | ADR 0009 lists notes in the MVP, and the README sells them.                                                 |

There are also two release-quality gaps. The documentation has drifted from
the shipped API: several documents still mark endpoints as ⏳, and the
getting-started guide shows only deals. And a 0.1.0 release-readiness pass
(schema freeze, decisions, version PR) has not been done.

Among the historical findings, **pagination ties** matter more than they
first appear. A timeline endpoint makes ties routine, because one request
writes several entries with the same timestamp (verified, §6.2). This plan
therefore schedules keyset pagination as P1, before the timeline endpoint.
The **PostgreSQL migration ordering** finding is documented, fails loudly,
has a verified workaround and needs an upstream fix, so it is post-MVP.

**Proposed sequence:** 8 focused implementation PRs (§9). Three add features
(timeline, tracking, notes). One adds a pagination foundation, two add test
coverage (renamed models, MySQL), one completes documentation and one
prepares the release. No security audit is part of this plan. Security work
is collected in §10.2.

---

## 2. Verified repository state

Verified on 2026-11-28 with git and the GitHub API. Nothing below is taken
from earlier summaries.

| Item                     | Result                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR #15                   | **Merged** on 2026-11-28 at 14:28:52 UTC by the repository owner. Title: "fix(config): settings that cannot take effect fail at crm() (audit F5)". Merge commit on `main`: `e5e8e62`.                                                                                                                                                                                     |
| `main` HEAD              | `e5e8e62fa0149539d1052e2571061654cdbac7f2` (local `main` = `origin/main` = the base of this branch).                                                                                                                                                                                                                                                                      |
| Working tree             | Clean before this document was added.                                                                                                                                                                                                                                                                                                                                     |
| Recent history           | #1 core API and security foundation → #2 contacts → #3 companies → #4 relationships → #6/#7 release workflow hardening → #5 deals API → #9 deal stage compare-and-set → #10 activities API → #11 tags API → #12 list authorization (F2) → #13 lifecycle compare-and-set (F3) → #14 scope membership (F4) and PostgreSQL CI (F6) → #15 configuration matches runtime (F5). |
| Open PRs                 | **#8 "chore: version packages"** (Changesets bot). Its base is `bece7ce`, the `main` of 2026-11-27, and it was never updated. It lists only the first six changesets; ten more are pending on `main`. It is **stale and not MVP work**: it is regenerated by the release workflow (`task=version`) at release time (see B-12).                                            |
| CI on `main` (`e5e8e62`) | Run 45, **all 8 jobs green**: Node 22 and 24 (lint, typecheck, test, build, package check), PostgreSQL 16 (full suite), Better Auth 1.6.0, release-1.6, 1.7.0, latest, beta.                                                                                                                                                                                              |
| Local `pnpm check`       | **Passes** (Node 22, this session): lint, typecheck, **807 passed / 2 skipped** (43 files; the skips are memory-only `it.runIf` cases in `tests/integration/lifecycle-cas.test.ts`), build, publint, attw.                                                                                                                                                                |
| Better Auth on npm       | `latest` = 1.7.28, `release-1.6` = 1.6.35, `beta` = 1.8.0-beta.11. **1.8.0 stable is not released**, so the peer range `>=1.6.0 <1.8.0 \|\| >=1.8.0-beta.11 <1.8.0` covers every current stable release.                                                                                                                                                                  |
| Package                  | `better-auth-crm@0.0.0`, unpublished. `scripts/release-guard.mjs` refuses to publish `0.0.0`.                                                                                                                                                                                                                                                                             |

**Not verified here:** MySQL and MongoDB (not in CI, and not run locally),
and PostgreSQL locally (covered by the CI job above).

---

## 3. MVP scope definition and evidence

### 3.1 Sources, strongest first

1. **[ADR 0009](../adr/0009-mvp-scope.md)**, "MVP scope and explicit non-goals":
   _"In the MVP (0.1): contacts, accounts [companies], lifecycle stages,
   activities (including server-only tracking), notes, tags, authorization
   policy, typed events (in-process), client plugin, and documentation."_
2. Amendments to ADR 0009:
   - [ADR 0015](../adr/0015-deal-entity-architecture.md) and
     [ADR 0022](../adr/0022-deals-http-api.md) bring **deals and pipelines**
     into scope.
   - [ADR 0019](../adr/0019-independent-crm-domain-and-scope.md) brings in
     **contacts without a Better Auth user** and **CRM scope** (tenant
     scoping), reversing two of ADR 0009's non-goals.
3. **README › Roadmap.**
   - Step 5: _"Activities API ✅, Tags API ✅. Next: `track` and timeline
     listing, then notes endpoints."_
   - Step 6: custom attributes, then segments.
   - Step 7: _"0.1.0 release: schema freeze, verify Better Auth 1.8.0 stable,
     npm publish."_
4. **README › Project status.** Tracking and notes endpoints are ⏳. Custom
   attributes and segments are ⏳. Webhooks, automations and integrations are
   _"Future, outside the MVP"_.
5. **[api-design.md › Proposed endpoints](../api/api-design.md#proposed-endpoints-)**
   gives the shapes of `crmTrackActivity` (server-only, `scopeId` from
   trusted code), `crmAddNote` / `crmUpdateNote` / `crmDeleteNote` /
   `crmListNotes` and `authClient.crm.note.create`.
6. **[ADR 0027](../adr/0027-configuration-matches-runtime.md)** asks to
   decide "notes: planned or schema-only" **before 0.1**. It also says
   `note.created` and `activity.tracked` return with the notes API and
   `crmTrackActivity`.
7. **[better-auth-integration.md › Risks](../architecture/better-auth-integration.md)**
   says to add integration tests with renamed models (`modelName`) **before
   0.1**.

### 3.2 Reconstructed MVP scope

**In scope:**

- contacts, companies, deals, pipelines and stages
- configurable lifecycles with transitions
- activity records
- the **activity timeline, readable**
- **server-only tracking**
- **notes**
- tags
- relationships and delete integrity
- CRM scope and authorization, including list authorization
- typed in-process events
- the client plugin
- documentation and examples
- Better Auth 1.6 / 1.7 support (1.8 beta tested)
- a 0.1.0 release that is ready to publish

The publish itself is the owner's call and is outside this plan.

**Explicitly not MVP:**

- From ADR 0009 and the README: UI, email sending, webhooks and outbox,
  automations, external sync, import/export, analytics, **segments**,
  **custom attributes**.
- From the docs: lifecycle guards and custom attributes on deals
  ([deals.md](../architecture/deals.md)), and the `remapStages` helper
  ([lifecycle.md](../architecture/lifecycle.md#known-limitations)).

### 3.3 Ambiguities

| Topic                                                  | Evidence                                                                                                                                                                   | Treatment                                                                                                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is **timeline listing** MVP, or only `track`?          | ADR 0009 says "activities". The README's roadmap step 5 names "timeline listing" next to `track`. Without a read path, tracked entries could never be read.                | **MVP** (B-01). Without it, `track` has no visible effect.                                                                                            |
| Is **"verify Better Auth 1.8.0 stable"** a hard gate?  | README roadmap step 7. 1.8.0 stable is **not released** (§2).                                                                                                              | **Conditional.** If 1.8.0 ships before the release, run the matrix and widen the range (B-12). Otherwise release with the current range. Decision D7. |
| **Database coverage** promised for "database-agnostic" | README principles. Tested: SQLite, memory and PostgreSQL 16. MySQL and MongoDB are opt-in and never run. activities.md: _"On Better Auth 1.6's MySQL adapter (untested)…"_ | MySQL is P1 (B-09) because the code contains MySQL-specific workarounds. MongoDB is post-MVP. Decision D5.                                            |
| **OpenAPI metadata**                                   | api-design.md, unresolved question 7 ("should carry").                                                                                                                     | Post-MVP (P2), with no MVP evidence. Decision D8.                                                                                                     |
| **Rate limiting**                                      | security.md §6 ⏳                                                                                                                                                          | Post-MVP security backlog.                                                                                                                            |

---

## 4. Feature inventory and status

Legend: **DONE** · **PARTIAL** · **MISSING** · **NOT MVP** · **NEEDS DECISION**

| Capability                                                              | Status                      | Evidence                                                                                                                                                                                                   | MVP blocker?   |
| ----------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Plugin registration, `crm()` / `crmClient()`                            | DONE                        | `src/plugin.ts`, `src/client/index.ts`, `tests/integration/plugin.test.ts`                                                                                                                                 | –              |
| Configuration validation, module dependencies, planned modules          | DONE                        | `src/core/compose.ts`, `src/core/options.ts`, `tests/unit/options.test.ts`, `tests/unit/feature-consistency.test.ts` (all 56 module combinations)                                                          | –              |
| Lifecycle models, stages, transitions, outcomes, type inference         | DONE                        | `src/core/lifecycle/*`, `tests/unit/lifecycle.test.ts`, `tests/type-tests/lifecycle.test-d.ts`, `tests/integration/lifecycle-cas.test.ts`                                                                  | –              |
| Contacts API (CRUD, identity link, owner, company)                      | DONE                        | `src/modules/contacts/*`, `tests/integration/contacts.test.ts`, [contacts.md](../architecture/contacts.md)                                                                                                 | –              |
| Companies API                                                           | DONE                        | `src/modules/companies/*`, `tests/integration/companies.test.ts`                                                                                                                                           | –              |
| Deals, pipelines, stage moves, deal ↔ contacts                          | DONE                        | `src/modules/deals/*`, `tests/integration/deals.test.ts`, ADR 0022                                                                                                                                         | –              |
| Activity records (calls, meetings, emails, tasks)                       | DONE                        | `src/modules/activities/*`, `tests/integration/activities.test.ts` (SQLite + memory)                                                                                                                       | –              |
| **Timeline entries (`crmActivity`)**                                    | **PARTIAL**                 | Written by `recordActivity` (`src/core/activity-log.ts`) from every subject service, and removed with the subject. **No endpoint reads them** (endpoint inventory in §5.1).                                | **Yes**        |
| **Server-only tracking `crmTrackActivity`**                             | **MISSING**                 | Only in [api-design.md](../api/api-design.md#proposed-endpoints-). `src/core/endpoints.ts`: "Trusted, server-to-server operations (none today)". `CrmActivityTypeRegistry` exists for typing.              | **Yes**        |
| **Notes**                                                               | **PARTIAL**                 | `src/modules/notes/` holds the schema, the `CrmNote` type and `noteContentSchema` only. `note:*` statements exist, but there is no `note:list`. No endpoints, service or events.                           | **Yes**        |
| Tags API                                                                | DONE                        | `src/modules/tags/*`, `tests/integration/tags.test.ts`                                                                                                                                                     | –              |
| Relationships, referential actions, user deletion cleanup               | DONE                        | `src/core/relationships.ts`, `src/core/user-cleanup.ts`, `tests/integration/relationships.test.ts`                                                                                                         | –              |
| CRM scope / operating models / scope membership                         | DONE                        | `src/core/scope.ts`, `tests/integration/tenancy.test.ts`, `scope-membership.test.ts`, ADR 0019/0026                                                                                                        | –              |
| Authorization (deny by default, list constraints)                       | DONE                        | `src/core/access.ts`, `src/core/list-constraint.ts`, `tests/integration/list-authorization.test.ts`, ADR 0025                                                                                              | –              |
| Typed events                                                            | DONE (for shipped features) | `src/core/events.ts` (`CRM_EVENT_SOURCES`), `tests/integration/feature-consistency.test.ts`. `note.*` and `activity.tracked` arrive with B-02 and B-03.                                                    | –              |
| Client plugin                                                           | PARTIAL                     | `crmClient<M, { companies, activities, tags }>()`. There is no `notes` toggle, because no notes endpoints exist (B-03).                                                                                    | via B-03       |
| Pagination                                                              | PARTIAL                     | Offset cursor, no tiebreaker (`src/core/listing.ts` `findCrmPage`). Known PostgreSQL duplicate/skip on ties ([crm-api-foundation.md §5](../architecture/crm-api-foundation.md#5-pagination)).              | P1 (B-04)      |
| Filtering                                                               | DONE                        | Explicit per-endpoint filters, `tests/unit/listing.test.ts`, per-module integration tests.                                                                                                                 | –              |
| Error handling / error codes                                            | DONE                        | `src/core/errors.ts`, error tables in each module document.                                                                                                                                                | –              |
| Schema customization (`modelName`, field renames)                       | PARTIAL                     | Documented ([getting-started §6](../guides/getting-started.md)). Only unit-tested (`tests/unit/compose.test.ts:116`). The integration test promised "before 0.1" is missing.                               | P1 (B-08)      |
| Migrations: first install                                               | DONE                        | `tests/integration/schema.test.ts`. Table order is fixed for PostgreSQL (changeset `postgres-table-order.md`).                                                                                             | –              |
| Migrations: enabling `companies` / `deals` later on PostgreSQL or MySQL | PARTIAL                     | Fails with `relation … does not exist`. Documented workaround ([compatibility › Migrations](../architecture/better-auth-compatibility.md#migrations-on-postgresql-and-mysql)). Cause is upstream ordering. | No (P2, §10)   |
| SQLite, memory, PostgreSQL 16                                           | DONE                        | CI `check` and `postgres` jobs.                                                                                                                                                                            | –              |
| MySQL                                                                   | DONE (B-09)                 | Full suite on MySQL 8.4 in CI. Date-range 500 fixed. See [compatibility › MySQL](../architecture/better-auth-compatibility.md#mysql).                                                                      | –              |
| MongoDB                                                                 | NOT MVP                     | Helper supports it. Never run.                                                                                                                                                                             | No (P2)        |
| Better Auth 1.6 / 1.7 / 1.8-beta                                        | DONE                        | CI `better-auth-compat` matrix, [better-auth-compatibility.md](../architecture/better-auth-compatibility.md).                                                                                              | –              |
| Package exports, ESM, types                                             | DONE                        | `pnpm check:package` (publint strict, attw `esm-only`) passes.                                                                                                                                             | –              |
| Documentation                                                           | PARTIAL                     | Module documents are accurate. Index-level documents have drifted (§5.4).                                                                                                                                  | **Yes** (B-06) |
| Examples                                                                | PARTIAL                     | `examples/basic` covers companies, contacts and deals. No activities, tags, notes or timeline. Type-checked and run by `tests/integration/example-basic.test.ts`.                                          | via B-06       |
| Release process                                                         | DONE (infrastructure)       | `.github/workflows/release.yml`, [releasing.md](../guides/releasing.md). Version PR #8 is stale.                                                                                                           | via B-12       |
| Custom attributes                                                       | NOT MVP                     | ADR 0008 "Proposed". Module `planned` (throws).                                                                                                                                                            | No             |
| Segments                                                                | NOT MVP                     | Module `planned` (throws). ADR 0009 non-goal.                                                                                                                                                              | No             |
| Webhooks, outbox, automations, integrations, import/export              | NOT MVP                     | ADR 0009, [extensibility.md](../architecture/extensibility.md)                                                                                                                                             | No             |
| OpenAPI metadata on endpoints                                           | NEEDS DECISION              | api-design.md, question 7. Recommended: post-MVP (D8).                                                                                                                                                     | No             |
| Rate limiting                                                           | NOT MVP                     | security.md §6 ⏳. In the post-MVP security backlog.                                                                                                                                                       | No             |

---

## 5. Detailed gap analysis

### 5.1 Timeline read API (B-01)

**Evidence.** `src/core/activity-log.ts` defines 18 built-in timeline types,
and `recordActivity` writes them:

- `src/modules/contacts/service.ts` (8 call sites)
- `src/modules/companies/service.ts` (4 call sites)
- `src/modules/deals/service.ts` (8 call sites)

The registered endpoints are 35 HTTP endpoints under `/crm/{contact,company,deal,activity,tag}/*`
(`grep crmPath src`). None of them reads `crmActivity`. `crmListActivities`
reads `crmActivityRecord`, a different table (ADR 0023).

The schema is already prepared for a reader: `crmActivity` has
`(contactId|companyId|dealId, occurredAt)` compound indexes
(`src/modules/activities/schema.ts`). So the endpoint needs **no schema
change**.

**Missing:**

- an HTTP endpoint that lists one subject's timeline (newest first,
  optional `type` filter, cursor pagination)
- types for the entry (`CrmActivity` already exists)
- a client route
- an authorization rule (Decision D2)
- documentation and tests

**Dependencies:**

- B-04 (deterministic ordering), recommended because ties are inherent here
  (§6.2).
- D2 (authorization).

### 5.2 Server-only tracking (B-02)

**Evidence:**

- The design is in api-design.md: `{ scopeId, contactId | companyId | dealId, type, properties, occurredAt? }`.
- `RESERVED_ACTIVITY_PREFIX = "crm."` exists. Application types must not use it.
- `CrmActivityTypeRegistry` exists for typed `properties`.
- `crmTrustedAccess` exists in `src/core/access.ts` (line 140),
  with no caller yet.
- `SERVER_ONLY_METADATA` is documented in `src/core/endpoints.ts`.
- ADR 0027 removed `activity.tracked`. It must come back together with the
  endpoint and its `CRM_EVENT_SOURCES` entry.

**Missing:**

- the endpoint
- validation: exactly one subject; type outside `crm.`; bounded,
  serializable `properties`; optional `occurredAt` and `actorUserId`
- a subject existence check within the scope
- the event
- a test that the endpoint is **not reachable** through `auth.handler`
- docs

**Depends on:** B-01, which tests read back what was tracked and shares the
timeline entry type and documentation.

### 5.3 Notes API (B-03)

**Evidence:**

- `src/modules/notes/schema.ts`: `scopeId`, subject references (`cascade`),
  `authorUserId` (`set null`), `content`, timestamps.
- `src/modules/notes/validation.ts`: `NOTE_MAX_LENGTH = 10_000`.
- `crmStatements.note = ["read", "create", "update", "delete"]`. There is no
  `list`, against the convention that `list` is separate from `read`
  (ADR 0018).
- api-design.md names `crmAddNote` / `crmUpdateNote` / `crmDeleteNote` /
  `crmListNotes` and the client call `authClient.crm.note.create`.
- Deleting a deal removes its notes already (`src/modules/deals/service.ts`
  around line 410). Deleting a contact or company removes theirs
  (`relationships.ts`).

**Missing:**

- service and endpoints
- `note:list`
- the subject read check
- a `notes` client toggle and its `CrmPlugin` type parameter (ADR 0017
  technique)
- `note.created` / `note.updated` / `note.deleted` events and
  `CRM_EVENT_SOURCES` entries
- `NOTE_NOT_FOUND`
- a `(subject, createdAt)` index, which must land **before the schema
  freeze**
- docs and an ADR
- resolution of the ADR 0027 open question

**Depends on:** D1, D3 and D9. B-04 is optional (notes sort by `createdAt`,
where ties are rare).

### 5.4 Documentation drift (B-06)

| Document                                                                 | Problem                                                                                                                                                                                                           |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [api-design.md](../api/api-design.md)                                    | The header says only contacts, companies and deals are implemented. The "Implemented endpoints" table has a duplicated separator row and lacks the 9 tag endpoints, which appear only under "Proposed" with a ✅. |
| [overview.md](../architecture/overview.md)                               | Line 11: endpoints ⏳. Line 120: "None exists yet" (server-only).                                                                                                                                                 |
| [better-auth-integration.md](../architecture/better-auth-integration.md) | Lines 20, 22 and 63: HTTP endpoints and session guard "⏳ next step".                                                                                                                                             |
| [testing.md](../architecture/testing.md)                                 | Line 9: "⏳ endpoint behavior".                                                                                                                                                                                   |
| README › Roadmap                                                         | Step 2 still says "(current)". Step 4 (deals part 2) is shipped but not ticked.                                                                                                                                   |
| README › Documentation                                                   | Missing companies, relationships, activities, tags, multi-tenancy, security and crm-api-foundation (they are in `docs/README.md`).                                                                                |
| README › Testing                                                         | "contact/deal endpoints" undersells the coverage.                                                                                                                                                                 |
| [getting-started.md](../guides/getting-started.md)                       | Shows only deals and events. No contacts, companies, activities, tags, scope or authorization walkthrough. This is the integrator's entry point.                                                                  |
| `examples/basic`                                                         | No activities, tags, notes or timeline.                                                                                                                                                                           |

### 5.5 Release readiness (B-12)

- PR #8 is stale (§2).
- README roadmap step 7 names a schema freeze. The README status row says
  "draft schema, may change before 0.1".
- The pre-0.1 decisions are open: endpoint naming (api-design question 5),
  notes (ADR 0027), 1.8 range (D7).
- The README warning says "Not usable in production yet".

---

## 6. Functional reliability assessment

This section looks for reliability problems that affect MVP workflows. It is
not a security audit.

### 6.1 Verified in this assessment

| Check                                                                                                                                                                                                                                                            | Result                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full suite and package checks on `main`                                                                                                                                                                                                                          | Green, locally and in CI (§2).                                                                                                                                                                                                                     |
| **Renamed models probe** (throwaway test, not committed): SQLite with `crmContact → contacts` (and `companyId → company_id`, `ownerUserId → owner_user_id`), `crmCompany → companies`, `crmActivity → timeline`, `crmTag → tags`, `crmContactTag → contact_tags` | Create, update with a stage change, company delete (contact detached through the renamed column) and contact delete (timeline cascaded) all behaved correctly. **Not covered:** memory adapter, PostgreSQL, user deletion hook. That remains B-08. |
| **Timeline timestamp ties probe** (same throwaway test)                                                                                                                                                                                                          | One `crmUpdateContact` with a stage change and a field change wrote `crm.contact.updated` and `crm.lifecycle.stage_changed` with the **same `occurredAt`** (`…33.489Z`). Ties are inherent to the timeline.                                        |

### 6.2 Historical findings, reassessed

| Finding                                                                                | Impact on MVP workflows                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Decision                                                                                                                                      |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pagination non-determinism on ties** (`findCrmPage`, offset cursor, single `sortBy`) | On PostgreSQL, walking pages over tied sort values duplicates one row and **skips another**. This was measured and documented in crm-api-foundation.md §5. Today ties are rare (`createdAt` in milliseconds) and likely for client-supplied `occurredAt`. The **timeline makes ties routine** (§6.1). A user paging a deal's history on PostgreSQL could silently miss an entry. Offset cursors also shift under concurrent inserts. Cursors are opaque, so a fix never breaks the contract. | **P1 (B-04)**, scheduled **before** the timeline (MVP-PR 1). If D4 defers it, the timeline must document the limitation and B-04 moves to P2. |
| **PostgreSQL/MySQL migration ordering when a module is enabled later**                 | Affects enabling `companies` or `deals` on an existing contacts-only database: a column on an existing table references a new table. `migrate` fails **loudly**, and no data is corrupted. Fresh installs (every 0.1 adopter) are unaffected. The workaround (`generate`, then `CREATE` before `ALTER`) is documented in getting-started and the compatibility doc, and verified on PostgreSQL 16. Better Auth's migrator owns the order.                                                    | **P2** (§10). It does not block an MVP workflow and the plugin cannot fix it cleanly. Consider an upstream issue (D10).                       |
| **Additional database adapters**                                                       | MySQL code paths are explicitly special-cased (content-checked compare-and-set because "Better Auth 1.6's MySQL adapter re-selects by id", `src/core/compare-and-set.ts`), yet they have never run. MongoDB has no FKs and no special cases beyond the memory-adapter path already covered.                                                                                                                                                                                                  | **MySQL: P1 (B-09).** **MongoDB: P2.**                                                                                                        |
| **Race-condition edge cases**                                                          | Covered: compare-and-set for deal stage moves, contact and company lifecycle changes, and task status (deterministic interleaving tests). Remaining and documented: last-write-wins on non-stage fields; on Better Auth 1.6 + MySQL, two concurrent changes to the _same_ status may both succeed (activities.md › Limits); `(scopeId, slug)` uniqueness is not enforced by the database on 1.6 (service-checked). None corrupts relationships or crosses scopes.                            | **P2.** Last-write-wins is a documented design choice. The 1.6 + MySQL case is re-evaluated by B-09.                                          |

### 6.3 Other observations

- **Configuration ↔ runtime consistency** was fixed by PR #15. It is now
  enforced by a sweep over all module combinations. When B-02 and B-03 add
  events, the integration test that drives every endpoint **fails** until
  the new events are emitted (ADR 0027, Consequences). That is useful as a
  guard.
- **Erasure caveat.** Activity records keep free text after their contact
  is deleted (documented). Notes **cascade** with their subject (schema),
  so they do not have this caveat. B-03 must keep that.
- **Obvious security issues found during normal inspection:** none beyond
  what is already documented. Rate limiting is ⏳, and activity text
  survives contact deletion. B-02 adds the project's first server-only
  endpoint. Its "not reachable over HTTP" test is part of the acceptance
  criteria. That is a functional correctness requirement, not an audit.

---

## 7. Test coverage assessment

| Area                                        | Assessment                                                                                                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit (`tests/unit`, 20 files)               | Strong for configuration, lifecycle, validation, cursors, list constraints, events and the module sweep.                                                                                                          |
| Integration (`tests/integration`, 15 files) | Strong per module: CRUD, authorization, scope isolation, hidden-record 404s, relationships, deterministic races. Activities, tags, scope membership and lifecycle compare-and-set also run on the memory adapter. |
| Type tests (8 files)                        | Inference and negative cases per module.                                                                                                                                                                          |
| End-to-end example                          | `example-basic.test.ts` runs `examples/basic` (companies, contacts, deals only).                                                                                                                                  |
| Adapters                                    | SQLite + memory by default. **PostgreSQL 16 full suite in CI.** MySQL and MongoDB never run.                                                                                                                      |
| Better Auth versions                        | 1.6.0, 1.6.35, 1.7.0, 1.7.28 and 1.8.0-beta.11, full suite, in CI.                                                                                                                                                |
| Node                                        | 22 and 24 in CI.                                                                                                                                                                                                  |
| Coverage tooling                            | `pnpm test:coverage` exists, but the coverage provider is not a devDependency and coverage is not in CI. Not needed for the MVP.                                                                                  |

**MVP behavior without meaningful verification:**

1. Reading the timeline. Impossible today (B-01).
2. Tracking (B-02).
3. Notes (B-03).
4. Pagination over tied sort values on PostgreSQL (B-04): there is no
   regression test; the measurement in the docs was manual.
5. Renamed models and fields end-to-end, including the user deletion hook
   and the memory adapter (B-08).
6. MySQL (B-09).
7. A cross-module workflow test: contact → company → deal → activity →
   tags → note → timeline, through `auth.handler` and the client (B-06,
   through the example test).

---

## 8. Prioritized backlog

Effort: XS < ½ day · S ≈ 1 day · M ≈ 2–3 days · L ≈ 4–6 days · XL > 1 week
(relative, for one engineer familiar with the codebase).

### P0: MVP blockers

#### B-01 · Timeline read API

- **Description:** a `crmListTimeline` HTTP endpoint (`GET /crm/timeline/list`).
  - Query: `{ contactId | companyId | dealId (exactly one), type?, limit?, cursor? }`.
  - Returns `CrmPage<CrmActivity>`, sorted by `occurredAt` desc.
  - Registered with `activities: true`. Client: `authClient.crm.timeline.list`.
- **Why it matters:** the timeline is written by every subject service and
  cannot be read. Lifecycle history is invisible.
- **Files:**
  - new `src/modules/activities/timeline-*.ts` (service and endpoint) or a
    `timeline` section in the activities module
  - `src/core/access.ts` (subject read check)
  - `src/core/listing.ts`
  - `src/plugin.ts` / `src/client/index.ts` types
  - `docs/architecture/activities.md`
  - new ADR 0028
- **Dependencies:** D2. B-04 recommended.
- **Approach:**
  - Resolve the subject with the existing hidden-record lookup (missing,
    other scope or denied gives the subject's `<ENTITY>_NOT_FOUND`), then
    page `crmActivity` filtered by `scopeId` and the subject id.
  - Authorization per D2. Recommended: `<entity>:read` on the subject; the
    timeline is part of the record's history.
  - `type` is an equality filter. A `crm.`-prefixed type and application
    types are both allowed.
  - A filter for a disabled subject module is a validation error, because
    the endpoint needs one subject.
- **Acceptance criteria:**
  - Returns exactly the entries of the given subject in the caller's scope,
    newest first.
  - Other-scope, missing and read-denied subjects give the same 404 code.
  - Without `activities: true`, the endpoint is absent from `auth.api`'s
    type and from the router.
  - Paging 40 entries with identical `occurredAt` returns each entry
    exactly once, on SQLite, memory and PostgreSQL (with B-04).
  - Docs and the README status row are updated.
  - A changeset is added.
- **Tests:**
  - integration (SQLite + memory; PostgreSQL in CI): ordering, filters,
    pagination with ties, scope isolation, denied subject, disabled module,
    entries removed with the subject, HTTP through `auth.handler`
  - type tests for `auth.api` and the client
  - update `feature-consistency` tests if module wiring changes
- **Effort:** M

#### B-02 · Server-only tracking `crmTrackActivity`

- **Description:** a server-only endpoint (`SERVER_ONLY_METADATA`, no path)
  that writes an application timeline entry for one subject.
  - Body: `{ scopeId?, contactId | companyId | dealId, type, properties?, occurredAt?, actorUserId? }`.
  - Emits `activity.tracked`.
- **Why it matters:** ADR 0009 includes "server-only tracking". It is the
  ingestion path for product events (`feature_used`, …).
- **Files:**
  - `src/core/endpoints.ts`
  - `src/core/access.ts` (`crmTrustedAccess`)
  - `src/core/activity-log.ts`
  - `src/core/events.ts` (`CrmEventMap`, `CRM_EVENT_SOURCES`)
  - activities module
  - `docs/api/api-design.md`
  - ADR 0028 (shared with B-01)
- **Dependencies:** B-01.
- **Approach:**
  - **Scope:** `scopeId` is required when `scope` is configured. It
    defaults to `CRM_DEFAULT_SCOPE_ID` otherwise, as the existing trusted
    access does.
  - **Subject:** must exist in that scope, else `400 INVALID_REFERENCE`.
  - **Type:** must match the activity-type name rules and must not start
    with `crm.`.
  - **`properties`:** a JSON-serializable plain object, with a size bound
    (proposed 16 KiB serialized) to keep it portable.
  - **`actorUserId`:** optional and must exist. Scope membership follows
    ADR 0026 for trusted callers; define it in the ADR.
  - **No batch variant** (api-design question 2): deferred (§10).
- **Acceptance criteria:**
  - A tracked entry is returned by `crmListTimeline` with its `properties`
    intact.
  - `POST`/`GET` to any `/crm/…/track` path through `auth.handler` is 404.
  - `crm.`-prefixed types, missing or other-scope subjects, oversized or
    non-serializable `properties`, and zero or more than one subject are
    rejected with the documented codes.
  - `activity.tracked` fires after commit. `crm()` accepts a handler for it
    only with `activities: true`.
  - Typed `properties` through `CrmActivityTypeRegistry` augmentation.
- **Tests:**
  - integration (SQLite + memory): happy path, all rejections,
    HTTP unreachability, event
  - unit: validation
  - type tests: registry typing
  - feature-consistency: event source oracle updated
- **Effort:** M

#### B-03 · Notes API

- **Description:** `crmAddNote`, `crmGetNote`, `crmListNotes`, `crmUpdateNote`
  and `crmDeleteNote` (`/crm/note/*`, HTTP), with `authClient.crm.note.*`
  behind a `notes` client toggle.
  - Add the `note:list` action.
  - Add the events `note.created`, `note.updated` and `note.deleted`.
  - Add the error `NOTE_NOT_FOUND`.
  - Add a `(contactId|companyId|dealId, createdAt)` index.
- **Why it matters:** notes are MVP (ADR 0009). The ADR 0027 question must
  be resolved before 0.1.
- **Files:**
  - `src/modules/notes/*` (service, endpoints, validation, types)
  - `src/permissions/statements.ts`
  - `src/core/events.ts`
  - `src/core/errors.ts`
  - `src/plugin.ts` (new toggle type parameter, as in ADR 0017 and ADR 0024
    decision 10)
  - `src/client/index.ts`
  - `docs/architecture/notes.md` (new)
  - ADR 0029
  - ADR 0027 (close the question)
- **Dependencies:** D1, D3, D9.
- **Approach:**
  - Follow the activities module's structure.
  - A note has **exactly one** subject. The subject is immutable after
    creation.
  - `authorUserId` is set to the session user, never taken from input.
  - Only `content` is updatable.
  - Authorization:
    - `note:create` + `<entity>:read` on the subject
    - `note:read`, `note:update`, `note:delete` with
      `entity: { type: "note", id, scopeId, authorUserId }`
    - `note:list` (list constraints on `authorUserId`) + `<entity>:read` on
      the subject
    - read-checked list results (ADR 0025)
  - Hidden notes give `404 NOTE_NOT_FOUND`.
  - Deleting the subject cascades (already declared).
  - Decide whether note writes add timeline entries. Recommended: no, as
    for activity records.
- **Acceptance criteria:**
  - All five endpoints work over `auth.api`, `auth.handler` and the client
    with `notes: true`. Absent otherwise, at both type and runtime level.
  - `note` is a `CrmEntityType`.
  - `authorUserId` cannot be spoofed.
  - A note on a subject the caller cannot read cannot be created or listed.
  - Deleting a contact, company or deal removes its notes on every adapter.
  - Deleting the author's user clears `authorUserId`.
  - ADR 0027's open question is closed.
  - The README status row is ✅.
  - A changeset calls out the new index (migration).
- **Tests:**
  - integration (SQLite + memory): CRUD, validation (empty, >10 000
    characters), authorization and list constraints, scope isolation and
    IDOR probes, cascade and user deletion, events, HTTP
  - unit: validation, statements
  - type tests
  - feature-consistency: module sweep and event oracle
- **Effort:** L

#### B-06 · Documentation and example reflect the shipped MVP

- **Description:** fix every drift listed in §5.4. Rewrite getting-started
  as a full walkthrough: install, `authorize`, scope choice, contacts,
  companies, deals, activities, notes, tags, timeline, tracking, events,
  client, migrations. Extend `examples/basic` and its test to cover
  activities, tags, notes, timeline and tracking.
- **Why it matters:** "documentation" is MVP scope (ADR 0009). The
  getting-started guide is the integrator's entry point, and several
  documents claim implemented endpoints are planned.
- **Files:**
  - `README.md`
  - `docs/api/api-design.md`
  - `docs/architecture/{overview,better-auth-integration,testing}.md`
  - `docs/guides/getting-started.md`
  - `examples/basic/*`
  - `tests/integration/example-basic.test.ts`
- **Dependencies:** B-01, B-02, B-03.
- **Approach:**
  - Documentation only, plus example code. No behavior changes.
  - Each implemented endpoint appears exactly once in api-design's
    "Implemented" table.
  - Remove stale ⏳ markers.
- **Acceptance criteria:**
  - `grep -rn "⏳" docs README.md` lists only genuinely planned items:
    custom attributes, segments, rate limiting, `remapStages`, lifecycle
    guards, OpenAPI.
  - api-design's implemented table matches the registered endpoint keys.
    Check it with a small test or a script: every `crm*` key in `auth.api`
    with all modules enabled appears in the table.
  - The example test exercises every enabled module end to end through
    `auth.api`.
  - The README Documentation list links every architecture document of a
    shipped module.
- **Tests:**
  - extended `example-basic.test.ts`
  - optional docs-sync unit test (endpoint keys vs api-design table)
- **Effort:** M

#### B-12 · 0.1.0 release readiness

- **Description:** a final pre-release pass. It does not publish.
- **Scope:**
  - Record D6 (endpoint naming freeze) and D7 (1.8 range) in an ADR or in
    the README.
  - Review the schema for freeze: indexes added by B-03; no pending column
    renames.
  - Drop "draft schema, may change before 0.1" from the README status row.
  - Update the README warning.
  - Ask the owner to close the stale PR #8 so `task=version` regenerates
    it.
  - If Better Auth 1.8.0 stable is out, run the matrix and widen the range
    (better-auth-compatibility.md › Beta policy step 3).
- **Why it matters:** README roadmap step 7. Without this pass, release
  notes would come from a stale version PR, with open breaking-change
  questions.
- **Files:**
  - `README.md`
  - `docs/architecture/better-auth-compatibility.md`
  - `package.json` (peer range, only if D7 applies)
  - `.changeset/*`
  - possibly ADR 0030
- **Dependencies:** all other P0 and P1 items.
- **Acceptance criteria:**
  - D1–D9 are decided and recorded.
  - Every changeset on `main` is reviewed for accurate breaking-change
    notes.
  - `pnpm check` and the full CI matrix are green on the release candidate
    commit.
  - Running `task=version` would produce a coherent 0.1.0 changelog: dry
    run with `pnpm changeset status`.
- **Tests:** none new. Full CI is the gate.
- **Effort:** S

### P1: MVP important

#### B-04 · Deterministic keyset pagination

- **Description:** replace the offset cursor in `findCrmPage` and
  `findCrmScopedPage` with a keyset cursor on `(sortBy, id)`, behind the
  same opaque cursor (cursor v2).
- **Why it matters:** removes duplicate and skipped rows on ties
  (PostgreSQL) and row shifts under concurrent inserts. It is a
  prerequisite for a correct timeline (§6.2).
- **Files:**
  - `src/core/listing.ts`
  - `src/core/access.ts` (`findCrmScopedPage` / `findCrmRelatedPage` call
    paths)
  - `docs/architecture/crm-api-foundation.md` §5
- **Dependencies:** D4.
- **Approach:** the page order becomes the total order `(sortBy, id)`,
  with `id` in the same direction as `sortBy`. Better Auth's adapter sorts
  by one field and supports only AND-combinable `where` clauses here, so a
  page after cursor `(v, lastId)` is built from AND-only queries:
  1. **Rest of the boundary group:** `sortBy = v AND id > lastId` (`<` when
     descending), sorted by `id`, limit `n + 1`.
  2. **If the page is not full:** `sortBy > v` (`<` when descending),
     sorted by `sortBy`, limit `remaining + 1`.
  3. **Tie repair:** if the last row of query 2 has the same `sortBy` as the
     row after it (the `+ 1` row), its group may be cut and out of `id`
     order. Drop that trailing group from query 2's rows, and append it via
     query 1 for that value (`sortBy = v'`, sorted by `id`, from the start
     of the group).

  This is 1–3 queries per page, each AND-only, so list constraints and
  scope clauses combine as today. The cursor encodes `{ v, id }` (base64url JSON). `v` is an ISO date for
  date fields. The cursor is validated against the endpoint's sort field and
  direction, else `INVALID_CURSOR`. Old offset cursors are rejected with
  `INVALID_CURSOR`, which is acceptable before 0.1.
  `paginateCrmItems` (in-memory lists) keeps offset semantics, because its
  input is already materialized and ordered.

  Validate string comparison of `id` on the memory adapter, SQLite and
  PostgreSQL. MongoDB ObjectIds are post-MVP.
- **Acceptance criteria:**
  - On SQLite, memory and PostgreSQL, paging 40 rows with one shared sort
    value (page sizes 3, 7 and 10, both directions) returns every row
    exactly once.
  - Inserting a row between page requests neither duplicates nor skips
    previously existing rows.
  - List-constraint and read-check behavior (ADR 0025) is unchanged.
  - No list endpoint's public input or output shape changes.
- **Tests:**
  - unit: cursor encode/decode, rejection
  - integration: ties and concurrent inserts for contacts and activities
    (`occurredAt`) on SQLite + memory, run on PostgreSQL in CI
  - existing pagination tests stay green
- **Effort:** M

#### B-08 · Renamed models and fields: integration coverage

- **Description:** an integration suite that runs core workflows with every
  CRM model renamed (`modelName`) and representative reference fields
  renamed.
  - Workflows: create, update with a stage change, company and deal delete
    (`set null` and `cascade`), tag assign, note create and cascade, user
    deletion cleanup, list with a list constraint.
- **Why it matters:** documented in getting-started §6. better-auth-integration.md
  asks for it "before 0.1". The relationship engine and the user cleanup
  hook resolve logical names.
- **Files:**
  - new `tests/integration/renamed-models.test.ts`
  - fixes in `src/core/relationships.ts` / `src/core/user-cleanup.ts` if it
    fails
  - `docs/architecture/better-auth-integration.md` (close the risk row)
- **Dependencies:** B-03, so notes are covered. It can start earlier
  without notes.
- **Acceptance criteria:**
  - The suite passes on SQLite, memory and PostgreSQL in CI.
  - The risk row in better-auth-integration.md is resolved.
- **Tests:** the suite itself.
- **Effort:** S

#### B-09 · MySQL in CI

- **Description:** a CI job that runs the full suite with
  `CRM_TEST_ADAPTERS=mysql` (MySQL 8) on the pinned Better Auth, mirroring
  the PostgreSQL job. Fix or document whatever fails.
- **Why it matters:**
  - "Database-agnostic" is a core principle.
  - MySQL-specific compare-and-set handling has never run.
  - The migration-ordering limitation also claims MySQL.
- **Files:**
  - `.github/workflows/ci.yml`
  - `docs/architecture/testing.md`
  - `docs/architecture/better-auth-compatibility.md`
  - module "Limits" sections
- **Dependencies:** D5. Ideally after B-01–B-03, so new code is covered.
  It can run in parallel.
- **Acceptance criteria:**
  - The MySQL job is green and fails if the database was unused (the same
    guard as PostgreSQL).
  - Any adapter-specific limitation found is fixed or documented in the
    affected module's Limits section.
  - The README states the tested databases accurately.
- **Tests:** the existing suite on MySQL.
- **Effort:** M

---

## 9. Sequential implementation roadmap

```
MVP-PR 0  this plan (docs only)
   │
MVP-PR 1  keyset pagination (B-04)            ─┐
   │                                           │  MVP-PR 5 renamed models (B-08)  ← any time; re-run after PR 4
MVP-PR 2  timeline read API (B-01)             │  MVP-PR 6 MySQL CI (B-09)        ← any time; best after PR 4
   │                                           │
MVP-PR 3  server-only tracking (B-02)          │
   │                                           │
MVP-PR 4  notes API (B-03)  ← independent of 1–3; may run in parallel
   │
MVP-PR 7  docs + example completion (B-06)    ← after 2, 3, 4
   │
MVP-PR 8  0.1.0 release readiness (B-12)       ← last
```

| PR       | Title                                                                     | Backlog | Depends on                 | Effort |
| -------- | ------------------------------------------------------------------------- | ------- | -------------------------- | ------ |
| MVP-PR 1 | `feat(listing): deterministic keyset pagination behind the opaque cursor` | B-04    | D4                         | M      |
| MVP-PR 2 | `feat(activities): timeline read API (crmListTimeline)`                   | B-01    | D2; PR 1 (recommended)     | M      |
| MVP-PR 3 | `feat(activities): server-only crmTrackActivity`                          | B-02    | PR 2                       | M      |
| MVP-PR 4 | `feat(notes): notes API`                                                  | B-03    | D1, D3, D9 (PR 1 optional) | L      |
| MVP-PR 5 | `test: renamed models and fields end to end`                              | B-08    | none (re-run after PR 4)   | S      |
| MVP-PR 6 | `ci: run the full suite on MySQL 8`                                       | B-09    | D5                         | M      |
| MVP-PR 7 | `docs: getting started, API reference and example cover the full MVP`     | B-06    | PRs 2, 3, 4                | M      |
| MVP-PR 8 | `chore: 0.1.0 release readiness`                                          | B-12    | all of the above           | S      |

**Per-PR scope, acceptance and validation:** each PR delivers exactly the
acceptance criteria and tests of its backlog item (§8). Every PR also:

- passes `pnpm check` locally and the full CI matrix (Node 22/24,
  PostgreSQL 16, Better Auth matrix, and MySQL once PR 6 lands)
- includes a changeset when published behavior changes (0.x: breaking
  changes as minor, called out)
- updates the README status table and the module document
- adds an ADR when it introduces a decision: PR 2 and PR 3 share ADR 0028
  (timeline and tracking); PR 4 adds ADR 0029 (notes); PR 1 updates
  crm-api-foundation.md and may amend ADR 0018

**Scope boundaries:**

- PR 1 changes no endpoint shapes.
- PRs 2, 3 and 4 add no unrelated refactoring.
- PR 7 changes no behavior.
- PR 8 does not publish.

**Total:** roughly 3–4 weeks for one engineer (2 × S + 5 × M + 1 × L).

---

## 10. Post-MVP backlog

### 10.1 Functional and engineering (P2 / P3)

| ID   | Priority | Item                                                                                                                                                                         | Why deferred                                                                                                      |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| P-01 | P2       | Migration ordering when enabling `companies` / `deals` later on PostgreSQL/MySQL. Upstream issue to Better Auth, or a documented `generate` script.                          | Fails loudly, no corruption. Fresh installs unaffected. Workaround verified and documented (§6.2).                |
| P-02 | P2       | MongoDB CI job.                                                                                                                                                              | No MongoDB-specific code paths. The memory adapter covers the no-FK, no-transaction behavior.                     |
| P-03 | P2       | OpenAPI `metadata.openapi` on every endpoint (api-design question 7).                                                                                                        | Developer convenience. No MVP evidence.                                                                           |
| P-04 | P2       | `crmTrackActivities` batch tracking (api-design question 2).                                                                                                                 | Needs throughput data from real use.                                                                              |
| P-05 | P2       | `remapStages` migration helper (lifecycle.md › Known limitations 1).                                                                                                         | Workaround is an adapter script. Only needed after stage renames.                                                 |
| P-06 | P2       | Optimistic versioning for last-write-wins fields.                                                                                                                            | Documented design choice. Stage and status are compare-and-set already.                                           |
| P-07 | P2       | Better Auth 1.6 limitations (no compound indexes; MySQL 1.6 same-status race).                                                                                               | Service-level checks exist. Re-check with B-09. Decide on dropping 1.6 when 1.8 ships (ADR 0013).                 |
| P-08 | P2       | Custom attributes (ADR 0008), then segments.                                                                                                                                 | ADR 0009 non-goal. README roadmap step 6.                                                                         |
| P-09 | P2       | Webhooks via outbox, automations, integrations, import/export.                                                                                                               | ADR 0009 non-goals. extensibility.md.                                                                             |
| P-10 | P3       | `InferCrmClient<typeof auth>` helper (type-system.md).                                                                                                                       | Developer convenience.                                                                                            |
| P-11 | P3       | Contact auto-provisioning option. Dedicated "me" endpoint.                                                                                                                   | Possible today with an application hook. Open questions in data-model.md / api-design.md.                         |
| P-12 | P3       | Several contacts per activity. Secondary company affiliations. Team ownership.                                                                                               | Documented alternatives in ADR 0020 / 0023.                                                                       |
| P-13 | P3       | Coverage reporting in CI.                                                                                                                                                    | Test count and behavior coverage are already strong. Not an MVP requirement.                                      |
| P-14 | P2       | Delete racing a reference write (e.g. deleting a deal while linking a contact): orphaned link on MySQL, raw FK error (500) on PostgreSQL.                                    | Existing limitation, not a regression: in-transaction re-checks are reads, not locks.                             |
| P-15 | ✅ 0.1.2 | One linked contact per user per scope was check-then-insert: concurrent links of one user to two contacts could both succeed (reproduced on every adapter, SQLite included). | Fixed: in-transaction re-check plus a post-commit check that undoes the losing write (`409 USER_ALREADY_LINKED`). |

### 10.2 Security (deferred by owner decision)

| ID   | Item                                                                                                                                |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| S-01 | Threat model of the plugin: trust boundaries, HTTP vs server-only surfaces, scope resolution, `authorize` contract, event handlers. |
| S-02 | Comprehensive security review of all endpoints and the relationship engine.                                                         |
| S-03 | Rate limiting through the plugin's `rateLimit` field (security.md §6).                                                              |
| S-04 | Data-erasure workflow: activity record text outliving contacts (documented). Guidance for PII in tracking `properties` and notes.   |
| S-05 | Professional penetration test of a reference deployment.                                                                            |
| S-06 | Remediation of S-01–S-05 findings, then a re-test.                                                                                  |
| S-07 | Supply-chain hardening review of the release workflow (npm provenance is already enabled; `npm-publish` environment).               |

No new obvious vulnerability was found during this functional inspection
(§6.3).

---

## 11. MVP completion criteria

The MVP is complete when **all** of these hold on `main`:

1. **Scope.** Every ADR 0009 capability, as amended by ADRs 0015, 0019 and
   0022, has a working API. This includes `crmListTimeline`,
   `crmTrackActivity` (server-only, unreachable over HTTP) and the five
   notes endpoints. No `available` module is schema-only (ADR 0027 question
   closed).
2. **Status table.** Every README "Project status" row for an MVP
   capability is ✅. Planned rows are only custom attributes, segments and
   explicitly post-MVP items.
3. **Events.** `CrmEventMap` includes `note.*` and `activity.tracked`.
   `tests/integration/feature-consistency.test.ts` emits every declared
   event.
4. **Pagination.** Either B-04 is merged and the tie regression test passes
   on SQLite, memory and PostgreSQL, or D4 explicitly defers it and every
   list document states the limitation.
5. **Databases.** The full suite is green on SQLite, the memory adapter and
   PostgreSQL 16, and on MySQL 8 unless D5 narrows the claim. The README
   lists exactly the databases tested.
6. **Renamed models.** The renamed-model suite (B-08) is green.
7. **Better Auth.** The CI matrix is green for 1.6.0, newest 1.6.x, 1.7.0
   and newest 1.7.x. Beta is informational. If 1.8.0 stable exists, it is
   tested and admitted.
8. **Package.** `pnpm check` passes (lint, typecheck, tests, build, publint,
   attw).
9. **Documentation.** No stale ⏳ for shipped features. Getting-started
   walks through every MVP module. api-design's implemented table matches
   the registered endpoints. `examples/basic` and its test exercise every
   MVP module.
10. **Release readiness.** D1–D9 are decided and recorded. The schema is
    declared frozen for 0.1. Changesets are reviewed. A fresh `task=version`
    would produce the 0.1.0 PR. Publishing stays a separate owner action.

---

## 12. Decisions and unresolved questions

| ID  | Question                                                                                                                   | Recommendation                                                                                                                                                                                                                                                        | Blocks      |
| --- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| D1  | Notes: ship the API in the MVP, or make `notes` `planned` (ADR 0027)?                                                      | **Ship the API.** It is ADR 0009 scope, and it avoids breaking `notes: true`.                                                                                                                                                                                         | MVP-PR 4    |
| D2  | Timeline authorization: `<entity>:read` on the subject, a new `timeline:read` statement, or `activity:list`?               | **`<entity>:read` on the subject.** The timeline is the record's own history. Built-in entries hold ids, stage ids and field names, never field values. Tracked `properties` are application data the app chose to attach to that record. No new statement is needed. | MVP-PR 2    |
| D3  | Add `note:list` (convention: list ≠ read, ADR 0018), or reuse `note:read`?                                                 | **Add `note:list`.** Consistent with every other entity, and it enables list constraints.                                                                                                                                                                             | MVP-PR 4    |
| D4  | Keyset pagination before 0.1, or ship with the documented tie limitation?                                                  | **Before 0.1.** The timeline makes ties routine. The fix is non-breaking either way.                                                                                                                                                                                  | MVP-PR 1, 2 |
| D5  | Run MySQL in CI before 0.1, or narrow the README to "tested on SQLite and PostgreSQL"?                                     | **Run MySQL.** MySQL-specific code paths exist.                                                                                                                                                                                                                       | MVP-PR 6    |
| D6  | Endpoint naming freeze: keep `crmVerbNoun` (api-design question 5)?                                                        | **Keep.** Renaming after 0.1 is breaking, and nothing argues for a change.                                                                                                                                                                                            | MVP-PR 8    |
| D7  | Better Auth 1.8.0 stable: gate the release on it, or release with the current range?                                       | **Do not wait.** If it ships before the release, test it and widen the range in MVP-PR 8.                                                                                                                                                                             | MVP-PR 8    |
| D8  | OpenAPI metadata in the MVP?                                                                                               | **Post-MVP (P-03).**                                                                                                                                                                                                                                                  | –           |
| D9  | Notes authorization: also require `<entity>:read` on the subject for create and list? Do note writes add timeline entries? | **Yes** to the subject read check (mirrors activity links). **No** timeline entries (as for activity records).                                                                                                                                                        | MVP-PR 4    |
| D10 | Report the migration-ordering behavior upstream to Better Auth?                                                            | Owner's call. It is an external action.                                                                                                                                                                                                                               | –           |
| D11 | Stale PR #8 ("chore: version packages", based on 2026-11-27 `main`): close now or leave it until the release?              | Close it, or let `task=version` overwrite it at release time. It must not be merged as is.                                                                                                                                                                            | MVP-PR 8    |

**Limitations of this assessment:**

- MySQL and MongoDB were not run.
- PostgreSQL results come from the CI run on `e5e8e62`, not from a local
  run.
- The renamed-model and timeline-tie probes ran on SQLite only, as a
  throwaway test that was not committed.
- Effort estimates are relative and assume one engineer familiar with the
  codebase.
