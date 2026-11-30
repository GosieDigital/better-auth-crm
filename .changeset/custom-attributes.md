---
"@gosiedigital/better-auth-crm": patch
---

**Custom attributes** (`customAttributes: true`, ADR 0033): fields your CRM
users define at runtime, per scope, on contacts, companies and deals, with
no database migration per field. The module was reserved as `planned` until
now and is additive.

- Definition endpoints `crmCreateAttribute`, `crmGetAttribute`,
  `crmListAttributes`, `crmUpdateAttribute` and `crmDeleteAttribute`, with
  the new `attribute:*` statements and `attribute.created`, `.updated` and
  `.deleted` events.
- Types: `string`, `number` (safe integers), `boolean`, `date`, `enum` and
  `multiEnum`. `key`, `type` and record type are immutable. An option still
  in use cannot be removed.
- Contact, company and deal create/update accept `attributes`; responses
  include them. Values are validated server-side on every path. Unknown keys,
  wrong values and `attributes` with the module off are rejected with `400`,
  never dropped. Concurrent writes to one record never duplicate values.
- Values follow the record's authorization. Events and timeline entries name
  changed attributes (`attributes.<key>`), never their values.
- Optional compile-time typing through `CrmAttributeRegistry`.

Enabling the module needs one Better Auth migration
(`crmAttributeDefinition`, `crmAttributeValue`). Nothing changes when it is
off.
