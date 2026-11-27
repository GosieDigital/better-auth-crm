---
"better-auth-crm": minor
---

Relationship architecture (ADR 0021): the schema's declared references are the
single source of truth for CRM relationships.

- Deleting a contact, a company or a Better Auth user now applies every
  declared `onDelete` action explicitly (`cascade` / `set null`), confined to
  the record's scope, on every adapter. Deleting a user now also clears
  `crmDeal.ownerUserId`, `crmNote.authorUserId` and `crmActivity.actorUserId`
  on adapters without foreign keys (memory, MongoDB); previously only contact
  and company references were cleared there.
- Relationship declarations are validated when `crm()` is called: only
  `cascade` / `set null`, `set null` only on explicitly optional fields
  (`required: false`), references target `id`, no nested cascades, and
  outside the CRM only Better Auth's `user` may be referenced, never with
  `cascade`.
- Relationship writes re-check every newly referenced record inside the write
  transaction — a contact's company, and the owner or linked user of contacts
  and companies — so a concurrent delete yields `400 INVALID_REFERENCE`
  instead of a dangling reference.
- No API changes.
