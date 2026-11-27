---
"better-auth-crm": minor
---

Contacts API.

- New HTTP endpoints (session + scope + `authorize`, also available as
  `auth.api.*` and `authClient.crm.contact.*`): `crmCreateContact`,
  `crmGetContact`, `crmListContacts`, `crmUpdateContact`, `crmDeleteContact`
  (see also the "decouple contacts" changeset for linking and scope).
- `crmContact` gains nullable `ownerUserId`, `jobTitle`, `phone` and
  `description` columns. Run your Better Auth migration.
- Contact lifecycle stages are validated and typed from
  `lifecycle.models.contact`. Updates go through the configured transition
  rules.
- New `contact:create`, `contact:delete` and `contact:assign` actions.
- New events: `contact.updated` and `contact.deleted`. `contact.created` and
  `lifecycle.stageChanged` are now emitted for contacts. New activity types:
  `crm.contact.created` and `crm.contact.updated`.
- Deleting a contact also deletes its activities, notes, tag assignments and
  deal links, on every adapter.
- `crm({ contacts: false })` removes the contact endpoints from the type of
  `auth.api`.
