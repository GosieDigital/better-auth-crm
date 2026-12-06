---
"@gosiedigital/better-auth-crm": patch
---

`crmCreateWebhook` and `crmUpdateWebhook` log a warning when a webhook receives events that carry a contact's data (`contact.created`, `contact.updated`, `contact.linked`, `contact.unlinked`, `note.created`, `note.updated`, `activity.created`, `activity.updated`, `activity.tracked`) but is subscribed to neither `contact.deleted` nor `"*"`: such a webhook is not told when the contact is deleted or erased. `crmUpdateWebhook` also logs it when it re-enables a disabled webhook whose stored subscription is like that, even if the request does not change the events. The warning holds the webhook id and, on create and update of the events, the event names only. The subscription is stored and delivered as before: nothing is added to it and the request is not rejected. See the [erasure guide §4](docs/guides/erasure.md#4-receivers).
