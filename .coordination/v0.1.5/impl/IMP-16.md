# IMP-16 — Re-enable warning for unsafe webhook subscriptions (Q-04)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED, submitted for
audit** (not approved: the Auditor re-reviews AUD-015-A04, Legal reviews the
text)

Basis: maintainer decision D-100 Q-04, Legal §31.5 (text), D-110 (upgrade
note sentence), R-32-S1 ("deleted or erased"). Finding: AUD-015-A04 (gap
"re-enable without events does not warn", D-39).

## What changed

`src/modules/webhooks/service.ts`:

- `updateWebhook` now also calls `warnIfErasureNotSubscribed` when the
  request switches the webhook from disabled to enabled (`update.enabled ===
  true`, set only when the stored value was `false`) and does not set
  `events`. The stored subscription (`webhook.events`) is checked.
- When the request sets `events` too, only the existing events warning is
  logged (one line, not two), for the new events.
- Re-enable text, Legal §31.5 verbatim after the `[crm]` prefix:
  `[crm] webhook <id> is enabled and receives contact data, but is not
  subscribed to "contact.deleted": it is not told when a contact is deleted
  or erased`. Webhook id only; no event names, URL, description, secret or
  personal data.
- Create/update text (A04-S1) changed from "it is not notified when a
  contact is erased" to "it is not told when a contact is deleted or
  erased" (R-32-S1). Nothing else in it changed.
- Unchanged: the safe cases (`contact.deleted`, `"*"`, no contact-data
  events) never warn; nothing is added to a subscription; no request is
  rejected; a throwing logger does not change the outcome; a failed
  request (unknown webhook, denied) logs nothing, because the warning runs
  after the update succeeded.

Not done (outside Q-04): webhooks created before 0.1.5 that are never
re-enabled or updated are not checked. The upgrade note says so and tells
operators to review them by hand.

## Tests

`tests/integration/webhook-erasure-warning.test.ts`, 32 per adapter (was
22). New `describe("re-enabling (IMP-16, …)")`:

| Test                                                                                                           | Checks                                                                           |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| warns once, with the webhook id only, when a disabled webhook with an unsafe stored subscription is re-enabled | exact text; no URL, description, secret or `@`; no "will be notified"/"complian" |
| leaves the stored subscription unchanged and does not reject the request                                       | returned and stored events; `enabled` stored                                     |
| does not warn when the stored subscription has contact.deleted / `"*"` / out-of-scope events only              | 3 safe cases                                                                     |
| warns again on each later re-enable, and not on disable                                                        | 2 lines for 2 re-enables                                                         |
| re-enabling with events in the same request logs one warning, for the new events                               | no double warning                                                                |
| re-enabling with safe events in the same request does not warn                                                 | `events` wins over the stored subscription                                       |
| does not warn when the re-enable fails (unknown or denied webhook)                                             | negative                                                                         |
| a throwing logger does not change the outcome of the re-enable                                                 | edge case                                                                        |
| create and update warnings use the 'deleted or erased' wording (R-32-S1)                                       | A04-S1 text                                                                      |

Changed on purpose: "does not warn when the events are not part of the
update" asserted no warning on `enabled: true` after `enabled: false`. It is
now "does not warn for an update without events that does not re-enable":
description, URL, `enabled: true` on an enabled webhook (alone and with a
description), `enabled: false`, and a second update of a disabled webhook.

### Mutations (each applied alone to `service.ts`, then reverted)

| Mutation                                                                | Result (64 tests, sqlite + memory)                                                           |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| M1 drop the re-enable branch                                            | 4 failed                                                                                     |
| M2 use the request flag (`data.enabled === true`) instead of the change | 2 failed (after adding the "already enabled, with another change" step; before it, survived) |
| M3 re-enable logs the create/update text                                | 4 failed                                                                                     |
| M4 re-enable warns even when `events` was set (double warning)          | 2 failed                                                                                     |
| M5 re-enable ignores the safe check                                     | 2 failed                                                                                     |

## Docs and changesets

- `.changeset/webhook-erasure-subscription-warning.md`: "deleted or
  erased"; re-enable also warns; nothing added, nothing rejected.
- `.changeset/upgrade-notes-0-1-5.md`, warning bullet (D-110): re-enable
  warns; "Nothing is added to a subscription automatically, and no request
  is rejected. Existing webhooks are checked only when they are re-enabled
  or their events are updated: review the subscriptions of webhooks
  created before 0.1.5 by hand".
- `docs/guides/webhooks.md`: same, "deleted or erased" (R-32-S1).
- `docs/guides/erasure.md` §4: re-enable warning with test citation; v0.1.4
  webhooks reviewed by hand.

No "will be notified", "compliant" or similar wording added.

## Commands run

| Command                                         | Result                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                     | exit 0; 1 warning (the 3.2 MiB IMP-15 evidence JSON exceeds Biome's file size limit; from `86bb47b`) |
| `pnpm typecheck`                                | exit 0                                                                                               |
| `pnpm test:types`                               | 17 files, 104 passed, no type errors                                                                 |
| `pnpm test` (sqlite, memory)                    | 101 files passed, 2 skipped; 2922 passed, 21 skipped                                                 |
| `CRM_TEST_ADAPTERS=postgres pnpm test` (PG 16)  | 101 files passed, 2 skipped; 2922 passed, 21 skipped                                                 |
| MySQL 8.4.13, REPEATABLE-READ (`run-matrix.sh`) | 101 files passed, 2 skipped; 2922 passed, 21 skipped                                                 |
| MongoDB 7.0.48 (`run-matrix.sh`)                | 101 files passed, 2 skipped; 2922 passed, 21 skipped                                                 |
