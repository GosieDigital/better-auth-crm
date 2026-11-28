# 0021. Relationship architecture: declared references, portable referential actions

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

CRM records relate to each other: a contact belongs to a company, deals relate
to contacts and a company, tags are assigned to contacts, companies and deals,
activities and notes attach to a contact, company or deal, and several records
reference a Better Auth user as owner, linked identity, actor or author.

These relationships were already modeled consistently (ADR 0010, 0015, 0020),
as explicit foreign keys declared with `references` in each module's schema.
What was **not** consistent was enforcing them:

- what happens to referencing rows when a record is deleted was hand-coded
  per service (`deleteContact`, `deleteCompany`, the user-deletion hook),
  duplicating the schema's `onDelete` rules;
- the user-deletion hook listed only contact and company fields, so on
  adapters without foreign keys (memory, MongoDB) deleting a user left
  `crmDeal.ownerUserId`, `crmNote.authorUserId` and `crmActivity.actorUserId`
  pointing at a deleted user;
- a new module adding a reference to an existing record would silently
  orphan rows unless every delete path was updated by hand;
- linking a contact to a company validated the company before the write
  transaction, so a concurrent delete could leave a dangling reference.

The roadmap adds Deals, Activities, Notes and Tags APIs, each adding
relationship operations. They need one predictable foundation.

## Decision

1. **Relationships stay explicit and typed.** 0..1 references are nullable
   fields on the owning record (`crmContact.companyId`, `crmDeal.companyId`,
   `ownerUserId`, …). Many-to-many relationships are dedicated join tables
   with a compound unique index (`crmDealContact`, `crmContactTag`, …).
   Activities and notes keep one nullable subject field per subject type.
   **No generic polymorphic relation table** and no relationship graph API.
2. **The schema's `references` are the single source of truth.**
   `core/relationships.ts` derives every reference from the built plugin
   schema (`crmReferences`) and validates it when `crm()` is called:
   only `cascade` and `set null`; `set null` fields must be explicitly
   optional (`required: false` — Better Auth treats an omitted `required` as
   NOT NULL); every reference targets `id`; a model removed by `cascade` must
   not itself be referenced (cascades are one level deep); outside the CRM
   only Better Auth's `user` may be referenced — the only external model whose
   deletion runs the actions — and only with `set null`: deleting an
   authentication identity never deletes CRM data.
3. **Referential actions are applied explicitly and portably.**
   `applyCrmDeleteActions` runs a deleted record's declared actions in the
   delete's transaction (`deleteMany` for `cascade`, `updateMany` for
   `set null`), confined to the record's scope on scoped tables. Contact
   deletion, company deletion and user deletion all use it, so behavior is the
   same with or without database foreign keys, and new references are covered
   automatically.
4. **Relationship writes re-check every newly referenced target inside the
   write transaction** after the authorized check outside it: CRM records with
   `assertCrmRecordInScope` (after `assertCrmReference`), Better Auth users
   (owners, linked users) with `assertBetterAuthUser` on the transaction (since [ADR 0026](0026-scope-membership-of-user-references.md): `assertCrmScopeUser`, which also requires scope membership). The
   policy is not re-run inside the transaction.
5. **No new public endpoints.** The only relationship with an API today,
   contact → company, is managed through `crmCreateContact` /
   `crmUpdateContact` (`companyId`) and listed with
   `crmListContacts({ companyId })`. A parallel "link" endpoint would compete
   with it. Relationship endpoints for deals, tags, notes and activities come
   with those entities' APIs and follow the rules in
   [relationships.md](../architecture/relationships.md).

## Alternatives considered

- **Generic relation table** `crmRelation(fromType, fromId, toType, toId, kind)`.
  Flexible, but no foreign keys or cascades, no portable uniqueness per pair,
  every relationship rule (cardinality, allowed pairs, permissions) moves into
  application code, and every read needs extra lookups. Rejected (ADR 0010
  already rejected polymorphic references for the same reasons).
- **Rely on database foreign keys only.** Correct on Postgres/MySQL/SQLite with
  enforcement, wrong on memory and MongoDB — the plugin is database-agnostic.
- **Keep hand-written delete lists.** They already drifted (the user-deletion
  gap above). Rejected.
- **Recursive cascades.** Not needed by the current schema (no cascaded model
  is referenced) and would require loading ids before deleting. The
  configuration-time check makes the one-level limit explicit; recursion can be
  added if a future schema needs it.
- **A dedicated contact ↔ company link endpoint.** Duplicates
  `crmUpdateContact`'s `companyId` with the same authorization. Rejected.

## Consequences

- Deleting a contact, a company or a Better Auth user removes or clears every
  declared reference on every adapter; deleting a user now also clears deal
  owners, note authors and activity actors on adapters without foreign keys.
- A module that adds a reference gets correct delete behavior without touching
  delete code; an invalid declaration fails at `crm()`.
- Writes to scoped tables during referential actions are confined to the
  deleted record's scope; on SQL databases the foreign keys additionally act
  across scopes (references from another scope cannot be created through the
  API).
- Not covered: transactions on adapters without them (memory: no isolation),
  and uniqueness checks that are check-then-insert (join tables on Better Auth
  1.6, one linked contact per user per scope).
