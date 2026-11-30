# Relationships

> **Status:** ✅ Declared references with portable referential actions
> (`src/core/relationships.ts`). Decision record:
> [ADR 0021](../adr/0021-relationship-architecture.md).

CRM relationships are **explicit, typed foreign keys** declared in the module
schemas. There is no generic relation table. The plugin derives every
relationship from the schema and enforces it the same way on every adapter.

## The relationship model

| Relationship                               | Cardinality            | Stored as                                                                 | On delete of the target                                           | API today                                                                                                                                                    |
| ------------------------------------------ | ---------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Contact → Company                          | 0..1                   | `crmContact.companyId`                                                    | `set null` (contact kept)                                         | `crmCreateContact` / `crmUpdateContact` (`companyId`), `crmListContacts({ companyId })`                                                                      |
| Deal → Company                             | 0..1                   | `crmDeal.companyId`                                                       | `set null` (deal kept)                                            | `crmCreateDeal` / `crmUpdateDeal` (`companyId`), `crmListDeals({ companyId })`                                                                               |
| Deal ↔ Contact                             | n..m                   | join table `crmDealContact` (unique pair, `role?`)                        | `cascade` (link removed)                                          | `crmLinkDealContact` / `crmUnlinkDealContact`, `crmListDealContacts` / `crmListContactDeals`                                                                 |
| Tag ↔ Contact / Company / Deal / Activity  | n..m                   | `crmContactTag` / `crmCompanyTag` / `crmDealTag` / `crmActivityRecordTag` | `cascade` (assignment removed; deleting the tag removes them too) | `crmAssignTag` / `crmUnassignTag`, `crmListRecordTags`, `crmListTaggedRecords` ([tags.md](tags.md))                                                          |
| Timeline entry / Note → subject            | exactly one            | `contactId` / `companyId` / `dealId` on the row                           | `cascade` (entry / note removed)                                  | `crmListTimeline`, `crmCreateNote` / `crmListNotes({ contactId, … })` ([notes.md](notes.md))                                                                 |
| Activity record → Contact / Company / Deal | 0..1 each, independent | `crmActivityRecord.contactId` / `companyId` / `dealId`                    | `set null` (activity kept)                                        | `crmCreateActivity` / `crmUpdateActivity`, `crmListActivities({ contactId, … })` ([activities.md](activities.md))                                            |
| Record → Better Auth user                  | 0..1                   | `ownerUserId`, `linkedUserId`, `actorUserId`, `authorUserId`              | `set null` (record kept)                                          | owner/link fields of contacts, companies, deals and activities (target must be in the scope, [ADR 0026](../adr/0026-scope-membership-of-user-references.md)) |

Fields and join tables exist only when both modules are enabled (for example
`crmContact.companyId` needs `companies: true`).

## Referential actions (`core/relationships.ts`)

- `crmReferences(options)` reads every `references` declaration of the enabled
  modules. It is validated when `crm()` is called (`CrmConfigurationError`):
  - only `cascade` and `set null`;
  - `set null` fields must be explicitly optional (`required: false`; Better
    Auth treats an omitted `required` as required and creates a NOT NULL
    column);
  - every reference targets `id` (actions match on the deleted record's id);
  - a model removed by `cascade` must not itself be referenced (one level of
    cascade, so applying one record's actions is complete);
  - outside the CRM only Better Auth's `user` may be referenced, and only
    with `set null` (user deletion is the only external delete that runs the
    actions, through the `user.delete.after` hook).
- `applyCrmDeleteActions(trx, options, { model, id, scopeId })` applies a
  deleted record's actions in the delete's transaction: `deleteMany` for
  `cascade`, `updateMany` (field → `null`) for `set null`. On tables with a
  `scopeId` the writes are confined to the deleted record's scope.

Used by `crmDeleteContact`, `crmDeleteCompany`, `crmDeleteDeal` and the `user.delete.after`
hook. Because the actions are explicit, deleting behaves the same on SQL
databases with enforced foreign keys and on the memory and MongoDB adapters,
which have none. On SQL databases the foreign keys additionally act on rows of
other scopes (which the API cannot create).

## Writing a relationship

Every relationship write follows the same rules (see
[crm-api-foundation.md](crm-api-foundation.md#2-scope-isolation)):

1. Load the record being changed with its write action (`findCrmRecord`,
   e.g. `contact:update`). Missing, other-scope and denied are the same `404`.
2. Validate the other side with at least its read action
   (`assertCrmReference`, e.g. `company:read`): it must exist **in the same
   scope**. Missing, other-scope and unreadable are the same
   `400 INVALID_REFERENCE`. Clearing a 0..1 reference needs only step 1.
3. For join tables, reject duplicates (`assertCrmRelationshipAbsent`,
   `409 DUPLICATE_RELATIONSHIP`); the compound unique index is the final
   guard on Better Auth ≥ 1.7.
4. Inside the write transaction, re-check every newly referenced target —
   CRM records with `assertCrmRecordInScope`, Better Auth users (owners,
   linked users) with `assertCrmScopeUser(access, { userId, reference }, trx)`,
   which also re-reads the user's scope membership — so a concurrent delete
   cannot leave a dangling reference. A membership removal is caught only if
   it committed before the re-check; it is not serialized with the write
   except on SQLite ([ADR 0026](../adr/0026-scope-membership-of-user-references.md)). The policy is not
   re-run inside the transaction.
5. Record the change on the timeline with ids only (e.g.
   `crm.contact.company_changed { from, to }`).

## Adding a relationship (future modules)

- Declare it in the schema with `references` and an explicit `onDelete`
  (`set null` for "keep the record", `cascade` for "the row only exists for
  this relationship"). Delete behavior follows automatically.
- 0..1 → a nullable field on the owning record. n..m → a join table with a
  compound unique index on the pair. Never a polymorphic `type` + `id` pair.
- Expose writes through the owning entity's API (as `companyId` on contacts),
  or through link/unlink endpoints of the entity whose API owns the join
  table (e.g. deal ↔ contact with the Deals API). Do not add a second way to
  manage an existing relationship.

## Concurrency and limits

- Reference checks happen before the write and are repeated inside the write
  transaction, so a target deleted before the re-check is rejected and
  nothing is written. The re-check is a plain read, not a lock: a delete
  that commits **after** it and before the insert is still a race. On SQLite
  with transactions enabled, transactions serialize writes, so it cannot
  occur there. On Postgres the foreign key rejects such a write, but with a
  raw database error (500), not a CRM error code. On MySQL, Better Auth's
  migration creates no foreign keys (MySQL ignores inline `REFERENCES`), so
  such a write **can commit an orphaned row** (for example a
  `crmDealContact` link and its timeline entry for a deleted deal; reproduced
  with concurrent requests, roadmap P-14)
  ([compatibility › MySQL](better-auth-compatibility.md#mysql)). The memory adapter has no transaction isolation.
  Adapters without transactions enabled run the re-check immediately before
  the write ([Transactions](better-auth-compatibility.md#transactions)).
- Uniqueness that the database cannot express portably remains
  check-then-insert for join-table pairs on Better Auth 1.6 (the compound
  unique index exists on ≥ 1.7). One linked contact per user per scope is
  checked before the write, inside its transaction and again after commit,
  where a request that lost the race undoes its own write
  ([contacts.md › Linking](contacts.md#link--unlink-a-better-auth-user)).
- SQLite (with foreign keys) and the memory adapter (without) are tested
  locally; PostgreSQL 16 (with foreign keys) and MySQL 8.4 (without) in CI.
  MongoDB is not verified.

## Tests

`tests/integration/relationships.test.ts` (generic integrity checks driven by
the declared references, on SQLite and the memory adapter; user deletion;
concurrent deletion), `tests/unit/relationships.test.ts` (derivation and
validation rules), plus the relationship tests in `companies.test.ts` and
`deals.test.ts` (company association, contact links, duplicates, concurrent
deletion of the referenced record).
