---
"better-auth-crm": patch
---

Fix Better Auth migrations on PostgreSQL (and other databases that validate
foreign keys at `CREATE TABLE`) when the companies module is enabled. CRM
tables are now declared after the CRM tables they reference. Before, the
migration created `crmContact` (with `companyId` → `crmCompany`) before
`crmCompany` and failed with `relation "crmCompany" does not exist`. SQLite
was not affected.
