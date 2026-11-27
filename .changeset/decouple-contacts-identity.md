---
"better-auth-crm": minor
---

Contacts are independent CRM records; CRM scope replaces identity-based tenancy
(ADR 0019). Breaking for the unreleased contact/foundation API.

- **Contacts no longer require a Better Auth user.** `crmContact.userId`
  (required, unique, cascade) is replaced by optional `linkedUserId`
  (set null). Contacts gain `firstName`, `lastName` and `email`; a name or an
  email is required. `crmContactDisplayName()` derives a display name.
- **Optional identity linking:** `crmLinkContactUser` / `crmUnlinkContactUser`
  (`authClient.crm.contact.linkUser/unlinkUser`), new `contact:link` action,
  `contact.linked` / `contact.unlinked` events and activities. One linked
  contact per user per scope. `linkedUserId` cannot be set through update.
- **CRM scope:** every CRM record has a required, immutable `scopeId`. New
  `scope` option (`{ resolve }`), `crmOrganizationScope()` and
  `CRM_DEFAULT_SCOPE_ID`. Without `scope`, everything is in `"default"`.
  Every lookup, list and relationship check is confined to the resolved
  scope. Server-only deal endpoints accept `scopeId`.
- **Companies are independent of organizations:** the company model has its
  own `name` and no `organizationId`; the companies module does not require the
  `organization` plugin. Tag slugs are unique per scope.
- **Policy context:** `subject` is removed; policies receive `scope`,
  `entity` (with `scopeId` and, for contacts, `linkedUserId`) and
  `targetUserId` for `contact:assign` / `contact:link`. `CrmSubjectRef`,
  `findCrmSubjectRecord` and `crmSubjectSchema` are removed.
- `crmGetContact` takes `{ contactId }` or `{ linkedUserId }`;
  `crmListContacts` adds `linkedUserId` and `email` filters.
- New error codes `SCOPE_NOT_RESOLVED`, `INVALID_SCOPE`,
  `CONTACT_NAME_OR_EMAIL_REQUIRED`, `USER_ALREADY_LINKED`,
  `CONTACT_ALREADY_LINKED`; removed `INVALID_SUBJECT`, `CONTACT_ALREADY_EXISTS`.
- `contact.deleted` payload is `{ contactId, scopeId }`. New activity
  `crm.contact.owner_changed`.
- Deleting a Better Auth user never deletes contacts; their references to the
  user are cleared on every adapter.
- Migration: reset development databases (nothing was published), or follow
  docs/architecture/data-model.md#migrating-from-the-pre-release-contact-schema.
- Operating models: omit `scope` for a single-tenant CRM (shared data context,
  not tenant isolation), pass `{ resolve }` for your own multi-tenancy, or
  `crmOrganizationScope()` for Better Auth organizations (now fails at
  initialization without the organization plugin). New optional
  `scope.requiresPlugins`.
