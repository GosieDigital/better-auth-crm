# Getting started

> A walkthrough of the main modules. The full list of capabilities is in the
> [README status table](../../README.md#project-status); every endpoint is in
> the [API reference](../api/api-design.md).

Supported Better Auth versions: 1.7.16 and later 1.7.x; install the newest.
`crm()` refuses to start on older versions. 1.8 betas from `1.8.0-beta.11` are
admitted for trying out, but not fully tested
([compatibility](../architecture/better-auth-compatibility.md)).

## 1. Register the plugin and define your lifecycles

```ts
import { betterAuth } from "better-auth";
import { crm } from "@gosiedigital/better-auth-crm";

export const auth = betterAuth({
  database: /* your adapter */,
  plugins: [
    // No organization plugin needed: companies are CRM records, not organizations.
    crm({
      companies: true,
      deals: true,
      activities: true,
      notes: true, // notes on contacts, companies and deals (crmCreateNote …)
      tags: true,
      lifecycle: {
        models: {
          contact: { stages: ["lead", "trial", "customer", "churned"] },
          deal: {
            stages: ["discovery", "proposal", { id: "won", outcome: "won" }, { id: "lost", outcome: "lost" }],
            transitions: { discovery: ["proposal", "lost"], proposal: ["won", "lost"] },
          },
        },
      },
    }),
  ],
});
```

Invalid configurations are type errors when they can be detected statically.
They always fail at startup with `CrmConfigurationError`. Examples:

- `notes: true` with no subject module.
- `deals: true` with no pipeline.
- `lifecycle.recordTransitions: true` without `activities: true` (the
  timeline it writes to belongs to the activities module).
- An `events` handler that can never run: an unknown event name, or an event
  of a disabled module (`"deal.won"` without `deals: true`), or `deal.won` /
  `deal.lost` when no pipeline has a stage with that `outcome`.
- A `defaultStage` or transition target that isn't a stage.
- `customAttributes: true` or `segments: true` with no subject module
  (`contacts: false` and neither `companies` nor `deals`).

## 2. Create the tables

```sh
npm ls better-auth              # shows the installed version, for example 1.7.31
npx auth@1.7.31 migrate         # PostgreSQL, MySQL, SQLite: creates the tables
npx auth@1.7.31 generate        # or: writes the SQL to a file, to review it first
```

Use the version of `auth` that matches your `better-auth`. Do not use `npx @better-auth/cli`: it stops at 1.4 and leaves out the indexes over several columns. With Drizzle or Prisma, `generate` writes their schema instead; we have not verified the CRM with them. MongoDB needs no migration.

> **Enabling a module later on PostgreSQL or MySQL.** If the database
> already has CRM tables and the new module adds a table plus a column that
> references it (for example `companies: true` after contacts), `migrate`
> fails with `relation "crmCompany" does not exist`. Better Auth adds the
> column before it creates the table. Generate the SQL instead and run the
> `CREATE TABLE` statements first, then the `ALTER TABLE` statements. See
> [Migrations](../architecture/better-auth-compatibility.md#migrations-on-postgresql-and-mysql).

## 3. Work with deals

Every CRM endpoint is an HTTP endpoint with a session, a server-resolved CRM
scope and your `authorize` policy. Without a policy every action is denied,
so add one to `crm({ … })` first, for example
`authorize: ({ session }) => isEmployee(session.user)` (see
[crm-api-foundation.md](../architecture/crm-api-foundation.md)).

```ts
// Server code: pass the acting user's headers.
const deal = await auth.api.crmCreateDeal({
  body: { name: "ACME", amount: 50_000, currency: "USD", companyId: acme.id },
  headers,
});
await auth.api.crmLinkDealContact({
  body: { dealId: deal.id, contactId: ada.id },
  headers,
});
await auth.api.crmMoveDealStage({
  body: { dealId: deal.id, stage: "proposal" },
  headers,
});

// Client
const authClient = createAuthClient({
  plugins: [crmClient<typeof models, { companies: true }>()],
});
await authClient.crm.deal.list({ query: { status: "open" } });
```

See [deals.md](../architecture/deals.md#api) for every endpoint.

With `activities: true`, every contact, company and deal write is also
recorded on that record's timeline. Read it, newest first, with
`<entity>:read` on the record:

```ts
const history = await auth.api.crmListTimeline({ query: { dealId: deal.id }, headers });
// [{ type: "crm.lifecycle.stage_changed", properties: { model: "deal", from: "discovery", to: "proposal" }, … }, …]
```

See [activities.md](../architecture/activities.md#timeline).

## 4. React to lifecycle events

```ts
crm({
  // …
  events: {
    "lifecycle.stageChanged": (e) => {
      if (e.model === "deal") console.log(e.from, "→", e.to);
    },
    "deal.won": ({ deal }) => notifySales(deal),
  },
});
```

## 5. Track application events (server only)

With `activities: true`, your backend can put its own events on a record's
timeline. `crmTrackActivity` is server-only: call it from server code, never
expose it as a route.

```ts
await auth.api.crmTrackActivity({
  body: { dealId: deal.id, type: "proposal_sent", properties: { version: 2 } },
});
```

In a multi-tenant setup pass the tenant as `scopeId`. See
[activities.md](../architecture/activities.md#server-only-tracking-crmtrackactivity).

## 6. Use the inferred types

```ts
type Stages = typeof auth.$Infer.CrmLifecycleStages; // { contact: "lead" | …; deal: "discovery" | … }
type Deal = typeof auth.$Infer.CrmDeal;
```

## 7. Rename tables (optional)

```ts
crm({
  schema: {
    crmContact: {
      modelName: "contacts",
      fields: { linkedUserId: "linked_user_id" },
    },
  },
});
```

## 8. Client

```ts
import { createAuthClient } from "better-auth/client";
import { crmClient } from "@gosiedigital/better-auth-crm/client";

const authClient = createAuthClient({ plugins: [crmClient()] });
// authClient.$ERROR_CODES includes the CRM error codes.
```
