# v0.1.5 — Technical gap analysis (WP-02)

> **Superseded (2026-12-06)** by [22-technical-gap-matrix.md](22-technical-gap-matrix.md) (WP-04). Kept for history; findings are mapped in 22 §4 and corrected in 22 §5. Do not cite these IDs in new work.

Owner: DX Engineer · Status: **draft, for WP-03 review** · Date: 2026-12-05

- **Analysis only.** No production code has been changed. This is not an
  audit and approves nothing. Implementation waits for maintainer scope
  approval (D-04) and requirement IDs from WP-01/WP-03.
- **Branch:** `feature/v0.1.5-privacy-compliance` (D-01).
- **Framing (from WP-00):** the package is a library run by the integrator,
  who is the controller. Every proposal below is an _enabler_: an API or
  option that makes compliant operation possible and easy, off by default
  where it deletes data or changes behavior.
- **Completes** the "Personal-data surface" list of `00-project-baseline.md`
  with the delete behavior of each field (§2).

## 1. Baseline verification

| Check                             | Result                                                          |
| --------------------------------- | --------------------------------------------------------------- |
| Tag `v0.1.4`                      | `2533f41` (`chore: version packages (#40)`)                     |
| `origin/main` HEAD                | `2533f41`: identical to the tag, so main has not moved since    |
| `package.json` version            | `0.1.4`                                                         |
| Peer range                        | `better-auth >=1.6.0 <1.8.0 \|\| >=1.8.0-beta.11 <1.8.0`        |
| `pnpm typecheck`                  | clean                                                           |
| `pnpm test` (SQLite / memory)     | 72 files, **1992 passed, 5 skipped**, 0 type errors             |
| PostgreSQL / MySQL / MongoDB runs | not run in this session (CI covers them; see `.github`)         |
| Existing privacy requirement IDs  | **none in the repository**. Only S-04 and H-4 (erasure caveats) |

## 2. Personal data inventory (as implemented in v0.1.4)

"PD" marks fields that hold, or can hold, personal data. "Free" marks
free-form fields whose content the CRM cannot classify.

| Model                                  | PD fields                                                                                                                               | On `deleteContact`                                                                        | On Better Auth user delete                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `crmContact`                           | `firstName`, `lastName`, `name`, `email`, `phone`, `jobTitle`, `description` (free)                                                     | deleted                                                                                   | kept; `ownerUserId`/`linkedUserId` → null                        |
| `crmAttributeValue` (entity = contact) | `valueString` / `valueNumber` / `valueDate` / `valueBoolean`                                                                            | **cascade** (subject reference)                                                           | kept                                                             |
| `crmNote` (subject = contact)          | `content` (free)                                                                                                                        | **cascade**                                                                               | kept; `authorUserId` → null                                      |
| `crmActivity` (timeline)               | `properties` (JSON, free for custom types; built-ins hold ids, stages, field names)                                                     | **cascade**                                                                               | kept; `actorUserId` → null; ids inside `properties` remain (H-4) |
| `crmActivityRecord`                    | `title`, `description` (free)                                                                                                           | **kept, `contactId` → null** (S-04)                                                       | kept; `ownerUserId` → null                                       |
| `crmContactTag`, `crmDealContact`      | link only                                                                                                                               | cascade                                                                                   | n/a                                                              |
| `crmCompany`                           | `phone`, `domain`, `website`, `description` (personal data for sole traders)                                                            | kept                                                                                      | kept; `ownerUserId` → null                                       |
| `crmDeal`                              | `title`, `description` (free)                                                                                                           | kept                                                                                      | kept                                                             |
| `crmSegment`                           | `filter` (JSON; may contain literal values such as an e-mail address)                                                                   | kept                                                                                      | kept                                                             |
| **`crmOutbox`**                        | `payload` (JSON). `contact.created/updated/linked/unlinked` store the **full contact snapshot**, including attributes                   | **kept until pruned** by `crmPruneWebhookEvents` (default age, or never if not scheduled) | kept                                                             |
| `crmWebhookDelivery`                   | none (ids, status, a sanitized `lastError`)                                                                                             | kept until pruned                                                                         | n/a                                                              |
| Webhook receivers                      | full copies of past payloads                                                                                                            | **out of the CRM's reach**                                                                | out of reach                                                     |
| Logs                                   | none found: no `console.*`/logger calls in `src`; event handler errors log the event id only; `describeWebhookError` returns codes only | n/a                                                                                       | n/a                                                              |

Conclusion: **deleting a contact does not delete all personal data about
that person.** Confirmed residuals: activity-record free text, outbox
payload snapshots (until pruned), deal/company free text that names the
person, segment filter literals, and copies already delivered to receivers.

## 3. Gap analysis against the v0.1.5 privacy topics

| Topic                         | v0.1.4 state                                                                                | Gap                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Export / access request       | Per-module list/get endpoints; no subject-centric aggregation                               | No single, authorized "everything about contact X" export; no machine-readable bundle; no way to include residuals     |
| Correction                    | `updateContact`, attribute and note updates exist; `contact.updated` sends field names only | Corrections do not reach stale outbox snapshots (a pending `contact.created` still carries the old value)              |
| Deletion / anonymization      | Hard delete with documented cascades                                                        | No erasure workflow covering residuals; no anonymize-in-place option; no erasure receipt                               |
| Retention                     | Only webhook pruning (`olderThanSeconds`). Activities "append-only, no TTL" (lifecycle.md)  | No retention policy per record type; no scheduled/automated deletion API                                               |
| Consent / communication prefs | Not modeled                                                                                 | No consent records, no purpose/channel, no history                                                                     |
| Data minimization             | Event payloads carry full snapshots by design (ADR 0034)                                    | No option to send ids-only payloads; no field-level opt-out                                                            |
| Auditability                  | Timeline entries record actor and changes (field names) for CRM writes                      | Timeline cascades with the contact, so the record of an erasure disappears with it. No audit of reads/exports          |
| Access control                | `crmStatements` + secure-by-default policy (ADR 0011, 0025)                                 | No dedicated actions for export/erase/consent: they must not be implied by `contact:read`/`contact:delete`             |
| Tenant isolation              | `scopeId` resolved server-side on every query (ADR 0018, 0019)                              | Any new cross-module aggregation must reuse `crmScopeWhere`; must be covered by `tenancy.test.ts`-style negative tests |
| Webhook security              | HMAC signing, secret rotation, SSRF guard, sanitized errors (v0.1.4)                        | Erasure must reach pending outbox rows; receivers need an erasure event to act on their copies                         |
| Logging / errors              | Clean (see §2)                                                                              | Keep it so: new endpoints must not echo PD in error messages                                                           |

## 4. Proposed work packages (draft; awaiting requirement IDs)

IDs follow the scheme given by the Orchestrator. Each needs its requirement
IDs before implementation starts. Everything below is a proposal.

### TECH-001 — Data Export API (access request)

- Server-only function `crmExportContactData({ contactId })` and an optional
  HTTP endpoint gated by a **new** permission action `contact:export`.
- Returns one versioned JSON document: contact, attribute values, notes,
  timeline, linked activity records, tags, deal links, and the contact's
  pending/kept outbox events. Scope from the session, never from input.
- No schema change. Paginated internally; bounded size limit.
- Open: whether activity records detached earlier (S-04) can be found at all.
  They cannot without a stored subject key (see TECH-002).

### TECH-002 — Contact Erasure Lifecycle

- `crmEraseContact({ contactId, mode: "delete" | "anonymize" })`, new action
  `contact:erase`. One transaction where the adapter supports it.
- Covers: contact, attribute values, notes, timeline (as today), **plus**
  linked activity records (delete or redact `title`/`description`), and
  **outbox rows** whose payload references the contact (redact or delete
  undelivered rows; redact kept rows).
- Emits a new `contact.erased` event (ids only) so receivers can erase their
  copies. Additive event: no `CRM_EVENT_CONTRACT_VERSION` bump.
- `deleteContact` stays unchanged (backwards compatibility); docs point to
  erase for data-subject requests.
- Open: anonymize-in-place keeps the record (statistics, deals): which fields
  are kept is a legal decision.

### TECH-003 — Retention Engine

- Declarative `retention` option per record type (e.g. activities by
  `occurredAt`, outbox by age) and a server-only, bounded, cursor-based
  `crmApplyRetention()` mirroring `crmPruneWebhookEvents` (keyset scan,
  `limit`, `hasMore`, `cursor`). No built-in scheduler: the app calls it from
  its cron, as with dispatch/prune today.
- Off by default: enabling it must be explicit, since it deletes data.

### TECH-004 — Consent Records

- New table `crmConsent`: `scopeId`, `contactId` (cascade), `purpose`,
  `channel`, `status` (`granted`/`withdrawn`), `source`, `recordedAt`,
  `recordedByUserId` (set null), optional `evidence` reference. Append-only
  history; current state = latest row per (contact, purpose, channel).
- New module `consents`, off by default; new permission resource `consent`.
- Additive migration only. Open: whether consent history must survive
  contact erasure (it is proof of lawful processing). That conflicts with a
  cascade and needs a legal answer.

### TECH-005 — Audit Events

- Privacy operations (export, erase, consent change, retention run) write an
  audit row that **does not cascade** with the contact and holds no PD: ids,
  action, actor, timestamp, counts.
- New table `crmAuditEvent` (append-only), or reuse of `crmActivity` with a
  null subject. Recommendation: a separate table, because timeline entries
  cascade by design (ADR 0029) and are readable by `contact:read`.

### Candidate (needs approval): TECH-006 — Payload minimization

- Option `webhooks.payload: "full" | "ids"`. `ids` sends only identifiers;
  receivers fetch current data. Default stays `"full"` (no contract break).

## 5. Cross-cutting constraints for every package

- Additive schema changes only; nullable new columns (Better Auth 1.6 adds
  columns without defaults, see ADR 0037). No backfill, no destructive
  migration. Must pass the SQLite, PostgreSQL, MySQL and MongoDB suites.
- New permission actions are **not** granted by the default policy
  (secure-by-default, ADR 0011). Existing roles keep exactly their current
  rights.
- Every new endpoint: Zod input, scope from session, negative tests for
  cross-scope ids, unauthorized actors, and unknown ids (no existence leak).
- No PD in error messages, `lastError`, or log lines.
- Each package gets an ADR, a changeset, docs, and type tests.

## 6. Decisions requested (Orchestrator + Legal, for WP-03)

1. **Requirement IDs** for each package, and which packages are in v0.1.5.
2. **Erasure semantics:** delete or anonymize activity records that were
   linked to the contact? Which contact fields may anonymization keep?
3. **Outbox:** on erasure, delete undelivered events (receivers never learn
   of the contact) or redact them and deliver?
4. **Consent vs. erasure:** must consent history outlive the contact?
5. **Audit retention:** how long are audit rows kept, and may they hold the
   erased contact's id?
6. **Detached residuals (S-04):** activity records detached before v0.1.5
   cannot be traced to a contact. Is a documented limitation acceptable?
7. **TECH-006:** in scope for v0.1.5 or not?

## 7. Known limitations of this analysis

- PostgreSQL, MySQL and MongoDB suites were not run in this session.
- Better Auth's own tables (`user`, `session`, `account`) are out of the
  plugin's scope and not analyzed.
- Application code built on the CRM (custom activity types, hooks) can store
  PD in places the plugin cannot see.
