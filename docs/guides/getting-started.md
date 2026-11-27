# Getting started

> What you can do **today** with the `0.0.0` foundation. See the
> [README status table](../../README.md#project-status).

Supported Better Auth versions: 1.6.x, 1.7.x and 1.8 betas from
`1.8.0-beta.11` ([compatibility](../architecture/better-auth-compatibility.md)).

## 1. Register the plugin and define your lifecycles

```ts
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins/organization";
import { crm } from "better-auth-crm";

export const auth = betterAuth({
  database: /* your adapter */,
  plugins: [
    organization(), // required only for `accounts: true`
    crm({
      accounts: true,
      deals: true,
      activities: true,
      notes: true,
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
- A `defaultStage` or transition target that isn't a stage.
- A planned module such as `customAttributes: true`.
- `accounts: true` without the organization plugin, which fails at
  initialization.

## 2. Create the tables

```sh
npx @better-auth/cli generate   # Prisma / Drizzle schema output
npx @better-auth/cli migrate    # Kysely-based adapters
```

## 3. Create and move deals (server-side)

```ts
const deal = await auth.api.crmCreateDeal({
  body: { name: "ACME", amount: 50_000, currency: "USD" },
});
await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "proposal" } });
```

These endpoints are server-only. They are not reachable over HTTP.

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

## 5. Use the inferred types

```ts
type Stages = typeof auth.$Infer.CrmLifecycleStages; // { contact: "lead" | …; deal: "discovery" | … }
type Deal = typeof auth.$Infer.CrmDeal;
```

## 6. Rename tables (optional)

```ts
crm({ schema: { crmContact: { modelName: "contacts", fields: { userId: "user_id" } } } });
```

## 7. Client

```ts
import { createAuthClient } from "better-auth/client";
import { crmClient } from "better-auth-crm/client";

const authClient = createAuthClient({ plugins: [crmClient()] });
// authClient.$ERROR_CODES includes the CRM error codes.
```
