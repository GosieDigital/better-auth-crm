# v0.1.5 — Project baseline (WP-00)

Owner: Orchestrator · Status: **verified** · Date: 2026-12-05

## Verified facts (evidence: git, package.json)

| Item             | Value                                                                                                                     | Evidence                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Baseline release | `v0.1.4`                                                                                                                  | `git ls-remote --tags origin` → `refs/tags/v0.1.4` = `2533f41` |
| `origin/main`    | `2533f41` "chore: version packages (#40)"                                                                                 | `git ls-remote --heads origin`                                 |
| package version  | `0.1.4`                                                                                                                   | `package.json`                                                 |
| Prior tags       | v0.1.1 `cadd995`, v0.1.2 `870837a`, v0.1.3 `a5f98e4`, v0.1.4 `2533f41`                                                    | `git ls-remote --tags`                                         |
| v0.1.5 branch    | `feature/v0.1.5-privacy-compliance` from `2533f41`                                                                        | this branch                                                    |
| Other open lines | `next` / `integration/v0.1.4` at `3bdebbf` (v0.1.4 integration; not part of v0.1.5)                                       | `git ls-remote --heads`                                        |
| Toolchain        | Node 22 (`.nvmrc`), pnpm 10.28, Biome, tsc, Vitest, tsdown, Changesets                                                    | `package.json`, CI                                             |
| Release process  | Changesets; version PR + publish dispatched manually from `main` by the maintainer (ADR 0032, `docs/guides/releasing.md`) | docs                                                           |

## Nature of the product (verified, determines legal applicability)

`@gosiedigital/better-auth-crm` is an **MIT-licensed npm library** (Better Auth
plugin). It is **not a hosted service**. It ships schema, services and HTTP
endpoints that an integrating application runs on **its own** infrastructure
and database. The project/maintainer does not receive, host or process the
integrators' CRM data.

Consequence (to be confirmed by Legal, WP-01): data-protection law applies
primarily to the **deploying organisation** (controller / CCPA "business").
The library's role is to make compliant operation _possible and easy_
(privacy-by-design enablers, documentation) — not to be "compliant" itself.

## Personal-data surface (initial, to be completed by DX, WP-02)

- `crmContact`: firstName, lastName, email, phone, jobTitle, description, linkedUserId
- `crmCompany`: phone (may be personal for sole traders), description
- `crmNote.content`, `crmActivityRecord.title/description` — free text
- `crmActivity.properties` — opaque JSON from `crmTrackActivity`
- `crmAttributeValue` — app-defined custom fields
- `crmOutbox.payload` — copies of event payloads, delivered to third-party webhook URLs
- `crmWebhookDelivery.lastError`
- references to Better Auth `user` (ownerUserId, actorUserId, authorUserId, createdByUserId)

## Already documented (v0.1.4)

- Erasure caveat: activity records keep free text after contact deletion
  (`docs/architecture/security.md` §5, `activities.md` › Limits).
- Timeline stores changed field names, not values.
- Webhook outbox prune: `pruneCrmWebhookEvents` (`olderThanSeconds`).
- No dedicated privacy / GDPR documentation; no data-subject export or
  erasure API.

## Baseline quality gate

See `01-status.md` (lint / typecheck / test / build results at `2533f41`).

## Baseline quality gate result (`2533f41`, local, Node 22.23.5)

| Check                                                            | Result                                     |
| ---------------------------------------------------------------- | ------------------------------------------ |
| `pnpm lint`                                                      | pass                                       |
| `pnpm typecheck`                                                 | pass                                       |
| `pnpm test` (SQLite/memory; no PostgreSQL/MySQL/MongoDB locally) | 72 files, 1992 passed, 5 skipped, 0 failed |
| `pnpm build`                                                     | pass                                       |

Not run locally: PostgreSQL / MySQL / MongoDB CI jobs, `check:package`.
