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

| Field                 | Type                  | Notes                                                                                    |
| --------------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| id                    | string                | Better Auth id                                                                           |
| scopeId               | string                | required, indexed, immutable ([CRM scope](multi-tenancy.md)). Linked records share it.   |
| name                  | string                | required                                                                                 |
| pipeline              | string                | lifecycle model key, indexed                                                             |
| stage                 | string                | stage id within `pipeline`, indexed                                                      |
| status                | `open \| won \| lost` | derived from the stage's `outcome`, indexed                                              |
| amount                | number?               | **integer minor units** (cents). Avoids floating-point money and works on every adapter. |
| currency              | string?               | ISO 4217 (`EUR`)                                                                         |
| expectedCloseDate     | date?                 |                                                                                          |
| closedAt              | date?                 | set when entering a won/lost stage, cleared when reopened                                |
| description           | string?               |                                                                                          |
| ownerUserId           | string?               | → `user.id`, set null                                                                    |
| companyId             | string?               | → `crmCompany.id`, set null. Only exists when companies are enabled.                     |
| createdAt / updatedAt | date                  |                                                                                          |

Custom attributes will attach to deals in the same way as to contacts and
companies, once ADR 0008 is decided.

## Relationship model

| Relation                  | Cardinality  | Mechanism                                                | Why                                                                                                          |
| ------------------------- | ------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Deal → company            | 0..1         | nullable FK, `set null`                                  | Many deals have no company (B2C, self-serve). Deleting a company must not destroy sales history.             |
| Deal ↔ contacts           | many-to-many | `crmDealContact (dealId, contactId, role?)`, unique pair | A deal may involve several people, and none is required. `role` is free text (`champion`, `decision_maker`). |
| Deal → activities / notes | 1..*         | `dealId` FK on the subject tables, cascade               | Same "exactly one subject" rule as contacts and companies (ADR 0010).                                        |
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

### Implemented (server-only, ✅)

Callable from trusted server code through `auth.api`. They have **no HTTP
route** (path-less endpoints plus `SERVER_ONLY` metadata), so they need no
session and do not consult `authorize`.

```ts
const deal = await auth.api.crmCreateDeal({
  body: {
    name: "ACME rollout",
    pipeline: "deal", // optional when only one pipeline exists
    stage: "proposal", // optional → defaultStage; typed per pipeline
    amount: 120_000, // minor units
    currency: "EUR",
    expectedCloseDate: new Date("2027-01-31"),
    ownerUserId: user.id,
    description: "…",
  },
});

await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "won" } });
await auth.api.crmMoveDealStage({ body: { dealId: deal.id, pipeline: "deal", stage: "won" } }); // narrowed + verified
```

| Error code                | When                                                   |
| ------------------------- | ------------------------------------------------------ |
| `DEAL_NOT_FOUND`          | unknown `dealId`                                       |
| `INVALID_STAGE`           | stage not in the deal's pipeline                       |
| `INVALID_TRANSITION`      | not allowed by `transitions` or by a final stage       |
| `PIPELINE_MISMATCH`       | `pipeline` given but the deal is in another one        |
| `PIPELINE_NOT_CONFIGURED` | the deal's pipeline was removed from the configuration |

### Planned ⏳

| Key                                                                                             | Surface       | Action                        |
| ----------------------------------------------------------------------------------------------- | ------------- | ----------------------------- |
| `crmGetDeal`, `crmListDeals` (filter by pipeline/stage/status/owner/company, cursor pagination) | HTTP + server | `deal:read`                   |
| `crmUpdateDeal` (non-stage fields)                                                              | HTTP + server | `deal:update`                 |
| `crmDeleteDeal`                                                                                 | HTTP + server | `deal:delete`                 |
| `crmLinkDealContact` / `crmUnlinkDealContact`, `crmSetDealCompany`                              | HTTP + server | `deal:update`                 |
| HTTP variants of create/move                                                                    | HTTP          | `deal:create` / `deal:update` |

HTTP variants will follow the security model: session, then `authorize`
with the `deal:*` actions already present in `crmStatements`.

## Extensibility

- **More pipelines** are additional lifecycle models. They need no migration.
- **Custom fields** come through custom attributes (ADR 0008) or the user's
  Better Auth `schema` overrides.
- **Forecasting** is possible because `amount` and `meta.probability` are
  available to app code. The plugin does no aggregation, because aggregation
  is not portable across adapters.
- **Line items and products** are out of scope. A future module could add
  them, referencing `crmDeal.id`.

## Implementation roadmap

1. ✅ Schema, create, stage moves, lifecycle activities and events, type inference.
2. ⏳ Read/list/update/delete, with HTTP variants and authorization.
3. ⏳ Contact/company linking endpoints and deduplication on Better Auth 1.6.
4. ⏳ Lifecycle guards (for example "amount required before `proposal`").
5. ⏳ Custom attributes on deals.
