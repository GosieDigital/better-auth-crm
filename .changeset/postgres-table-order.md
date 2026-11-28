---
"better-auth-crm": patch
---

Fix the first Better Auth migration on PostgreSQL (and other databases that
validate foreign keys at `CREATE TABLE`) when the companies module is
enabled. CRM tables are now declared after the CRM tables they reference.
Before, the migration created `crmContact` (with `companyId` → `crmCompany`)
before `crmCompany` and failed with `relation "crmCompany" does not exist`.
SQLite was not affected.

**Known limitation: enabling a module later.** When a database already has
CRM tables and a new module adds both a table and a column that references it
(for example enabling `companies` after `contacts`), Better Auth's migration
adds columns before it creates tables. On PostgreSQL this fails, and re-running
fails the same way. Workaround: `npx @better-auth/cli generate`, then run the
`CREATE TABLE` statements before the `ALTER TABLE … ADD COLUMN` statements.
See docs/architecture/better-auth-compatibility.md.
