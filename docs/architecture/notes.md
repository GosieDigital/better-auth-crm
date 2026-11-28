# Notes

> **Status:** ✅ Notes API (`notes: true`).
> Decision record: [ADR 0030](../adr/0030-notes-api.md).

A note is free-form text that a CRM user writes about **one** contact,
company or deal: "Prefers email", "Asked for an enterprise quote", … Notes
belong to their record: they are removed with it.

## Model (`crmNote`)

| Field                                | Type   | Notes                                                                             |
| ------------------------------------ | ------ | --------------------------------------------------------------------------------- |
| `id`                                 | string |                                                                                   |
| `scopeId`                            | string | from the server-resolved scope; never changes                                     |
| `contactId` / `companyId` / `dealId` | string | **exactly one** is set; each column exists when its module is enabled; `cascade`  |
| `authorUserId`                       | string | the Better Auth user who wrote the note (the caller); `set null` on user deletion |
| `content`                            | string | 1–10,000 characters (`NOTE_MAX_LENGTH`), trimmed                                  |
| `createdAt` / `updatedAt`            | date   |                                                                                   |

Indexes: `scopeId`, each subject column, and `(subject, createdAt)` per
enabled subject module (Better Auth ≥ 1.7 creates compound indexes; 1.6
ignores them, see [compatibility](better-auth-compatibility.md#16-limitations)).

"Exactly one subject" is enforced by the service, as for timeline entries:
Better Auth's schema has no portable CHECK constraint
([ADR 0010](../adr/0010-crm-model-naming-and-subject-references.md)). The
subject is set at creation and never changes. Only `content` is updatable.

## API

HTTP endpoints (session + server-resolved scope + `authorize` policy), also
on `auth.api` with the caller's `headers`, and on the client with
`crmClient<M, { notes: true }>()`.

| Key             | Route                   | Input                                                   | Returns             |
| --------------- | ----------------------- | ------------------------------------------------------- | ------------------- |
| `crmCreateNote` | `POST /crm/note/create` | `{ contactId \| companyId \| dealId, content }`         | `CrmNote`           |
| `crmGetNote`    | `GET /crm/note/get`     | `{ noteId }`                                            | `CrmNote`           |
| `crmListNotes`  | `GET /crm/note/list`    | `{ contactId \| companyId \| dealId, limit?, cursor? }` | `CrmPage<CrmNote>`  |
| `crmUpdateNote` | `POST /crm/note/update` | `{ noteId, content }`                                   | `CrmNote`           |
| `crmDeleteNote` | `POST /crm/note/delete` | `{ noteId }`                                            | `{ success: true }` |

```ts
const note = await auth.api.crmCreateNote({
  body: { contactId: contact.id, content: "Interested in enterprise features" },
  headers,
});
await auth.api.crmUpdateNote({ body: { noteId: note.id, content: "Signed!" }, headers });
const { items, nextCursor } = await auth.api.crmListNotes({
  query: { contactId: contact.id, limit: 20 },
  headers,
});

// Client
const authClient = createAuthClient({ plugins: [crmClient<typeof models, { notes: true }>()] });
await authClient.crm.note.create({ dealId: deal.id, content: "Call back on Monday" });
```

- `crmListNotes` returns one record's notes, **newest first** (`createdAt`
  descending, ties broken by `id`), with the shared cursor pagination
  ([crm-api-foundation.md §5](crm-api-foundation.md#5-pagination)).
- An update with the content the note already has is a no-op: nothing is
  written and no event is emitted.
- `authorUserId`, `scopeId`, `id`, timestamps and (on update) the subject are
  not part of the input schemas: they are stripped, never stored.

## Permissions

| Operation       | Actions                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| create          | `note:create`, and `<entity>:read` on the subject                             |
| get             | `note:read` on the note, and `<entity>:read` on its subject                   |
| list a record's | `note:list`, and `<entity>:read` on the record                                |
| update / delete | `note:update` / `note:delete` on the note, and `<entity>:read` on its subject |

A note is visible only where its record is: every operation also needs read
access to the note's contact, company or deal. A policy that grants
`note:*` broadly therefore never exposes notes about records it hides.

For id-addressed actions the policy receives the stored note as `entity`:
`{ type: "note", id, scopeId, authorUserId }`. A policy can therefore let
authors edit only their own notes:

```ts
const authorize: CrmAuthorize = ({ action, session, entity }) => {
  if (action === "note:update" || action === "note:delete") {
    return entity?.authorUserId === session.user.id;
  }
  // Lists must match what `note:read` allows (ADR 0025):
  if (action === "note:list") return { where: { authorUserId: session.user.id } };
  // …
};
```

List constraints for `note:list` may use `id`, `authorUserId`, `contactId`,
`companyId` and `dealId` (`CRM_LIST_CONSTRAINT_FIELDS.note`). Every listed
note must also pass `note:read`; a page with an unreadable note fails closed
with `403 FORBIDDEN` ([ADR 0025](../adr/0025-list-authorization.md)).
Everything is denied without a policy.

`"note"` is a `CrmEntityType`: a policy that switches exhaustively over
`entity.type` (or over actions) must handle it and the new `note:list`
action.

## Security

- The scope always comes from the server. A note and its subject are in the
  same scope: the subject is loaded within the caller's scope and checked
  again inside the write transaction.
- Missing, other-scope and denied notes, and notes on a record the caller
  cannot read, are all `404 NOTE_NOT_FOUND`.
  Subjects are hidden the same way: `400 INVALID_REFERENCE` when adding a
  note, `404 <ENTITY>_NOT_FOUND` when listing a record's notes. A subject of
  a disabled module is treated as missing.
- The author cannot be spoofed: `authorUserId` is the session user.
- `note:create` and `note:list` are authorized before any database read.

## Relationship integrity

- Deleting a contact, company or deal removes its notes in the same
  transaction (`cascade`, applied by the relationship engine on every
  adapter, [relationships.md](relationships.md)). No `note.deleted` event is
  emitted for them; the record's own `*.deleted` event covers it.
- Deleting a Better Auth user keeps their notes and clears `authorUserId`.
- Unlike activity records, notes do not outlive their record, so deleting a
  contact erases the notes about them.

## Errors

| Code                   | Status | When                                                                     |
| ---------------------- | ------ | ------------------------------------------------------------------------ |
| `NOTE_NOT_FOUND`       | 404    | note missing, in another scope, denied, or its record unreadable         |
| `INVALID_REFERENCE`    | 400    | `crmCreateNote`: subject missing, in another scope, unreadable, disabled |
| `<ENTITY>_NOT_FOUND`   | 404    | `crmListNotes`: subject missing, in another scope, unreadable, disabled  |
| `FORBIDDEN`            | 403    | `note:create` or `note:list` denied; a listed note fails `note:read`     |
| `INVALID_CURSOR`       | 400    | malformed cursor                                                         |
| Better Auth validation | 400    | no or several subjects, empty or too long content, invalid limit         |

## Events

Emitted after the write commits:

- `note.created { note }`
- `note.updated { note, changes }`: `changes` is `["content"]`; field names,
  never values
- `note.deleted { noteId, scopeId }`: only for `crmDeleteNote`

Note writes add **no timeline entries** (roadmap decision D9), as for
activity records and tags.

## Limits

- Last write wins: two concurrent updates of the same note both succeed, the
  later one is kept. An update that races with a delete answers
  `404 NOTE_NOT_FOUND`.
- No full-text search and no list across records; notes are read through
  their record.
- Notes are plain text. Rendering (Markdown, mentions) is the application's
  choice.
