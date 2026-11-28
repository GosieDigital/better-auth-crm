---
"better-auth-crm": minor
---

A contact's deals: `crmListContactDeals` (`GET /crm/contact/deals`) returns
the deal links (`crmDealContact` rows) of one contact, oldest first — the
reverse of `crmListDealContacts`. Before, deal ↔ contact links could only be
read from the deal side.

- Query: `contactId` plus the shared `limit` / `cursor` pagination. Returns
  `CrmPage<CrmDealContact>` (`dealId`, `contactId`, `role`, `createdAt`).
- Authorized like the other relationship lists (ADR 0025): `deal:list`
  first, with the policy's list constraint applied to the linked deals;
  `contact:read` on the contact; `deal:read` on every listed deal, failing
  closed with `403 FORBIDDEN`. Missing, other-scope and unreadable contacts
  are `404 CONTACT_NOT_FOUND`. No new permission statement.
- Registered only when contacts and deals are both enabled: on `auth.api`
  (and in its type) and on the client as `authClient.crm.contact.deals`.
- New type `ListContactDealsInput`. No schema change: `crmDealContact.contactId`
  is already indexed.
