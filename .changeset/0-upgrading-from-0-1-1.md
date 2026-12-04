---
"@gosiedigital/better-auth-crm": patch
---

**Upgrading from 0.1.1.** 0.1.2 is a patch release. Configurations and
code written for 0.1.1 keep working, except for the points below.

- **No database migration unless you enable a new module.** The tables of
  0.1.1's modules are unchanged. Run Better Auth's migration only when you
  turn on `customAttributes: true` (adds `crmAttributeDefinition` and
  `crmAttributeValue`) or `segments: true` (adds `crmSegment`). MongoDB needs
  no migration.
- **`customAttributes: true` and `segments: true` are accepted.** In 0.1.1
  both were planned modules and `crm()` rejected them with
  `CrmConfigurationError`. Like notes, each needs contacts, companies or
  deals enabled.
- **`attributes` in a request body is no longer ignored.** 0.1.1 silently
  dropped an `attributes` field on contact, company and deal create and
  update. 0.1.2 validates it: a non-empty `attributes` object is rejected
  with `400 ATTRIBUTES_DISABLED` while `customAttributes` is off, and with
  `400 UNKNOWN_ATTRIBUTE` or `400 INVALID_ATTRIBUTE_VALUE` when it does not
  match the scope's definitions. Remove the field from such requests, or
  enable the module and define the attributes.
- **Deprecated segment types.** `CrmSegmentOperator`, `CrmSegmentCondition`
  and `CrmSegmentFilter` are still exported, unchanged, so code importing them
  compiles as before. The plugin no longer uses them: switch to
  `CrmQueryOperator`, `CrmQueryCondition` and `CrmQueryFilter`. They will be
  removed in a later minor release, marked **Breaking** (ADR 0033 §4).
- **Draft types now describe the implemented records.** `CrmSegment`,
  `CrmAttributeDefinition`, `CrmAttributeType` and `CrmAttributeEntity` keep
  their names but have the shapes of the stored records (for example
  `entityType` instead of `entity`, a `scopeId`, `filter: CrmQueryFilter`;
  `CrmAttributeType` adds `multiEnum`, `CrmAttributeEntity` adds `deal`).
  0.1.1 could not store such records; update code that built values of the
  0.1.1 drafts.
- **Concurrent links of one user** to two contacts in a scope: one request
  now fails with `409 USER_ALREADY_LINKED` (rarely both do; retry).
- **MongoDB:** `crm()` creates the CRM's indexes when Better Auth starts. If
  the database user lacks `createIndex`, a warning is logged; create the
  indexes yourself. Contacts, companies and deals created from 0.1.2 on store
  unset optional fields as `null`. Documents created by 0.1.1 are not
  rewritten, so treat a missing field as `null` on them.
