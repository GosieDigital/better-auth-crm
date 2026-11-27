# Getting started

> What you can do **today** with the `0.0.0` foundation. Endpoints are not
> available yet. See the [README status table](../../README.md#project-status).

## 1. Register the plugin

```ts
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins/organization";
import { crm } from "better-auth-crm";

export const auth = betterAuth({
  database: /* your adapter */,
  plugins: [
    organization(),          // required only for `accounts: true`
    crm({
      accounts: true,
      activities: true,
      notes: true,
      tags: true,
      lifecycle: { stages: ["lead", "trial", "customer", "churned"] },
    }),
  ],
});
```

Invalid configurations fail immediately with a `CrmConfigurationError`.
Examples:

- `notes: true` with `contacts: false` and no `accounts`.
- `customAttributes: true`, a planned module.
- `accounts: true` without the organization plugin, which fails at
  initialization.

## 2. Create the tables

Use the Better Auth CLI exactly as you would for any plugin:

```sh
npx @better-auth/cli generate   # Prisma / Drizzle schema output
npx @better-auth/cli migrate    # Kysely-based adapters
```

## 3. Rename tables (optional)

```ts
crm({
  schema: {
    crmContact: { modelName: "contacts", fields: { userId: "user_id" } },
  },
});
```

## 4. Use the inferred types

```ts
type Stage = typeof auth.$Infer.LifecycleStage; // "lead" | "trial" | "customer" | "churned"
type Contact = typeof auth.$Infer.Contact;
```

## 5. Client

```ts
import { createAuthClient } from "better-auth/client";
import { crmClient } from "better-auth-crm/client";

const authClient = createAuthClient({ plugins: [crmClient()] });
// authClient.$ERROR_CODES includes the CRM error codes.
```
