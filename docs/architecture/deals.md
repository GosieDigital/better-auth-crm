# Deal architecture

## Conceptual model

A **deal** is a unit of potential or realized business that moves through a
pipeline. Pipelines are deal lifecycle models
([lifecycle.md](lifecycle.md)). Deals are first-class CRM records, alongside
contacts and companies, and are not attributes of either.

```
                      ┌──────────────┐ 0..1  companyId (set null)
                      │   crmDeal    │──────────────────────────▶ crmCompany
 user ◀── ownerUserId │ pipeline     │
     (set null)       │ stage        │ *          *
                      │ status       │◀──── crmDealContact ────▶ crmContact ··▶ user (optional link)
                      │ amount/curr. │       (role?)
                      └──────┬───────┘
          ┌──────────────────┼─────────────────────┐
          ▼ dealId           ▼ dealId              ▼ dealId
     crmActivity          crmNote             crmDealTag ──▶ crmTag
```

### Fields (`crmDeal`, ✅ in schema)

| Field                 | Type                  | Notes                                                                                  |
| --------------------- | --------------------- | -------------------------------------------------------------------------------------- |
| id                    | string                | Better Auth id                                                                         |
| scopeId               | string                | required, indexed, immutable ([CRM scope](multi-tenancy.md)). Linked records share it. |
| name                  | string                | required                                                                               |
| pipeline              | string                | lifecycle model key, indexed                                                           |
| stage                 | string                | stage id within `pipeline`, indexed                                                    |
| status                | `open \| won \| lost` | derived from the stage's `outcome`, indexed                                            |
| amount                | number?               | **integer minor units** (cents), `0`…`CRM_DEAL_AMOUNT_MAX`; no floating-point money    |
| currency              | string?               | ISO 4217 (`EUR`)                                                                       |
| expectedCloseDate     | date?                 |                                                                                        |
| closedAt              | date?                 | set when entering a won/lost stage, cleared when reopened                              |
| description           | string?               |                                                                                        |
| ownerUserId           | string?               | → `user.id`, set null                                                                  |
| companyId             | string?               | → `crmCompany.id`, set null. Only exists when companies are enabled.                   |
| createdAt / updatedAt | date                  |                                                                                        |

`CRM_DEAL_AMOUNT_MAX` is 2,147,483,647 (21,474,836.47 in a two-decimal
currency): Better Auth creates `number` fields as 32-bit `integer` columns on
PostgreSQL and MySQL, so larger amounts are rejected with `400` on every
adapter instead of failing in the database.

Custom attributes (`customAttributes: true`, 0.1.2) attach to deals in the
same way as to contacts and companies; see
[custom-attributes.md](custom-attributes.md).

## Relationship model

| Relation                  | Cardinality  | Mechanism                                                | Why                                                                                                          |
| ------------------------- | ------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Deal → company            | 0..1         | nullable FK, `set null`                                  | Many deals have no company (B2C, self-serve). Deleting a company must not destroy sales history.             |
| Deal ↔ contacts           | many-to-many | `crmDealContact (dealId, contactId, role?)`, unique pair | A deal may involve several people, and none is required. `role` is free text (`champion`, `decision_maker`). |
| Deal → activities / notes | 1..\*        | `dealId` FK on the subject tables, cascade               | Same "exactly one subject" rule as contacts and companies (ADR 0010).                                        |
| Deal ↔ tags               | many-to-many | `crmDealTag`, unique pair                                | Same pattern as contact and company tags.                                                                    |
| Deal → owner              | 0..1         | `ownerUserId` → `user`                                   | The owner is a Better Auth user (for example a team member).                                                 |

Deliberately **not** assumed:

- Every deal has a company.
- A deal has exactly one contact.
- The contacts on a deal belong to the deal's company. That is not enforced:
  people change companies, and partners and agencies are involved too.

## Lifecycle integration

- `deals: true` requires at least one pipeline. Every non-reserved model key
  is a pipeline.
- Creation uses `defaultStage` of the pipeline unless a stage is given. Its
  status is derived from that stage's outcome.
- Moves go through `checkTransition` (allow-lists, final stages). A move to
  the current stage is a no-op.
- Each change records the activities and events described in
  [lifecycle.md](lifecycle.md#lifecycle-events-and-activities).

## API

> **Status:** ✅ HTTP API (session + server-resolved CRM scope + `authorize`).
> Decision record: [ADR 0022](../adr/0022-deals-http-api.md).

Every endpoint is registered under `/crm/deal/*`, is callable through
`auth.api.*` with the caller's `headers`, and appears on the client as
`authClient.crm.deal.*` (pass the server's lifecycle models to
`crmClient<typeof models>()` to keep stages typed). The one exception is the
contact-side read of the deal ↔ contact relationship, `crmListContactDeals`,
under `/crm/contact/deals` (`authClient.crm.contact.deals`).

| Key                    | Route                           | Input                                                                                                                               | Authorization                                                                      |
| ---------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `crmCreateDeal`        | `POST /crm/deal/create`         | `{ name, pipeline?, stage?, amount?, currency?, expectedCloseDate?, description?, ownerUserId?, companyId? }`                       | `deal:create`; `deal:assign` (with `targetUserId`) for an owner; `company:read`    |
| `crmGetDeal`           | `GET /crm/deal/get`             | `?dealId`                                                                                                                           | `deal:read`                                                                        |
| `crmListDeals`         | `GET /crm/deal/list`            | `?limit&cursor&pipeline&stage&status&ownerUserId&companyId&createdAfter&createdBefore` (newest first)                               | `deal:list`                                                                        |
| `crmUpdateDeal`        | `POST /crm/deal/update`         | `{ dealId, name?, amount?, currency?, expectedCloseDate?, description?, ownerUserId?, companyId? }` (`null` clears optional fields) | `deal:update`; `deal:assign` to change the owner; `company:read` for a new company |
| `crmMoveDealStage`     | `POST /crm/deal/move-stage`     | `{ dealId, stage, pipeline? }`                                                                                                      | `deal:update`                                                                      |
| `crmDeleteDeal`        | `POST /crm/deal/delete`         | `{ dealId }`                                                                                                                        | `deal:delete`                                                                      |
| `crmLinkDealContact`   | `POST /crm/deal/link-contact`   | `{ dealId, contactId, role? }`                                                                                                      | `deal:update` on the deal, `contact:read` on the contact                           |
| `crmUnlinkDealContact` | `POST /crm/deal/unlink-contact` | `{ dealId, contactId }` (no-op when not linked)                                                                                     | `deal:update`                                                                      |
| `crmListContactDeals`  | `GET /crm/contact/deals`        | `?contactId&limit&cursor` → `crmDealContact` rows (`dealId`, `role`), oldest first; needs the contacts module                       | `deal:list` + `contact:read` (+ `deal:read` per listed deal)                       |
| `crmListDealContacts`  | `GET /crm/deal/contacts`        | `?dealId&limit&cursor` → `crmDealContact` rows (`contactId`, `role`), oldest first                                                  | `contact:list` + `deal:read` (+ `contact:read` per listed contact)                 |

```ts
const deal = await auth.api.crmCreateDeal({
  body: {
    name: "ACME rollout",
    pipeline: "deal", // optional when only one pipeline exists
    stage: "proposal", // optional → defaultStage; typed per pipeline
    amount: 120_000, // minor units
    currency: "EUR",
    expectedCloseDate: "2027-01-31", // Date or ISO 8601 string
    companyId: acme.id,
  },
  headers,
});
await auth.api.crmLinkDealContact({
  body: { dealId: deal.id, contactId: ada.id, role: "champion" },
  headers,
});
await auth.api.crmMoveDealStage({
  body: { dealId: deal.id, pipeline: "deal", stage: "won" },
  headers,
});

// Client
await authClient.crm.deal.list({
  query: { status: "open", companyId: acme.id },
});
```

Rules:

- **Stage changes only through `crmMoveDealStage`.** It owns the stage, the
  derived `status` and `closedAt`, the transition checks and the lifecycle
  events. `crmUpdateDeal` cannot change `pipeline`, `stage` or `status`
  (unknown keys are stripped). A deal never changes pipeline.
- **Stage moves are compare-and-set.** The transition is checked against the
  stage that was read, and the write is one conditional update that applies
  only while the deal is still in that stage (and pipeline). Of two
  concurrent moves from the same stage at most one succeeds; the other gets
  `409 STAGE_CONFLICT` and nothing is written, recorded or emitted. A deal
  that reached a final stage therefore cannot be moved out of it by a request
  that was validated against the earlier stage. A deal deleted meanwhile is
  `404 DEAL_NOT_FOUND`. The conflict is only reported after the caller was
  authorized for `deal:update` on the deal, so it reveals nothing new.
- **Explicit fields only.** `scopeId`, `id`, `status`, `closedAt` and
  timestamps can never be set by a client; the scope is resolved server-side.
- **Owner assignment** (`ownerUserId` on create, any change on update,
  including unassigning) needs `deal:assign`; the policy receives the target
  as `targetUserId` (`null` when unassigning). The user must exist
  and belong to the scope
  ([scope membership](multi-tenancy.md#user-references-must-belong-to-the-scope));
  otherwise `400 INVALID_REFERENCE`, the same for unknown and out-of-scope
  users. Both are re-checked inside the write transaction.
- **Company** (0..1): the company must exist in the same scope and be readable
  (`company:read`); missing, other-scope and unreadable are the same
  `400 INVALID_REFERENCE`, re-checked inside the write transaction. `null`
  detaches (needs only `deal:update`). Without `companies: true` every
  `companyId` is an invalid reference and the list filter matches nothing.
- **Contacts** (n..m, `crmDealContact`): the same reference rules with
  `contact:read`; a second link of the same pair is `409
DUPLICATE_RELATIONSHIP`. To change a role, unlink and link again. Without
  the contacts module, links are invalid references and the list is empty.
  `crmListDealContacts` returns link rows (contact **ids** and roles). It
  enumerates contacts, so it needs `contact:list` (its list constraint
  applies to the linked contacts) and `deal:read` on the deal, and every
  listed contact must pass `contact:read` ([ADR 0025](../adr/0025-list-authorization.md)).
  The reverse, `crmListContactDeals` (`authClient.crm.contact.deals`),
  returns a contact's link rows (deal **ids** and roles), oldest first. It
  enumerates deals, so it needs `deal:list` (its list constraint applies to
  the linked deals) and `contact:read` on the contact; every listed deal must
  pass `deal:read`, and a page with an unreadable deal fails closed with
  `403 FORBIDDEN`. A missing, other-scope or unreadable contact is
  `404 CONTACT_NOT_FOUND`. It exists only when the contacts and deals
  modules are both enabled.
- **Missing, other-scope and denied deals** are the same `404 DEAL_NOT_FOUND`
  on every id-addressed endpoint, including link/unlink and contact listing.
- **Delete** is a hard delete in one transaction. The schema's declared
  actions (`applyCrmDeleteActions`, [relationships.md](relationships.md))
  remove the deal's contact links, tag assignments, activities and notes.
  Contacts, companies and users are untouched. Deleting a company detaches
  its deals; deleting a contact removes its links; deleting a user clears
  `ownerUserId`.
- **Timeline and events.** Activities carry ids and field names only
  (`crm.deal.updated { fields }`, `crm.deal.owner_changed { from, to }`,
  `crm.deal.company_changed { from, to }`, `crm.deal.contact_linked /
contact_unlinked { contactId }`), so deleting a contact or editing a deal
  leaves no copied personal data. Events (`deal.created`, `deal.updated`
  `{ deal, changes }`, `deal.deleted`, `deal.contactLinked`,
  `deal.contactUnlinked`, `deal.won`, `deal.lost`, `lifecycle.stageChanged`)
  fire after the transaction commits.

| Error code                | When                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `DEAL_NOT_FOUND`          | unknown, other-scope or denied `dealId`                                                    |
| `INVALID_REFERENCE`       | owner missing or not in the scope; company or contact missing, other-scope or not readable |
| `DUPLICATE_RELATIONSHIP`  | the contact is already linked to the deal                                                  |
| `FORBIDDEN`               | create/list/assign denied by the policy                                                    |
| `INVALID_STAGE`           | stage not in the deal's pipeline                                                           |
| `INVALID_TRANSITION`      | not allowed by `transitions` or by a final stage                                           |
| `STAGE_CONFLICT`          | the stage changed concurrently; reload and retry (409)                                     |
| `PIPELINE_MISMATCH`       | `pipeline` given but the deal is in another one                                            |
| `PIPELINE_NOT_CONFIGURED` | the deal's pipeline was removed from the configuration                                     |

Limits: a duplicate link created concurrently is caught only by the compound
unique index on Better Auth ≥ 1.7 (surfacing as a database error); on 1.6 the
check is check-then-insert. The stage-move conflict is tested with a
deterministic interleaving (a competing move between the read and the write)
on SQLite and the memory adapter, not with truly parallel requests against a
networked database. On Better Auth 1.6's MySQL adapter (untested), `update`
cannot report "no row matched", so the service recognizes a lost race by the
returned row's stage: two concurrent moves to the _same_ target stage may then
both report success (the stored state is still valid; the transition activity
and events may be recorded twice). The interleaving tests run on SQLite, the
memory adapter, and PostgreSQL 16 and MySQL 8.4 (Better Auth 1.7) in CI.
`expectedCloseDate` must lie between 1970-01-02 and 2038-01-18 (UTC), the
range MySQL's `timestamp` columns can hold
([compatibility › MySQL](better-auth-compatibility.md#mysql)).

## Extensibility

- **More pipelines** are additional lifecycle models. They need no migration.
- **Custom fields** come through custom attributes
  ([custom-attributes.md](custom-attributes.md), ADR 0033) or the user's
  Better Auth `schema` overrides.
- **Forecasting** is possible because `amount` and `meta.probability` are
  available to app code. The plugin does no aggregation, because aggregation
  is not portable across adapters.
- **Line items and products** are out of scope. A future module could add
  them, referencing `crmDeal.id`.

## Implementation roadmap

1. ✅ Schema, create, stage moves, lifecycle activities and events, type inference.
2. ✅ HTTP API: read/list/update/delete with authorization and scope isolation.
3. ✅ Company association (`companyId`) and contact links (`crmDealContact`).
4. ⏳ Lifecycle guards (for example "amount required before `proposal`").
5. ✅ Custom attributes on deals (0.1.2).
