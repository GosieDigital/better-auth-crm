# @gosiedigital/better-auth-crm

## 0.1.0

### Minor Changes

- 96c80eb: First release: a headless, framework-agnostic and database-agnostic CRM
  plugin for Better Auth 1.6 and 1.7.
  
  **Modules** (enable each in `crm({ … })`; disabled modules add no tables and
  no endpoints, at runtime and in `auth.api`'s type):
  
  - **Contacts** (default on): CRM records with their own identity; linking
    one to a Better Auth user is optional (`crmLinkContactUser`). Create, get
    (by id or linked user), list with filters, update, delete. Linking and
    unlinking are compare-and-set: a link changed concurrently returns
    `409 LINK_CONFLICT`.
  - **Companies** (`companies: true`): independent of Better Auth
    organizations. Contacts and deals belong to at most one company.
  - **Deals** (`deals: true` plus a pipeline in `lifecycle.models`): pipelines
    and stages from your configuration, an amount in integer minor units
    (`0` to `CRM_DEAL_AMOUNT_MAX`, 2,147,483,647) with a currency, expected
    close date, owner, company and any number of contacts
    (`crmLinkDealContact`, `crmListDealContacts`, `crmListContactDeals`).
    Stages change only through `crmMoveDealStage`; reaching an outcome stage
    sets `status` (`won` / `lost`) and `closedAt`.
  - **Activities** (`activities: true`): calls, meetings, emails and tasks
    (status, due date) linked to a contact, company and deal; kept when those
    are deleted. Also the record **timeline**: every contact, company and deal
    write is recorded and read back with `crmListTimeline`, and server code
    adds its own events with the **server-only** `crmTrackActivity` (no HTTP
    route, no session, no policy).
  - **Notes** (`notes: true`): notes on one contact, company or deal, authored
    by the caller, removed with the record.
  - **Tags** (`tags: true`): tags shared per scope, on contacts, companies,
    deals and activities.
  
  **Lifecycles:** no built-in stages. You define lifecycle models for contacts,
  companies and deal pipelines (stages, labels, metadata, outcomes, final
  stages, optional transition allow-lists). Stage names become TypeScript
  unions in inputs, results and events. Stage changes are compare-and-set: a
  concurrent change returns `409 STAGE_CONFLICT`.
  
  **Security model:**
  
  - HTTP endpoints need a session and are **denied by default**: configure an
    `authorize` policy. Policies receive the action, the stored record and the
    scope. `crmStatements` / `crmAccessControl` describe every action.
  - **CRM scope** (`scope` option): omit it for a single-tenant CRM, pass
    `{ resolve, isUserInScope }` for your own tenancy, or use
    `crmOrganizationScope()` for Better Auth organizations. Every read, write,
    list and relationship check is confined to the resolved scope. Missing,
    other-scope and denied records get the same `404`.
  - Owners and linked users must belong to the scope.
  - Lists never return a record the caller may not read: return a list
    constraint (`{ where: { ownerUserId } }`) for `<entity>:list`; a page with
    an unreadable record fails with `403`.
  
  **Also included:** typed in-process events (`events` option, validated at
  `crm()`), the client plugin `crmClient()` (`authClient.crm.*`), keyset cursor
  pagination, `CRM_ERROR_CODES` with stable codes, and `$Infer` types.
  
  **Compatibility:** Better Auth `>=1.6.0 <1.8.0`, and 1.8 betas from
  `1.8.0-beta.11` (1.8.0 stable is admitted once it is released and tested).
  Node.js ESM. The full test suite runs on SQLite, PostgreSQL 16, MySQL 8.4
  and Better Auth's memory adapter; MongoDB is not tested.
  
  **Before you start:** run Better Auth's migration (`npx @better-auth/cli
  migrate` or `generate`) after enabling modules. Known limitations are listed
  in each module document, notably: enabling `companies` or `deals` later on an
  existing PostgreSQL database needs the generated SQL reordered; dates stored
  from input must lie between 1970-01-02 and 2038-01-18 (MySQL `timestamp`);
  deal amounts above `CRM_DEAL_AMOUNT_MAX` are rejected with `400` on every
  database (PostgreSQL and MySQL store them in a 32-bit `integer` column);
  activity record text outlives a deleted contact. While the version is `0.x`,
  minor releases may contain breaking changes, each called out in this
  changelog (ADR 0031).
