---
"better-auth-crm": minor
---

CRM API foundation for the upcoming Contacts, Accounts and Deals endpoints.
No new endpoints.

- `authorize` policies now receive `entity` (the targeted record) and
  `getOrganizationMember(organizationId)` (reads the organization plugin's
  `member` model). `subject` is derived from the stored record for
  id-addressed records. Deny-by-default behavior is unchanged.
- New `list` action for `contact`, `account` and `deal` in `crmStatements`.
- New error codes: `UNAUTHORIZED`, `INVALID_CURSOR`, `CONTACT_NOT_FOUND`,
  `ACCOUNT_NOT_FOUND`, `INVALID_REFERENCE`, `DUPLICATE_RELATIONSHIP`.
- New types: `CrmPage`, `CrmEntityRef`, `CrmEntityType`,
  `CrmOrganizationMember`.
