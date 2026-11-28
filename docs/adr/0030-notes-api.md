# 0030. Notes API: one subject per note, authored by the caller, removed with the record

- **Status:** Accepted
- **Date:** 2026-11-28
- **Refines:** [0009](0009-mvp-scope.md) (notes are MVP),
  [0018](0018-tenant-scoped-access-and-list-contract.md) (`list` separate
  from `read`), [0025](0025-list-authorization.md) (list authorization),
  [0027](0027-configuration-matches-runtime.md) (closes its open question)

## Context

ADR 0009 lists notes in the MVP. Until now `notes: true` only added the
`crmNote` table (scope, one subject reference with `cascade`, `authorUserId`
with `set null`, `content`, timestamps): no service, endpoints or events.
ADR 0027 kept that schema-only state and left open whether to make the
module `planned` before 0.1. The
[MVP completion plan](../roadmap/mvp-completion-plan.md) (B-03, decisions
D1, D3 and D9) recommends shipping the API.

## Decision

1. **Ship the API; `notes` stays `available`** (D1). This closes the
   ADR 0027 question without breaking `notes: true`.
2. **Five HTTP endpoints under `/crm/note/*`:** `crmCreateNote`,
   `crmGetNote`, `crmListNotes`, `crmUpdateNote`, `crmDeleteNote`
   (`authClient.crm.note.*`), registered with `notes: true` and present in
   `auth.api`'s type with a literal `true` (a `notes` type parameter on
   `CrmPlugin`, as in ADR 0017 and ADR 0024).
3. **Exactly one subject, immutable.** Create and list take exactly one of
   `contactId`, `companyId`, `dealId`. The update schema has no subject
   field; only `content` changes.
4. **The author is the caller.** `authorUserId` is the session user and is
   never read from input. It is not checked for scope membership
   (ADR 0026: attribution, not assignment).
5. **Authorization** (D3, D9):
   - a new `note:list` action, separate from `note:read`;
   - create: `note:create` (before any read) and `<entity>:read` on the
     subject, else `400 INVALID_REFERENCE`, re-checked in the write
     transaction;
   - list: `note:list` (before any read, list constraint applied) and
     `<entity>:read` on the subject, else `404 <ENTITY>_NOT_FOUND`; every
     listed note passes `note:read`;
   - get / update / delete: `note:<action>` against the stored note **and**
     `<entity>:read` on its subject; hidden notes (including notes on a
     record the caller cannot read) are `404 NOTE_NOT_FOUND`. D9 named the
     subject check for create and list; it applies to every operation
     because the note's policy reference does not carry its subject, so a
     policy could not otherwise keep notes about hidden records hidden;
   - `note` is a `CrmEntityType`; its policy reference carries
     `authorUserId`, and `note:list` constraints may use `id`,
     `authorUserId` and the subject columns.
6. **Lifecycle.** Notes cascade with their subject (already declared, applied
   portably by the relationship engine). Deleting the author's user clears
   `authorUserId`. Note writes add no timeline entries (D9).
7. **Events** `note.created`, `note.updated` and `note.deleted`, declared in
   `CRM_EVENT_SOURCES` with the `notes` module. No event for notes removed
   with their subject.
8. **Schema:** `(contactId|companyId|dealId, createdAt)` indexes per enabled
   subject module, for "a record's notes, newest first". Added before the
   0.1 schema freeze.

## Alternatives considered

- **`crmAddNote`** (the name in api-design.md and the roadmap). Every other
  create endpoint is `crmCreate<Entity>` at `/crm/<entity>/create`, and the
  key's verb always matches the path's action. `crmCreateNote` keeps that
  rule; the documented client call `authClient.crm.note.create` is
  unchanged.
- **Make `notes` `planned`** until a later release. Breaks `notes: true` and
  drops the table from existing schemas, for no gain once the API exists.
- **Reuse `note:read` for lists.** Against ADR 0018, and it would leave no
  place for a list constraint.
- **Subject check on create and list only** (D9 read literally). A policy
  granting `note:read` broadly would then expose, by id, notes about records
  it hides. Adding the subject ids to the policy reference instead would
  leave that leak as the default.
- **Write timeline entries for notes.** The note itself is the history; a
  `crm.note.created` entry would duplicate content-free noise and couple the
  notes module to activities.
- **A list across records** (all notes of the scope, filtered by author).
  Not needed for the MVP; notes are read through their record.
- **Optimistic concurrency on update.** Last write wins, as for every other
  non-stage field.

## Consequences

- `CrmEntityType` and `CrmEntityRef["type"]` include `"note"`. Policies that
  switch exhaustively over entity types must handle it.
- `note:list` is a new action: policies that allowed notes by listing
  actions explicitly must add it.
- The new compound indexes need a migration on Better Auth ≥ 1.7.
- `crmClient` accepts `{ notes: true }`.
