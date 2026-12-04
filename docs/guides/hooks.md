# Lifecycle hooks guide

Lifecycle hooks run your code as part of a CRM create, update or delete:

- `before*` hooks can reject the operation or rewrite its input before
  anything is written.
- `after*` hooks run once the change is committed.

This guide covers configuration, the exact execution order, errors, and how
hooks relate to [events](../architecture/extensibility.md#domain-events) and
[webhooks](webhooks.md). The design is recorded in
[ADR 0035](../adr/0035-lifecycle-hooks.md).

## 1. Configure

```ts
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { crm } from "@gosiedigital/better-auth-crm";

export const auth = betterAuth({
  database,
  plugins: [
    crm({
      companies: true,
      lifecycle: { models: { contact: { stages: ["lead", "customer"] } } },
      authorize: ({ session }) => Boolean(session.user),
      hooks: {
        contact: {
          beforeCreate: async ({ input, ctx }) => {
            if (input.email && (await isBlocked(input.email))) {
              throw APIError.from("BAD_REQUEST", {
                code: "EMAIL_BLOCKED",
                message: "This email address cannot be added",
              });
            }
            return { ...input, email: input.email?.toLowerCase() };
          },
          afterCreate: async ({ contact, ctx }) => {
            await analytics.track("crm_contact_created", { id: contact.id, scope: ctx.scopeId });
          },
        },
      },
    }),
  ],
});
```

`hooks` is optional, and so are each resource and each hook. A hook is a
function or an array of functions. Functions in an array run one after the
other, in array order. Every hook may be `async`, and it is awaited.

`crm()` checks the configuration at startup and throws `CrmConfigurationError`
for any of these:

- an unknown resource or hook name;
- a resource whose module is disabled, such as `deal` without `deals: true`;
- a value that is not a function or an array of functions.

## 2. Resources and operations

| Resource key | Module             | Hooked service operations                                        | Record argument |
| ------------ | ------------------ | ---------------------------------------------------------------- | --------------- |
| `contact`    | contacts (default) | `crmCreateContact`, `crmUpdateContact`, `crmDeleteContact`       | `contact`       |
| `company`    | `companies: true`  | `crmCreateCompany`, `crmUpdateCompany`, `crmDeleteCompany`       | `company`       |
| `deal`       | `deals: true`      | `crmCreateDeal`, `crmUpdateDeal`, `crmDeleteDeal`                | `deal`          |
| `activity`   | `activities: true` | `crmCreateActivity`, `crmUpdateActivity`, `crmDeleteActivity`    | `activity`      |
| `note`       | `notes: true`      | `crmCreateNote`, `crmUpdateNote`, `crmDeleteNote`                | `note`          |
| `tag`        | `tags: true`       | `crmCreateTag`, `crmUpdateTag`, `crmDeleteTag`                   | `tag`           |
| `attribute`  | `customAttributes` | `crmCreateAttribute`, `crmUpdateAttribute`, `crmDeleteAttribute` | `attribute`     |
| `segment`    | `segments: true`   | `crmCreateSegment`, `crmUpdateSegment`, `crmDeleteSegment`       | `segment`       |

Every resource has the same six hooks: `beforeCreate`, `afterCreate`,
`beforeUpdate`, `afterUpdate`, `beforeDelete` and `afterDelete`. The resource
keys and record argument names are the same as in the
[event payloads](../architecture/extensibility.md#domain-events). For example,
the `contact.created` event carries `contact`, and so does `afterCreate`.

These operations run **no** hooks, because they are not a create, update or
delete of the resource:

- deal stage moves (`crmMoveDealStage`);
- linking a contact to a user, and unlinking it;
- linking contacts to deals, and unlinking them;
- tag assignment and unassignment;
- `trackCrmActivity`, which writes timeline entries;
- records removed by a cascade, such as the notes of a deleted contact, and
  references cleared when a Better Auth user is deleted.

Each of these still emits its own [domain event](../architecture/extensibility.md#domain-events).
Use an `events` handler or a webhook to react to them.

## 3. Arguments

Every hook receives one object. All of it is a **frozen copy**: changing it
throws a `TypeError`, and it never affects the operation.

| Hook           | Arguments                                                               | May return               |
| -------------- | ----------------------------------------------------------------------- | ------------------------ |
| `beforeCreate` | `{ input, ctx }`                                                        | a new input, or nothing  |
| `afterCreate`  | `{ <record>, ctx }`                                                     | nothing (ignored)        |
| `beforeUpdate` | `{ input, <record>, ctx }`: the requested change and the current record | a new change, or nothing |
| `afterUpdate`  | `{ <record>, previous, changes, ctx }`                                  | nothing (ignored)        |
| `beforeDelete` | `{ <record>, ctx }`                                                     | nothing (ignored)        |
| `afterDelete`  | `{ <record>, ctx }`: the record as it was before the delete             | nothing (ignored)        |

- `input` is the request body after the endpoint's validation, with the same
  type as the endpoint's input (`CreateContactInput`, `CreateTagInput`, …).
  The update input has no id field (`contactId`, `tagId`, …), because the id
  is not changeable.
- `<record>` and `previous` have the same shape as in the resource's events.
  For contacts, companies and deals they include custom attribute values
  (`attributes`).
- `changes` lists the changed fields, as in the `<resource>.updated` event,
  for example `["name", "attributes.plan"]`.
- `ctx` is `{ resource, operation, scopeId, userId }`. `scopeId` is the CRM
  scope the server resolved, and `userId` is the signed-in caller.

Hooks receive no database handle, no request and no secrets. To read or
write more data, call `auth.api` or your own services. Hooks never run inside
a CRM transaction, so such calls cannot deadlock on it (see
[section 6](#6-transactions-and-after-commit)). A CRM call made from a hook
runs that operation's own hooks.

Types are inferred from your configuration. Stage fields are typed by
`lifecycle`, and a wrong resource, hook name, argument or result is a
TypeScript error:

```ts
crm({
  lifecycle: { models: { contact: { stages: ["lead", "customer"] } } },
  hooks: {
    contact: {
      beforeUpdate: ({ input, contact }) => {
        input.lifecycleStage; // "lead" | "customer" | undefined
        contact.lifecycleStage; // "lead" | "customer"
      },
    },
  },
});
```

To declare hooks separately, use `CrmHooks`. Pass the lifecycle models to get
the same stage types: `const hooks: CrmHooks<typeof lifecycle.models> = { … }`.

## 4. Validation and transformation (`before*`)

**Reject** an operation by throwing. Nothing has been written at that point.
Throw Better Auth's `APIError` to choose the HTTP status and error code the
caller receives:

```ts
hooks: {
  deal: {
    beforeDelete: ({ deal }) => {
      if (deal.status === "won") {
        throw APIError.from("FORBIDDEN", {
          code: "DEAL_LOCKED",
          message: "Won deals cannot be deleted",
        });
      }
    },
  },
}
```

Other errors are rethrown unchanged to the caller of the endpoint.

**Rewrite** the input by returning a new object. Return nothing to keep the
input as it is:

```ts
hooks: {
  company: {
    beforeCreate: ({ input }) => ({ ...input, domain: input.domain?.toLowerCase() }),
    // `domain` may be `null` here (clears it): only normalize strings.
    beforeUpdate: ({ input }) =>
      input.domain == null ? undefined : { ...input, domain: input.domain.toLowerCase() },
  },
  tag: {
    beforeCreate: [
      ({ input }) => ({ ...input, name: input.name.trim() }),
      // Sees the result of the previous hook.
      ({ input }) => (input.color ? undefined : { ...input, color: "#6b7280" }),
    ],
  },
}
```

The rules for a returned object:

- **It is validated again** with the endpoint's own schema. Unknown fields
  are dropped, so a hook cannot set `scopeId`, `id` or timestamps. If the
  object is invalid, the request fails with
  `500 INVALID_HOOK_RESULT`. This is a server error, because the hook, not the
  caller, produced the invalid input. The log names only the invalid fields,
  never their values.
- **It goes through every normal check.** That includes authorization (for
  example `contact:assign` when a hook sets `ownerUserId`), references, stage
  transitions, uniqueness and limits. A hook cannot widen what the caller is
  allowed to do.
- **For updates, the id always stays the requested one.** An id field in the
  returned object is ignored. Returning `{}` turns the update into a no-op.
- **It replaces the input completely.** To change one field, spread the
  input: `{ ...input, field }`.
- **The caller's object is never modified.** Hooks get copies, and the
  returned object is copied before it is used.

Return a non-object, such as a string or an array, and the request fails with
`500 INVALID_HOOK_RESULT`.

Before-hook errors are never caught or logged by the CRM. They always reach
the caller.

## 5. Execution order

For one operation:

1. The endpoint validates the request body (`400` on failure).
2. The CRM authorizes the base action (`<resource>:create`, `:update` or
   `:delete`) and, for update and delete, loads the record. A record that is
   missing, in another scope, or denied answers `404`, and no hook runs.
3. **`before*` hooks** run, in array order.
4. The service checks the final input, which may have been rewritten: further
   authorization (assign, link), references, transitions and attributes.
5. **The write transaction:** the record, timeline entries, attribute values
   and events are written, plus the outbox rows when webhooks are enabled.
   Then the transaction commits.
6. **`after*` hooks** run, in array order.
7. **In-process `events` handlers** run, in the order the events were
   recorded.
8. The endpoint returns the result.

An update that changes nothing writes nothing. `beforeUpdate` still runs,
because its result may be what makes the update a no-op, but `afterUpdate`
and the events do not.

## 6. Transactions and after-commit

**Before hooks run before the write transaction, not inside it.** This is a
deliberate difference from "inside the transaction", for these reasons:

- **Deadlocks.** On SQLite, a query from outside an open transaction waits
  until the transaction ends. A hook that called `auth.api` from inside the
  transaction would wait forever.
- **The transaction gives a hook nothing.** Hooks have no transaction
  handle, so nothing they do could be part of the CRM write.
- **The result must be checked.** The rewritten input has to go through
  validation, authorization and reference checks, and most of those run
  before the transaction.
- **Short transactions.** Your code may call networks or other services.
  Running it inside the transaction would hold database connections and locks
  for that long.

What this guarantees: when a `before*` hook throws, the CRM has not started
the write, so nothing of the operation is stored: no record change, no
timeline entry, no event and no outbox row. The tests check the record and
the outbox on every database.

What it does not guarantee: a record a hook has seen can still change between
the hook and the write. Concurrent writes are handled as they are without
hooks, for example by the compare-and-set on stage and status changes
(`409`). Do not rely on a `before*` hook to keep invariants across concurrent
requests.

**After hooks run only after the commit.** They never run when the operation
fails, for example when the write transaction rolls back after a uniqueness
conflict or a compare-and-set conflict (`409`). Hooks that do external work,
such as sending an email or calling an API, therefore never act on a change
that was rolled back. The same holds by construction for the undo of a
contact create that lost a concurrent link to the same user: the hooks run
only after that check.

On adapters that run no transactions (the memory adapter, or `outbox:
"best-effort"` setups such as D1), "after the commit" means "after the
writes".

**After hooks are not durable.** They run in the request's process, once. If
the process stops after the commit, they do not run, and they are never
retried. For work that must not be lost, use [webhooks](webhooks.md).

## 7. Errors in after hooks

An `after*` hook that throws or rejects:

- **does not fail the request.** The change is committed, and the caller gets
  the normal result.
- **does not stop the other after hooks or the events handlers.**
- **is logged** to Better Auth's logger at `error` level, as
  `[crm] the "<resource>.<hook>" hook threw`, with the error. The record is
  never logged.

This is the same convention as for `events` handlers.

## 8. Hooks, events and webhooks

|                 | Hooks                                   | `events` handlers                                   | Webhooks                               |
| --------------- | --------------------------------------- | --------------------------------------------------- | -------------------------------------- |
| Purpose         | Veto or rewrite input; react in-app     | React in-app                                        | Notify other systems                   |
| Can change data | `before*`: the input                    | No                                                  | No                                     |
| When            | before / after one operation            | after commit                                        | asynchronously, by the dispatcher      |
| Covers          | create / update / delete of 8 resources | every domain event, including stage moves and links | every domain event                     |
| Failure         | `before*`: aborts · `after*`: logged    | logged                                              | retried with backoff, then dead letter |
| Durable         | No                                      | No                                                  | Yes (transactional outbox)             |

Hooks do not create events of their own. A rewritten input simply produces
the events of the final write, and those are what webhooks deliver. A vetoed
operation records no event and no outbox row.

## 9. Testing your hooks

Hooks are plain functions. Test them directly with a fake `ctx`, or through
`auth.api` against a test database. The package's own tests are in
`tests/integration/hooks.test.ts`. They run on SQLite, PostgreSQL, MySQL,
MongoDB and the memory adapter.
