---
"@gosiedigital/better-auth-crm": patch
---

**Fixed (webhooks, roadmap P-15):** a contact create with `linkedUserId` or a `crmLinkContactUser` that lost a concurrent link of the same user was undone after its commit, but a dispatcher run between the commit and the undo could already deliver its `contact.created` / `contact.linked` events for a contact or link that no longer existed. These two operations now write their outbox events held (not due for one `webhooks.leaseMs`, locked like a dispatcher claim) and release them once the post-commit check passes; an undo deletes them while still held. If the request dies before releasing them, the hold expires and the events are delivered (at least once). No schema change.
