---
"better-auth-crm": minor
---

Notes API (ADR 0030). `notes: true` was schema-only; it now ships the API.

- New HTTP endpoints with `notes: true` (session + scope + `authorize`, also
  on `auth.api` and `authClient.crm.note.*`): `crmCreateNote`, `crmGetNote`,
  `crmListNotes` (one record's notes, newest first, cursor pagination),
  `crmUpdateNote` (content only) and `crmDeleteNote`. They appear in
  `auth.api`'s type with a literal `notes: true`; on the client use
  `crmClient<M, { notes: true }>()`.
- A note has exactly one subject (`contactId`, `companyId` or `dealId`) of
  the caller's scope, set at creation and never changed. `authorUserId` is
  the calling user, never input. Content is 1–10,000 characters, trimmed
  (`NOTE_MAX_LENGTH`). Notes are removed with their record; deleting the
  author's user clears `authorUserId`. Note writes add no timeline entries.
- **Authorization:** new action `note:list`. Adding a note needs
  `note:create` and `<entity>:read` on the subject (`400 INVALID_REFERENCE`
  otherwise); listing needs `note:list` (list constraints on `id`,
  `authorUserId`, `contactId`, `companyId`, `dealId`) and `<entity>:read` on
  the subject. `note:read` / `note:update` / `note:delete` receive the
  stored note as `entity`, now with `authorUserId`, and also need
  `<entity>:read` on the note's subject (`404 NOTE_NOT_FOUND` otherwise).
- **Breaking for policies that switch exhaustively:** `CrmEntityType` and
  `CrmEntityRef["type"]` include `"note"`; `CrmEntityRef` has an optional
  `authorUserId`.
- New error code `NOTE_NOT_FOUND`; new events `note.created`,
  `note.updated`, `note.deleted` (accepted by `crm()` only with
  `notes: true`); new types `CreateNoteInput`, `UpdateNoteInput`,
  `ListNotesInput`; new constant `NOTE_MAX_LENGTH`.
- **Migration:** `crmNote` gets `(contactId|companyId|dealId, createdAt)`
  compound indexes per enabled subject module. Run your Better Auth
  migration (Better Auth 1.6 ignores compound indexes).
