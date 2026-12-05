---
"@gosiedigital/better-auth-crm": patch
---

**Record version counter (schema change: run the Better Auth migration).** Contacts, companies, deals, activity records, notes, tags, custom attribute definitions and segments have a new `version` column: `0` when created, incremented by every CRM write of the record. Lifecycle hook guards compare it instead of `updatedAt` (ADR 0037).

- **Fixed:** a write that changed a record in the same millisecond as a `before*` hook loaded it was not detected. Guarded writes now answer `409 RECORD_CONFLICT` for any write since the hook saw the record, and also when a reference the hook saw (`companyId`, `ownerUserId`, …) was cleared because the referenced record or user was deleted.
- **Fixed:** guarded writes, webhook secret rotation and delivery retry no longer compare stored dates, so a database that stores whole seconds no longer turns them into conflicts.
- **Migration:** run `npx @better-auth/cli migrate` (or `generate` for Prisma / Drizzle) after upgrading. The column is nullable, so it can be added to existing tables on Better Auth 1.6 and 1.7; existing rows need no backfill: they hold `NULL` (Better Auth 1.6; on MongoDB the field is simply missing) or `0` (Better Auth 1.7 fills the default), and either counts as a version of its own until the first write. Verified by upgrading 0.1.3 databases to 0.1.4 on SQLite, PostgreSQL 16, MySQL 8.4 and MongoDB 7, with Better Auth 1.6.35 and 1.7.28.
- Records, event payloads and webhook payloads include `version` (`number | null`, read-only). The record types gain `version?: number | null`.
- Writes that bypass the CRM must increment `version` to be detected by hook guards; changing `updatedAt` alone is no longer enough.
