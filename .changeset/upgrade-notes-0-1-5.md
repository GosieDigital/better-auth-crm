---
"@gosiedigital/better-auth-crm": patch
---

**Upgrading from 0.1.4.** No API is removed. New error codes: `500 CONTACT_ERASURE_FAILED` (`crmDeleteContact`, `crmEraseContact`: the stored webhook events could not be completely erased), `409 WEBHOOK_EVENT_ERASED` (`crmRetryWebhookDelivery`) and `500 CONTACT_EXPORT_FAILED` (`crmExportContactData`). Code that reads stored outbox rows directly finds the erasure marker `{ "erased": true, "subject": { "type": "contact", "id": "…" } }` in place of an erased event's data ([erasure guide §3](docs/guides/erasure.md#3-stored-webhook-events)).

- **`crmDeleteContact` behaves differently with webhooks enabled.** It now redacts the contact's stored webhook events and cancels their undelivered deliveries, so a receiver can get `contact.deleted` for a contact whose earlier events it never received. Erasure takes precedence over at-least-once delivery. Check integrations that rely on receiving every `contact.*`, `note.*` or `activity.*` event ([erasure guide §3](docs/guides/erasure.md#3-stored-webhook-events)).
- **New server-only APIs**, callable through `auth.api` only (no HTTP route, no client method; the `authorize` policy is not consulted): `crmEraseContact` and `crmExportContactData` ([contacts](docs/architecture/contacts.md#completing-an-erasure-crmerasecontact-server-only)). `crmPruneWebhookEvents` accepts the new optional `failedOlderThanSeconds` ([retention guide](docs/guides/retention.md#prune-the-outbox-on-a-schedule)).
- **New warning log.** `crmCreateWebhook` and `crmUpdateWebhook` log a warning, with the webhook id and event names only, when a webhook receives contact data but subscribes to neither `contact.deleted` nor `"*"`. Such a webhook is not told when the contact is erased. Subscribe it to `contact.deleted` ([erasure guide §4](docs/guides/erasure.md#4-receivers)).
- **Use the `"transactional"` outbox mode** where the adapter supports transactions. In `"best-effort"` mode a failure can leave copies of an erased contact's events in the outbox; the call reports the failure (`500 CONTACT_ERASURE_FAILED`), and repeating it or calling `crmEraseContact` with the same id completes the erasure ([erasure guide, outbox modes](docs/guides/erasure.md#outbox-modes-use-transactional), [§7](docs/guides/erasure.md#7-failures-and-recovery)).
- **Contacts deleted before 0.1.5.** Their stored events keep their data until they are pruned or `crmEraseContact` is called with that contact's id ([erasure guide §8](docs/guides/erasure.md#8-contacts-deleted-before-015)).
- **Schedule pruning.** Nothing is pruned unless your code calls `crmPruneWebhookEvents`; loop while `hasMore` is `true` ([retention guide](docs/guides/retention.md#nothing-is-pruned-unless-you-schedule-it)).
- **New guides:** [erasure](docs/guides/erasure.md), [retention](docs/guides/retention.md) and [privacy](docs/guides/privacy.md).

**Known limitations.**

- **Erasure and export read the whole scope's outbox.** Their time grows with the number of stored events of the scope, not with the person's own data; `maxRecords` limits what an export returns, not what it reads. Run both as background jobs and prune on a schedule ([erasure guide §9](docs/guides/erasure.md#9-cost-and-scale)).
- **Recipient history is bounded by retention.** The export lists a webhook as a recipient only while its delivery rows are stored: pruning, or deleting the webhook, removes that history. Record what you need before you delete or prune ([privacy guide](docs/guides/privacy.md#which-webhooks-received-the-data-after-an-erasure)).
- **Data already delivered is outside the CRM.** A receiver learns of an erasure only if its webhook subscribes to `contact.deleted` (or `"*"`); tell other recipients yourself ([erasure guide §4](docs/guides/erasure.md#4-receivers)).
- **`crmDeleteContact` keeps activity records' text.** It detaches them; `crmEraseContact` with `activityRecords: "erase"` (the default) erases them ([erasure guide §6](docs/guides/erasure.md#6-activity-records)).

No migration is needed. <!-- PENDING: Q-05 --> (pending maintainer confirmation: this holds unless the maintainer decides that the library adds an outbox index, maintainer question Q-05; see [erasure guide §9](docs/guides/erasure.md#9-cost-and-scale).)
