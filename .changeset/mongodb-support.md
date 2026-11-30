---
"@gosiedigital/better-auth-crm": patch
---

**MongoDB is now tested** (MongoDB 7, replica set, full suite in CI). Two
MongoDB issues found by the new job are fixed:

- **First writes stalled for about a minute on a fresh database.** Better
  Auth's MongoDB adapter (≥ 1.7) builds compound indexes lazily, outside the
  transaction that triggers them, and that build waits on the open
  transaction until MongoDB aborts it. `crm()` now builds its indexes once at
  initialization, outside any transaction. A missing `createIndex` permission
  is logged, not fatal.
- **Unset fields were missing instead of `null`.** Contacts, companies and
  deals created without an optional field now store it as `null` on every
  adapter, so records read the same on MongoDB and SQL databases.

See docs/architecture/better-auth-compatibility.md › MongoDB for the setup
(pass `client` to `mongodbAdapter`; transactions need a replica set).
