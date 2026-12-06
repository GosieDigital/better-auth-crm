# IMP-02-F2 / A04-S1 — Warning for webhooks not subscribed to `contact.deleted`

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (SQLite, memory,
PostgreSQL 16.15 local; MySQL and MongoDB → IMP-14) · submitted for
**re-audit** (new code)

Requirement ids: A04-S1 (legal §19, Should), AUD-015-A04, R-14 · D-32 (taken
into v0.1.5 as P2; maintainer may remove it, Q-04). Implementation id:
TECH-117. A04-M1 (docs Must) is **not** part of this package: it goes to
IMP-08/IMP-09.

## Logger reachability (asked by Legal: "if DX confirms it can reach these calls")

Confirmed. `crmCreateWebhook` and `crmUpdateWebhook` build their access with
`crmSessionAccess(ctx, options)`, which sets `access.logger =
ctx.context.logger` (Better Auth's logger, `src/core/access.ts`). The same
logger already carries the access layer's list-constraint warnings and the
hook/event-handler errors. Server calls through `auth.api.*` get the same
context, so they log too.

## Change (`src/modules/webhooks/service.ts`, the only `src/` file)

`warnIfErasureNotSubscribed(access, webhookId, events)`:

- No warning if `events` contains `"*"` or `contact.deleted`.
- Otherwise the subscribed names that carry a contact's data are selected
  with the existing `isCrmContactSubjectEvent` (the §16.6 "in" list of
  `CRM_EVENT_ERASURE_SCOPE`: `contact.created/updated/linked/unlinked`,
  `note.created/updated`, `activity.created/updated/tracked`). If any, one
  `logger.warn`:
  `[crm] webhook <id> receives events with contact data (<names>) but is not subscribed to "contact.deleted": it is not notified when a contact is erased`
- Only the webhook id and those event names are logged: never the URL, the
  description, the secret, other event names or the actor.
- Wrapped in `try/catch`: a throwing logger does not change the response.

Call sites:

| Call               | When it warns                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `crmCreateWebhook` | after the webhook is stored (a failed create — invalid event, limit, denied — logs nothing); also for `enabled: false`               |
| `crmUpdateWebhook` | after a successful update **whose request sets `events`**, including a restated unchanged list; not for url/description/enabled only |

Choices to note for the audit:

- An update that does not touch `events` does not warn, so re-enabling a
  webhook with such a subscription is silent. The warning is tied to the
  request that states the subscription. Easy to extend if wanted.
- No IMP-02/03 erasure code, outbox gate, schema or public type changed.
  What is stored and delivered is unchanged (tested).

## Tests

`tests/integration/webhook-erasure-warning.test.ts`, 21 per adapter kind
(Better Auth's logger `warn` is replaced on `$context` after setup):

| Group      | Cases                                                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| create     | one warning with id + in-scope names only (out-of-scope names, URL, path, description name, secret absent, in every argument); each of the 9 in-scope types warns |
| no warning | with `contact.deleted`; `["*"]`; `contact.deleted` alone; out-of-scope only (`tag.created`, `company.updated`, `note.deleted`)                                    |
| storage    | disabled webhook warns and is stored as given; no implicit `contact.deleted` in the response or the stored row                                                    |
| negative   | invalid event, `WEBHOOK_LIMIT_REACHED`, denied `webhook:create`: no warning; throwing logger: create still succeeds, row stored                                   |
| update     | setting such events warns once; restating them warns; url/description/enabled-only updates do not; adding `contact.deleted`, `["*"]`, out-of-scope only do not    |
| negative   | unknown webhook, invalid event, denied `webhook:update`: no warning                                                                                               |

(`"*"` together with other names is rejected by validation already, so it
is not a case.)

Mutation checks (each reverted):

| Mutation                                           | Result            |
| -------------------------------------------------- | ----------------- |
| `contact.deleted` no longer suppresses the warning | 6 of 42 runs fail |
| all subscribed names logged, not only in-scope     | 2 fail            |
| webhook URL logged with the id                     | 2 fail            |
| no warning after a changing update                 | 2 fail            |
| no warning after an unchanged restating update     | 2 fail            |
| `try/catch` around the logger removed              | 2 fail            |

## Docs and changeset

- `docs/guides/webhooks.md` §2: the register example now subscribes to
  `contact.deleted`, so following it no longer triggers the warning, and a
  paragraph explains the warning. The full A04-M1 text (who receives
  `contact.deleted`, the deployer's Art. 19 duty) stays with IMP-08/IMP-09.
- `docs/api/webhooks.md` "Behavior": the "Erasure notice" item.
- `.changeset/webhook-erasure-subscription-warning.md`: `patch` (D-18, not
  maintainer-confirmed, easy to change).

## Commands run

| Command                                                                  | Result                                        |
| ------------------------------------------------------------------------ | --------------------------------------------- |
| `pnpm exec vitest run tests/integration/webhook-erasure-warning.test.ts` | 42 passed (sqlite + memory)                   |
| same with `CRM_TEST_ADAPTERS=postgres`                                   | 42 passed                                     |
| `CRM_TEST_ADAPTERS=postgres pnpm test`                                   | 85 files (2 skipped); 2383 passed, 21 skipped |
| `pnpm test:types`                                                        | 14 files, 95 passed                           |
| `pnpm lint` / `pnpm typecheck`                                           | clean / pass                                  |
| `pnpm test`                                                              | 85 files (2 skipped); 2383 passed, 21 skipped |
