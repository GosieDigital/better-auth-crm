---
"@gosiedigital/better-auth-crm": patch
---

**Fixed: webhooks and `enum` attributes on PostgreSQL with Better Auth up to 1.7.22.** Creating a webhook, or a custom attribute of type `enum` or `multiEnum`, failed there with `invalid input syntax for type json`. Both now work on every supported version. Stored data keeps its format, and this fix changes no table ([compatibility](docs/architecture/better-auth-compatibility.md#lists-in-json-columns-on-postgresql)).
