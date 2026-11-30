---
"@gosiedigital/better-auth-crm": patch
---

**One linked contact per user per scope now holds under concurrency**
(roadmap P-15). Two concurrent requests that linked the same Better Auth user
to two different contacts (`crmLinkContactUser`, or `crmCreateContact` with
`linkedUserId`) could both succeed. This affected every database, SQLite and
the memory adapter included. It broke the identity-linking invariant that
self-service policies (`entity.linkedUserId === session.user.id`) and
`crmGetContact({ linkedUserId })` rely on.

The "user not linked yet" check is now repeated inside the write transaction,
and verified again after commit. A request that finds another contact
holding the link undoes its own write and returns
`409 USER_ALREADY_LINKED`. A rejected create leaves no contact behind. No
event is emitted and no timeline entry is kept for an undone write. In the
rare case where both racing requests see each other, both are rejected and
the client can retry. No API, schema or migration change.
