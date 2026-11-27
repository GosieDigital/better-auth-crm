# better-auth-crm

## 0.1.0

### Minor Changes

- 5c010ca: Companies API and contacts ↔ companies (ADR 0020).
  
  - New HTTP endpoints with `companies: true` (session + scope + `authorize`,
    also on `auth.api` and `authClient.crm.company.*`): `crmCreateCompany`,
    `crmGetCompany`, `crmListCompanies`, `crmUpdateCompany`, `crmDeleteCompany`.
    They appear in `auth.api`'s type with a literal `companies: true`; on the
    client use `crmClient<M, { companies: true }>()`.
  - `crmCompany` gains nullable `description`, `domain`, `industry`, `website`,
    `phone` and `ownerUserId` columns. Run your Better Auth migration.
  - New `company:create`, `company:delete` and `company:assign` actions;
    owner changes require `company:assign` (with `targetUserId`).
  - Contacts can belong to one company: `companyId` on create/update (needs
    `company:read` on a company of the same scope) and as a list filter.
    Deleting a company keeps its contacts and deals and detaches them.
  - New events `company.updated` and `company.deleted`; `company.created` and
    `lifecycle.stageChanged` are now emitted for companies. New activities
    `crm.company.created/updated/owner_changed` and
    `crm.contact.company_changed`.
  - Deleting a Better Auth user also clears `crmCompany.ownerUserId`.
- 39f24b2: Configurable lifecycle models, deals, and Better Auth 1.6–1.8 beta support.
  
  - **Breaking (pre-release):** `lifecycle: { stages, defaultStage }` is replaced
    by `lifecycle: { models: { contact, company, <pipeline> } }`. There are no
    built-in stages anymore. `DEFAULT_LIFECYCLE_STAGES` was removed, and the
    `$Infer` keys are now `CrmContact`, `CrmCompany`, `CrmDeal` and
    `CrmLifecycleStages`.
  - New: stage labels, descriptions, metadata, outcomes, final stages, and
    optional transition allow-lists, with compile-time validation.
  - New: deals module (`crmDeal`, `crmDealContact`, `crmDealTag`) with the
    server-only `crmCreateDeal` and `crmMoveDealStage` endpoints, lifecycle
    activities and typed events.
  - Peer range is now `>=1.6.0 <1.8.0 || >=1.8.0-beta.11 <1.8.0`. Tested
    against 1.6.0, 1.6.35, 1.7.0, 1.7.28 and 1.8.0-beta.11.
- f85b64b: Contacts API.
  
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
- 5e6464a: CRM API foundation for the upcoming Contacts, Companies and Deals endpoints.
  No new endpoints.
  
  - `authorize` policies now receive `entity` (the targeted record) and
    `getOrganizationMember(organizationId)` (reads the organization plugin's
    `member` model). `subject` is derived from the stored record for
    id-addressed records. Deny-by-default behavior is unchanged.
  - New `list` action for `contact`, `company` and `deal` in `crmStatements`.
  - New error codes: `UNAUTHORIZED`, `INVALID_CURSOR`, `CONTACT_NOT_FOUND`,
    `COMPANY_NOT_FOUND`, `INVALID_REFERENCE`, `DUPLICATE_RELATIONSHIP`.
  - New types: `CrmPage`, `CrmEntityRef`, `CrmEntityType`,
    `CrmOrganizationMember`.
- f85b64b: Contacts are independent CRM records; CRM scope replaces identity-based tenancy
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
- 7eb3f57: Relationship architecture (ADR 0021): the schema's declared references are the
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
