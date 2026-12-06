# v0.1.5 — Security assessment (WP-04, deliverable 4)

Owner: DX Engineer · Status: **for verification by the Independent Auditor
(WP-05)** · Date: 2026-12-06 · Baseline `2533f41`.

This is the implementer's self-assessment, **not an audit**. Facts cite
code or tests at `2533f41`; **(A)** marks assumptions. Executed here:
typecheck, full suite on SQLite + memory (1992 passed, 5 skipped), and
`tests/audit` (2 passed). No PostgreSQL, MySQL, MongoDB run, no
penetration test, no dependency audit.

## 1. Authorization boundaries

### 1.1 Two surfaces

| Surface                    | Entry                                                                                    | Identity                                 | Policy                                                                   | Scope                                                                                     | Evidence                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **HTTP** (`/crm/*`)        | all CRUD, list, query, timeline, webhook management                                      | Better Auth session; none → `401`        | `authorize(action, …)` per action and record; deny by default (ADR 0011) | resolved server-side (`scope.resolve`), never from body or query                          | `src/core/access.ts:119-142`; `tests/integration/access.test.ts`, `tests/unit/permissions.test.ts`                                          |
| **Server-only** (no route) | `crmTrackActivity`, `crmDispatchWebhooks`, `crmPruneWebhookEvents`, `crmGetWebhookStats` | trusted server code (`crmTrustedAccess`) | not consulted                                                            | explicit input; required when a resolver is configured, else must equal the default scope | `access.ts:144-170`; `SERVER_ONLY_METADATA` in `src/modules/{activities,webhooks}/endpoints.ts`; `tests/integration/track-activity.test.ts` |

- **Privilege separation already in place:** `contact:link` (identity
  linking) and `*:assign` (ownership) are separate actions
  (`src/permissions/statements.ts:52-60`, `security.md` items 10-11).
- **List authorization** separates `list` from `read`; lists never return a
  record the caller may not read (ADR 0025;
  `tests/integration/list-authorization.test.ts`).
- **Errors** do not reveal whether an id exists in another scope (ADR 0018).

### 1.2 Implications for v0.1.5 features (from 30)

| Feature                            | Surface (recommended)     | Required control                                                                                                                                                        |
| ---------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outbox redaction (R-01)            | inside `crmDeleteContact` | no new permission; runs under `contact:delete`, scope of the deleted contact only                                                                                       |
| Retry guard (R-01)                 | HTTP `webhook:retry`      | refuse marker payloads (`409 WEBHOOK_EVENT_ERASED`)                                                                                                                     |
| Export (R-05)                      | server-only               | `crmTrustedAccess`; explicit `scopeId`; no HTTP route (test); the app verifies the requester                                                                            |
| `activityRecords: "delete"` (R-06) | HTTP + server             | `activity:delete` on every linked record, all-or-nothing                                                                                                                |
| Export over HTTP (if chosen)       | HTTP                      | new action `contact:export`. **Risk:** a policy written as `() => true` (as in the examples and tests) grants every new action automatically. Document in the changeset |

## 2. Tenant / scope isolation

- **Facts.** Every CRM row carries an indexed `scopeId`
  (`src/core/schema.ts:94-98`); every service query adds `crmScopeWhere`
  (`access.ts:239`); cross-scope references are rejected on write
  (`assertCrmRecordInScope`, e.g. `src/modules/deals/service.ts:573`).
  `crmOrganizationScope()` accepts the active organization only after a
  membership read (`src/core/scope.ts:176-196`). Tested:
  `tests/integration/tenancy.test.ts`, `scope-membership.test.ts`,
  `list-authorization.test.ts` (SQLite + memory here; CI covers the rest).
- **Join tables** (`crmContactTag`, `crmDealContact`, …) have no `scopeId`
  and are reached only through scoped parents (fact,
  `src/core/relationships.ts:39-40` "join tables do not").
- **By design cross-scope:** the `user.delete.after` clean-up
  (`applyCrmDeleteActions` with `scopeId: null`, `src/core/user-cleanup.ts`)
  and `crmGetWebhookStats` (counts only).
- **Residual risk S-R1 (deployer configuration).** A custom resolver
  receives request headers, which are client-controlled; a resolver that
  trusts e.g. `x-tenant-id` without a membership check gives cross-tenant
  access. Documented with a warning (`docs/architecture/multi-tenancy.md:
  119-137`). Not a library defect.
- **New code (v0.1.5).** The R-01 scan and the export must filter by the
  deleted/exported contact's own `scopeId`, never a caller-supplied one.
  Negative tests: same contact id string in another scope untouched
  (30 §2.7, §3.2).

## 3. Webhooks

| Control         | Fact                                                                                                                                                                                                                                | Test                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| URL policy      | https only by default; private, loopback, link-local (incl. `169.254.169.254`), CGNAT and reserved ranges blocked (`src/modules/webhooks/network.ts:103-111,179-253`)                                                               | `tests/unit/webhook-network.test.ts`                                           |
| DNS rebinding   | default Node transport re-checks every resolved address in a guarded `lookup` (`transport.ts:78-92,147-166`)                                                                                                                        | `tests/unit/webhook-transport.test.ts`, `webhook-security-regressions.test.ts` |
| Redirects       | never followed; a `3xx` is a failed attempt (`transport.ts:12,196`)                                                                                                                                                                 | `webhook-transport.test.ts`                                                    |
| Response bodies | not read or stored; `lastError` reduced to codes (`delivery.ts:106-117`)                                                                                                                                                            | `webhooks.test.ts:583`                                                         |
| Signing         | HMAC over timestamp and body; verifier tolerance 300 s; constant-time verification (`signing.ts:62-149`)                                                                                                                            | `tests/unit/webhook-signing.test.ts`                                           |
| Secret storage  | 256-bit secret, AES-256-GCM at rest with a key derived from Better Auth's secret (`schema.ts:8`, `delivery.ts:47-51`); returned only on create and rotation (`types.ts:33-37`); rotation keeps the previous secret until it expires | `webhooks.test.ts`                                                             |
| Egress          | only `transport.ts` (dynamic import of `node:http(s)`/`node:dns`, `:35-37,49`; or injected `fetch`)                                                                                                                                 | **none** (R-10 / TGAP-16)                                                      |

**Residual risks.**

- **S-R2.** The `fetch` transport (`crmFetchWebhookTransport`) cannot check
  resolved addresses; DNS rebinding is not prevented
  (`transport.ts:186-203`, documented there). Deployer choice; acceptable
  on platforms that do not route to private networks.
- **S-R3.** Rotating Better Auth's own secret makes stored webhook secrets
  undecryptable (A, follows from the key derivation): operational, should
  be documented if not already.
- **S-R4 (privacy).** Erased PD in outbox rows is re-sent by a manual retry
  (TGAP-01/02, AUD-015-P01). Open until R-01.

## 4. Error and log hygiene

- **Facts.** Library log lines carry event, delivery or webhook ids and
  error classes (`dispatcher.ts:202,387`). Thrown error **objects** from
  application hooks and event handlers (`src/core/hooks.ts:614`,
  `src/core/events.ts:389-393`) and from the MongoDB driver during index
  preparation (`src/core/mongodb.ts:46`) are passed to Better Auth's logger
  as they are. Tested (positive part): `tests/integration/webhooks.test.ts:583`.
- **Residual S-R5.** PD can reach logs through application error messages
  (A: depends on app code). Recommendation: document (TGAP-24); no change.
- **Residual S-R6.** E-mail in a `GET` query string and name values in list
  cursors can reach access logs (TGAP-25). Recommendation: document; the
  `POST` query endpoint exists.
- **New code.** `WEBHOOK_EVENT_ERASED` and `EXPORT_TOO_LARGE` carry fixed
  messages; no ids of other scopes, no field values.

## 5. Rate limiting

- **Fact.** Delegated to Better Auth's limiter for every `/crm/*` request
  through `auth.handler`, keyed by IP and path; the CRM declares no rules
  (`docs/architecture/security.md:217-271`). Tested:
  `tests/integration/rate-limit.test.ts`.
- **Residuals.** Disabled outside production unless enabled (Better Auth
  default, documented at `security.md:224`). The memory store is
  per-process (multi-instance deployments need `storage: "database"`,
  `security.md:239`). Server-only functions are not rate-limited (they have
  no route; their caller is trusted code). Export (R-05) is server-only, so
  bulk exfiltration through it requires server code.
- **New risk with R-01.** The outbox scan makes `crmDeleteContact` cost
  grow with the scope's retained outbox. A caller with `contact:delete`
  could issue many deletes; each is bounded by the existing rate limit and
  by pruning (A: acceptable; measure on the adapter matrix during W1).

## 6. Residual risk register (technical)

| ID   | Risk                                                           | Likelihood | Impact | Treatment                                  |
| ---- | -------------------------------------------------------------- | ---------- | ------ | ------------------------------------------ |
| S-R1 | Custom scope resolver trusts a client header                   | Low        | High   | Deployer; documented warning               |
| S-R2 | DNS rebinding with the `fetch` transport                       | Low        | Medium | Deployer; documented                       |
| S-R3 | Better Auth secret rotation breaks webhook secrets (A)         | Low        | Medium | Verify, then document                      |
| S-R4 | Erased PD re-sent by retry                                     | Medium     | High   | **R-01 (P0)**                              |
| S-R5 | PD in logged application errors                                | Medium     | Low    | Document                                   |
| S-R6 | E-mail / names in URLs and cursors                             | Medium     | Low    | Document                                   |
| S-R7 | New actions auto-granted by catch-all policies                 | Medium     | Medium | Server-only export; changeset note if HTTP |
| S-R8 | Delete latency grows with retained outbox (after R-01)         | Low        | Low    | Pruning; measure                           |
| S-R9 | No threat model, external review or pentest (S-01, S-02, S-05) | —          | —      | Backlog (F-8)                              |

## 7. Not assessed

Dependency vulnerabilities (`pnpm audit` not run), Better Auth core,
deployer infrastructure, supply chain and release pipeline (covered by ADR
0032, not re-checked), cryptographic review of the secret derivation.
