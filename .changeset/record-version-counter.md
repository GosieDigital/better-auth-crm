---
"@gosiedigital/better-auth-crm": patch
---

**Record version counter (schema change: run the Better Auth migration).** Contacts, companies, deals, activity records, notes, tags, custom attribute definitions and segments have a new `version` column: `0` when created, incremented by every CRM write of the record. Lifecycle hook guards compare it instead of `updatedAt` (ADR 0037).

- **Fixed:** a write that changed a record in the same millisecond as a `before*` hook loaded it was not detected. Guarded writes now answer `409 RECORD_CONFLICT` for any write since the hook saw the record, and also when a reference the hook saw (`companyId`, `ownerUserId`, …) was cleared because the referenced record or user was deleted.
- **Fixed:** guarded writes, webhook secret rotation and delivery retry no longer compare stored dates, so a database that stores whole seconds no longer turns them into conflicts.
- **Migration:** run `npx @better-auth/cli migrate` (or `generate` for Prisma / Drizzle) after upgrading. The column is nullable, so it can be added to existing tables on Better Auth 1.6 and 1.7; existing rows need no backfill (`NULL` counts as a version of its own until the first write).
- Records, event payloads and webhook payloads include `version` (`number | null`, read-only). The record types gain `version?: number | null`.
- Writes that bypass the CRM must increment `version` to be detected by hook guards; changing `updatedAt` alone is no longer enough.
