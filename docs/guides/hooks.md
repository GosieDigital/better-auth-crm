# Lifecycle hooks guide

Lifecycle hooks run your code as part of a CRM operation: a create, update
or delete, and the operations that are not one, such as a deal stage move or
a tag assignment.

- `before*` hooks can reject the operation before anything is written.
  `beforeCreate` and `beforeUpdate` can also rewrite its input.
- `after*` hooks run once the change is committed.

For when to use hooks, `events` handlers or webhooks, with examples, see the
[integration guide](integration.md).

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

- an unknown resource, or a hook name the resource does not have (for
  example `beforeMoveStage` on `note`);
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

Every resource has the six **record hooks**: `beforeCreate`, `afterCreate`,
`beforeUpdate`, `afterUpdate`, `beforeDelete` and `afterDelete`. The resource
keys and record argument names are the same as in the
[event payloads](../architecture/extensibility.md#domain-events). For example,
the `contact.created` event carries `contact`, and so does `afterCreate`.

Four resources also have **operation hooks**, for the operations that are not
a create, update or delete of the record:

| Resource   | Operation (endpoint)                      | Hooks                                       | `ctx.operation` |
| ---------- | ----------------------------------------- | ------------------------------------------- | --------------- |
| `contact`  | link to a user (`crmLinkContactUser`)     | `beforeLinkUser`, `afterLinkUser`           | `linkUser`      |
| `contact`  | unlink (`crmUnlinkContactUser`)           | `beforeUnlinkUser`, `afterUnlinkUser`       | `unlinkUser`    |
| `deal`     | stage move (`crmMoveDealStage`)           | `beforeMoveStage`, `afterMoveStage`         | `moveStage`     |
| `deal`     | link a contact (`crmLinkDealContact`)     | `beforeLinkContact`, `afterLinkContact`     | `linkContact`   |
| `deal`     | unlink a contact (`crmUnlinkDealContact`) | `beforeUnlinkContact`, `afterUnlinkContact` | `unlinkContact` |
| `tag`      | assign (`crmAssignTag`)                   | `beforeAssign`, `afterAssign`               | `assign`        |
| `tag`      | unassign (`crmUnassignTag`)               | `beforeUnassign`, `afterUnassign`           | `unassign`      |
| `activity` | server-side tracking (`crmTrackActivity`) | `beforeTrack`, `afterTrack`                 | `track`         |

There are no other hooks. In particular, these run **no** hooks:

- records removed by a cascade, such as the notes of a deleted contact, and
  references cleared when a Better Auth user is deleted;
- an operation's side effects, such as the `lifecycle.stageChanged` event of
  a stage move (the move itself runs `beforeMoveStage` / `afterMoveStage`,
  never `beforeUpdate` / `afterUpdate`).

Every operation still emits its own
[domain event](../architecture/extensibility.md#domain-events), with or
without hooks.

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

Operation hooks receive:

| Hook                                         | Arguments                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| `beforeMoveStage`                            | `{ deal, from, to, ctx }`: the deal before the move, and both stage ids |
| `afterMoveStage`                             | `{ deal, previous, from, to, ctx }`: the moved deal and the deal before |
| `beforeLinkUser` / `afterLinkUser`           | `{ contact, userId, ctx }`: before / after the link                     |
| `beforeUnlinkUser` / `afterUnlinkUser`       | `{ contact, userId, ctx }`: `userId` is the user that was linked        |
| `beforeLinkContact`                          | `{ deal, contactId, role, ctx }`                                        |
| `afterLinkContact`                           | `{ deal, contactId, link, ctx }`: `link` is the `CrmDealContact` row    |
| `beforeUnlinkContact` / `afterUnlinkContact` | `{ deal, contactId, ctx }`                                              |
| `beforeAssign`                               | `{ tag, entityType, entityId, ctx }`                                    |
| `afterAssign`                                | `{ tag, entityType, entityId, assignment, ctx }`                        |
| `beforeUnassign` / `afterUnassign`           | `{ tag, entityType, entityId, ctx }`                                    |
| `beforeTrack`                                | `{ input, ctx }`: the tracked entry (`CrmTrackHookInput`)               |
| `afterTrack`                                 | `{ activity, ctx }`: the timeline entry written                         |

Operation hooks **veto only**: a `before*` operation hook can throw to reject
the operation, and its return value is ignored. Only `beforeCreate` and
`beforeUpdate` can rewrite input.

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
  scope the server resolved. `userId` is the signed-in caller, or `null` for
  a trusted server call without a session. Today that is only
  `crmTrackActivity` (`beforeTrack` / `afterTrack`), which is server-only and
  has no session; every other hooked operation requires one.

Hooks receive no database handle, no request and no secrets. To read or
write more data, call `auth.api` or your own services. Hooks never run inside
a CRM transaction, so such calls cannot deadlock on it (see
[section 6](#6-transactions-and-after-commit)).

**Nested calls.** A CRM call made from a hook is an ordinary, separate
operation: it runs its own hooks, its own transaction and its own events,
and it commits on its own, whatever happens to the outer operation later.
The CRM does not detect recursion: a hook that triggers the operation it is
attached to, without a stop condition, loops. A `before*` hook that changes
the record its own operation is about to write makes that operation fail
with `409 RECORD_CONFLICT` (see [section 6](#6-transactions-and-after-commit)).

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

Other errors are rethrown unchanged to server code that calls `auth.api`.
Over HTTP, Better Auth answers an error that is not an `APIError` with a
`500` that does not include the error's message. Throw an `APIError` to
choose the status and a stable `code` for your clients.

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

Operation hooks follow the same order. For a stage move, the transition is
checked (step 4) before `beforeMoveStage` runs, so the hook sees only
allowed moves.

**No-ops.** After hooks and events run only when something was written.
Before hooks run when the operation reaches the write:

| Operation that changes nothing                              | `before*` runs?                               | `after*` / events? |
| ----------------------------------------------------------- | --------------------------------------------- | ------------------ |
| update with no effective change                             | yes (its result may be what makes it a no-op) | no                 |
| stage move to the current stage                             | no                                            | no                 |
| link a contact to the user it is already linked to          | no                                            | no                 |
| unlink a contact that is not linked                         | no                                            | no                 |
| assign a tag that is already assigned                       | yes                                           | no                 |
| unassign a tag, or unlink a deal contact, that is not there | yes                                           | no                 |

The first three no-ops are detected before the hooks; the last two only in
the write itself.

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

**Concurrent writes after a before hook.** Another request can change a
record between the moment a `before*` hook checked it and the write. When a
`before*` hook is registered for the operation, the CRM detects this for the
operations that write an existing record:

- update and delete of every resource;
- `crmMoveDealStage`, `crmLinkContactUser` and `crmUnlinkContactUser`.

The write is conditional on the record's `updatedAt` still being the value the
hook saw (an optimistic compare-and-set through the adapter's ordinary
conditional update; no database-specific SQL). If the record changed, nothing
is written, no after hook or event runs, and the caller gets
`409 RECORD_CONFLICT`: reload and retry. A delete checks first, inside its
transaction, before anything is removed. A stage move whose stage itself
changed keeps reporting `409 STAGE_CONFLICT`. Without a registered `before*`
hook for the operation, nothing changes: no extra condition is added.

Limits of this guarantee:

- **Creates, deal ↔ contact links, tag assignments and `crmTrackActivity`
  are not guarded.** There is no existing row whose version a hook saw; these
  operations behave as they do without hooks.
- **Two writes in the same millisecond** to the same record cannot be told
  apart, because `updatedAt` is the version. The window is the time between
  the hook and the write.
- **The guard needs millisecond timestamps.** A guarded write sets
  `updatedAt` and then checks it, to the millisecond, in the row it gets
  back. Better Auth's own schemas store milliseconds on every tested setup
  (SQLite, PostgreSQL, MySQL `timestamp(3)`, MongoDB and the memory
  adapter). A custom adapter or database schema that stores whole seconds
  (for example a MySQL `timestamp` or `datetime` without fractional
  seconds) makes every guarded write fail with `409 RECORD_CONFLICT`. This
  is a requirement for adapters used with lifecycle hooks: without a
  registered `before*` hook, record writes do not check `updatedAt`
  ([compatibility](../architecture/better-auth-compatibility.md#timestamp-precision-and-lifecycle-hooks)).
- **Writes that bypass the CRM** (direct database writes, or the cleanup of
  references when a Better Auth user is deleted) may not move `updatedAt`
  and are then not detected.
- It protects the record the hook received. It does not lock related
  records, and a hook must still not be used to keep invariants across
  records or requests.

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

|                 | Hooks                                      | `events` handlers  | Webhooks                               |
| --------------- | ------------------------------------------ | ------------------ | -------------------------------------- |
| Purpose         | Veto or rewrite input; react in-app        | React in-app       | Notify other systems                   |
| Can change data | `beforeCreate` / `beforeUpdate`: the input | No                 | No                                     |
| When            | before / after one operation               | after commit       | asynchronously, by the dispatcher      |
| Covers          | the operations in section 2                | every domain event | every domain event                     |
| Failure         | `before*`: aborts · `after*`: logged       | logged             | retried with backoff, then dead letter |
| Durable         | No                                         | No                 | Yes (transactional outbox)             |

Hooks do not create events of their own. A rewritten input simply produces
the events of the final write, and those are what webhooks deliver. A vetoed
operation records no event and no outbox row.

## 9. Testing your hooks

Hooks are plain functions. Test them directly with a fake `ctx`, or through
`auth.api` against a test database. The package's own tests are in
`tests/integration/hooks.test.ts`. They run on SQLite, PostgreSQL, MySQL,
MongoDB and the memory adapter, and include deterministic replays of the
races described in section 6.
