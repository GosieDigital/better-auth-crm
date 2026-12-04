# Custom attributes

> **Status:** ✅ Implemented in 0.1.2 (`customAttributes: true`). Design:
> [ADR 0033](../adr/0033-custom-attributes-query-model-and-segments.md).
> Filtering by attributes ([query model](query.md)) and
> [segments](segments.md) are designed in the same ADR and ship in the same
> release.

Custom attributes are fields that **your CRM users define at runtime**, per
scope, on contacts, companies and deals: "Plan", "Seats", "Renewal date",
"Preferred channels". Defining or removing one needs **no database
migration**: definitions and values are rows in two tables that are created
once when you enable the module.

```ts
crm({
  companies: true,
  customAttributes: true, // contacts, companies and (with a pipeline) deals
  authorize,
});
```

Run Better Auth's migration once after enabling it: it adds
`crmAttributeDefinition` and `crmAttributeValue`.

## Defining attributes

```ts
const plan = await authClient.crm.attribute.create({
  entityType: "contact", // "contact" | "company" | "deal"
  key: "plan", // ^[a-z][a-z0-9_]{0,62}$, unique per scope and record type
  label: "Plan",
  type: "enum",
  options: ["free", "pro", "enterprise"],
});
```

| `type`      | Value                                | Stored in      | Notes                                                    |
| ----------- | ------------------------------------ | -------------- | -------------------------------------------------------- |
| `string`    | 1–255 characters                     | `valueString`  | 255 is MySQL's limit for an indexed column               |
| `number`    | a **safe integer** (±2⁵³−1)          | `valueNumber`  | 64-bit column. No decimals: use minor units (cents)      |
| `boolean`   | `true` / `false`                     | `valueBoolean` |                                                          |
| `date`      | `Date`, or ISO 8601 date-time string | `valueDate`    | Within `CRM_STORED_DATE_RANGE` (1970-01-02 … 2038-01-18) |
| `enum`      | one of `options`                     | `valueString`  | `options`: 1–100 distinct values of 1–100 characters     |
| `multiEnum` | array of distinct `options`          | `valueString`  | One row per selected option; returned in `options` order |

- **Immutable:** `key`, `entityType` and `type`. Changing them would
  reinterpret stored values; create a new attribute instead.
- **Mutable:** `label` and `options` (`crm.attribute.update`). Removing an
  option that a stored value still uses is `409 ATTRIBUTE_OPTION_IN_USE`.
- **Deleting** a definition deletes all its values in the same transaction.
  Records are untouched.
- **Limits** (`CRM_ATTRIBUTE_LIMITS`): 50 definitions per record type per
  scope, 50 attributes per write.

Endpoints: `crmCreateAttribute`, `crmGetAttribute`, `crmListAttributes`
(`entityType?`, oldest first, paginated), `crmUpdateAttribute`,
`crmDeleteAttribute` (`/crm/attribute/*`, client `authClient.crm.attribute.*`).

## Setting and reading values

Values are part of the record. `crmCreate*` and `crmUpdate*` of contacts,
companies and deals accept `attributes`. Every endpoint that returns one of
these records returns `attributes` when the module is enabled.

```ts
const contact = await authClient.crm.contact.create({
  firstName: "Ada",
  attributes: { plan: "pro", seats: 25, renewal: "2027-03-31T00:00:00Z" },
});
contact.attributes; // { plan: "pro", seats: 25, renewal: Date }

await authClient.crm.contact.update({
  contactId: contact.id,
  attributes: { seats: 30, plan: null }, // set seats, clear plan; others unchanged
});
```

- A value sets the attribute. `null` clears it, and so does `[]` for
  `multiEnum`. Keys you leave out are unchanged.
- `attributes` returns only attributes that have a value. A missing key means
  "not set".
- Unknown keys are `400 UNKNOWN_ATTRIBUTE`. A value of the wrong type, out of
  range or not among the options is `400 INVALID_ATTRIBUTE_VALUE`. Nothing
  of a rejected write is stored.
- `attributes` while the module is off is `400 ATTRIBUTES_DISABLED`. The
  value is never silently dropped.
- Writing the same values again is a no-op: no write, no event.
- **Events and timeline** name changed attributes as `attributes.<key>`
  (`contact.updated` `changes`, the `crm.contact.updated` timeline entry),
  never their values.

## Authorization

| Action                                         | Needs                                                      |
| ---------------------------------------------- | ---------------------------------------------------------- |
| Create, get, list, update, delete a definition | `attribute:create` / `read` / `list` / `update` / `delete` |
| Set or clear values                            | the record's own write action (`contact:update`, …)        |
| See values                                     | whatever lets the caller read the record                   |

- Definitions are scope metadata. A policy can restrict lists with a
  constraint on `id` or `entityType`.
- Values are validated only **after** the record write is authorized, so a
  denied caller learns nothing about which keys exist.
- There is **no per-attribute access control** in 0.1.2. Whoever may read a
  record sees all of its attribute values, so do not store data there that
  some readers of the record must not see.
- Definitions and values never cross scopes. Another scope's key is unknown
  (`400 UNKNOWN_ATTRIBUTE`), and its definitions are `404 ATTRIBUTE_NOT_FOUND`.

## TypeScript

Values are typed as `CrmAttributeValue` (`string | number | boolean | Date |
string[]`). If your application keeps attribute definitions in code (for
example, it seeds them at startup), declare them for typed `attributes`:

```ts
declare module "@gosiedigital/better-auth-crm" {
  interface CrmAttributeRegistry {
    contact: { plan: "free" | "pro" | "enterprise"; seats: number };
  }
}
```

The registry is a compile-time convenience only. Definitions live in the
database, and the server validates every value against them.

## Storage, consistency and adapters

- **Values** are rows of `crmAttributeValue`: `definitionId`, the record
  (`contactId` | `companyId` | `dealId`), and one typed column. The compound
  indexes `(definitionId, value…)` exist so that filtering by attributes
  (query model, ADR 0033) is an indexed query.
- Deleting a record or a definition deletes its values through the
  relationship engine (ADR 0021), on every adapter.
- **One record's values change in one transaction**, together with the
  record row. The write updates the record row first. On PostgreSQL and
  MySQL that row lock serializes concurrent writes to the same record. SQLite
  serializes writers anyway. Concurrent updates therefore never leave
  duplicate values. This is verified on SQLite, PostgreSQL 16 and MySQL 8.4.
- On **MongoDB** the two transactions conflict on the record document. In
  the race test (MongoDB 7, replica set) both requests succeeded and exactly
  one value remained, as the transaction was retried. If MongoDB still
  reports the write conflict after its retries, the CRM answers
  `409 ATTRIBUTE_CONFLICT` (retry); the tests did not observe that case.
- **Without a real transaction** (the memory adapter, and Better Auth 1.6
  unless the Kysely instance is passed with `transaction: true`, see
  [Transactions](better-auth-compatibility.md#transactions)), concurrent
  writes to one record's attributes can leave two values. A single-value
  attribute then reads as one of them, and a `multiEnum` never repeats an
  option.
- **Uniqueness of keys** is checked in the write transaction, and enforced
  by a compound unique index on Better Auth ≥ 1.7. On 1.6 two concurrent
  creates of the same key can both succeed (as for tags).
- **Cost.** Reading records with attributes costs two extra indexed queries
  per request: one for the definitions, one for the values of the whole
  page. Without the module, nothing changes.

## Not in 0.1.2

- Per-attribute access control
- Required attributes and default values
- Decimal numbers
- Attributes on activities, notes or tags
- Sorting by attributes

Each needs a design decision first: for example, a required attribute added
after records exist cannot be satisfied retroactively.
