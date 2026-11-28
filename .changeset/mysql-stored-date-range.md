---
"better-auth-crm": patch
---

Dates the CRM stores from caller input — deal `expectedCloseDate`, activity
`occurredAt` and `dueAt`, and `crmTrackActivity`'s `occurredAt` — must now lie
between `1970-01-02T00:00:00.000Z` and `2038-01-18T00:00:00.000Z` (inclusive).
Values outside are rejected with `400 VALIDATION_ERROR` on every database.

Better Auth creates `date` fields as MySQL `timestamp(3)` columns, which only
hold 1970 to 2038-01-19. Before, a date outside that window failed on MySQL
with a database error (500), for example a deal closing in 2040; SQLite and
PostgreSQL stored it. The range keeps a day of margin for `mysql2`'s default
local-time conversion. Date filters (`createdBefore`, `dueAfter`, …) are not
limited.
