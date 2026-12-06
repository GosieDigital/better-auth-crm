---
"@gosiedigital/better-auth-crm": patch
---

`crmDeleteContact` now erases the contact's stored webhook events. With the webhooks module enabled, the outbox copies of `contact.created`, `contact.updated`, `contact.linked`, `contact.unlinked`, and of notes and activities about the contact, are redacted to `{ "erased": true, "subject": { "type": "contact", "id": "…" } }`, and their pending deliveries are canceled (`lastError: "subject erased"`). In the `"transactional"` outbox mode this happens in the delete's transaction; in `"best-effort"` mode before and after it, and the call fails rather than report success after a partial erasure. The dispatcher no longer fans out or sends an event whose contact no longer exists, and `crmRetryWebhookDelivery` refuses such an event with the new `409 WEBHOOK_EVENT_ERASED`. Data already delivered to receivers is outside the CRM; receivers act on `contact.deleted`. No migration is needed.
