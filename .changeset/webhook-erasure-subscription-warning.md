---
"@gosiedigital/better-auth-crm": patch
---

`crmCreateWebhook` and `crmUpdateWebhook` log a warning when a webhook receives events that carry a contact's data (`contact.created`, `contact.updated`, `contact.linked`, `contact.unlinked`, `note.created`, `note.updated`, `activity.created`, `activity.updated`, `activity.tracked`) but is subscribed to neither `contact.deleted` nor `"*"`: such a webhook is not told when the contact is erased. The warning holds the webhook id and the event names only. The subscription is stored and delivered as before. See the [erasure guide §4](docs/guides/erasure.md#4-receivers).
