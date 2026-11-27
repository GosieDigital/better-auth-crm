# better-auth-crm

> A headless, framework-agnostic and database-agnostic CRM / customer relationship layer for [Better Auth](https://better-auth.com).

> [!WARNING]
> **Early development (`0.0.0`). Not usable in production yet.**
> The architecture, schema and tooling are in place. **No CRM endpoints exist yet.**
> See [Project status](#project-status) for what works today.

## Vision

Better Auth already knows your users and organizations. `better-auth-crm` adds
customer context on top of them: lifecycle stages, activity timelines, notes,
tags, custom attributes and segments. It lives inside your existing Better Auth
instance and database, with no extra service.

It is **headless**. There is no UI, dashboard or hosted service. You get a
typed server API, optional HTTP endpoints and a typed client plugin, and you
build whatever interface you need on top of them.

## Key principles

| Principle              | What it means here                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| **Headless**           | No UI, components or dashboard. Ever.                                                          |
| **Framework-agnostic** | Works wherever Better Auth works: no Next.js, Hono, SvelteKit or other framework dependency.   |
| **Database-agnostic**  | All persistence goes through Better Auth's adapter. No direct database driver, no extra ORM.   |
| **Better Auth native** | Plugin schema, `createAuthEndpoint`, `$ERROR_CODES`, access-control statements, client plugin. |
| **Type-safe**          | Inferred lifecycle stages, typed events and actions, no `any` in the public API.               |
| **Modular**            | Each capability is a module you switch on. Disabled modules add no tables.                     |
| **Secure by default**  | HTTP CRM actions are denied unless you configure an `authorize` policy.                        |
| **Lightweight**        | Runtime dependencies: `zod`, plus `better-auth` as a peer.                                     |

## Project status

| Capability                                                       | Status                                                                                  |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Plugin registration (`crm()`, `crmClient()`)                     | ✅ Implemented                                                                          |
| Configuration validation and module dependencies                 | ✅ Implemented                                                                          |
| Schema / migrations: contacts, accounts, activities, notes, tags | ✅ Implemented (draft schema, may still change before 0.1)                              |
| Typed error codes, access-control statements                     | ✅ Implemented                                                                          |
| Typed event map (`CrmEventMap`)                                  | 🧱 Types only. Nothing emits events yet.                                                |
| Contact / account endpoints (get, update lifecycle)              | ⏳ Planned (next step)                                                                  |
| Activity tracking (`track`)                                      | ⏳ Planned                                                                              |
| Notes, tag endpoints                                             | ⏳ Planned                                                                              |
| Custom attributes                                                | ⏳ Planned, storage design open ([ADR 0008](docs/adr/0008-custom-attribute-storage.md)) |
| Segmentation                                                     | ⏳ Planned (filter types drafted)                                                       |
| Webhooks, automations, integrations                              | 💭 Future, outside the MVP                                                              |

## Planned features

- **Contacts**: a CRM profile per Better Auth user, with no copy of identity data.
- **Accounts**: a CRM profile per Better Auth organization (requires the `organization` plugin).
- **Lifecycle**: configurable, type-inferred lifecycle stages for contacts and accounts.
- **Activities**: an append-only event timeline (`feature_used`, `invoice_paid`, …).
- **Notes**: free-form notes on contacts and accounts.
- **Tags**: tags you can assign to contacts and accounts.
- **Custom attributes**: typed, app-defined fields.
- **Segments**: saved filters over contacts and accounts.

## Installation

> Not published to npm yet.

```sh
pnpm add better-auth-crm better-auth
```

## Usage

The following works today. It creates the CRM tables, but it does not register endpoints yet:

```ts
// auth.ts
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins/organization";
import { crm } from "better-auth-crm";

export const auth = betterAuth({
  database: /* any Better Auth adapter */,
  plugins: [
    organization(), // only required when `accounts: true`
    crm({
      contacts: true, // default
      accounts: true,
      activities: true,
      notes: true,
      tags: true,
      lifecycle: { stages: ["lead", "trial", "customer", "churned"] },
      authorize: ({ session, action }) => isStaff(session.user), // your policy
    }),
  ],
});
```

```ts
// auth-client.ts
import { createAuthClient } from "better-auth/client";
import { crmClient } from "better-auth-crm/client";

export const authClient = createAuthClient({ plugins: [crmClient()] });
```

Then generate or run migrations with the Better Auth CLI as usual (`npx @better-auth/cli generate` / `migrate`).

The planned API, which is **not implemented** yet, is described in [docs/api/api-design.md](docs/api/api-design.md).

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Better Auth integration & database strategy](docs/architecture/better-auth-integration.md)
- [Data model](docs/architecture/data-model.md)
- [Module conventions](docs/architecture/module-conventions.md)
- [API design](docs/api/api-design.md)
- [Architecture Decision Records](docs/adr/README.md)
- [Full docs index](docs/README.md)

## Development

Requirements: Node.js ≥ 22.13 (the tests use the built-in `node:sqlite`) and pnpm 10.

```sh
pnpm install          # install dependencies
pnpm check            # everything CI runs: lint, typecheck, test, build, package checks

pnpm lint             # Biome lint + format check
pnpm lint:fix         # apply safe fixes
pnpm format           # format all files
pnpm typecheck        # tsc --noEmit (src, tests, examples)
pnpm test             # unit + integration + type tests (Vitest)
pnpm test:watch       # watch mode
pnpm test:types       # type tests only
pnpm build            # tsdown → dist/ (ESM + .d.ts)
pnpm check:package    # publint + are-the-types-wrong on the packed tarball
pnpm changeset        # record a change for the next release
```

### Testing

- `tests/unit`: pure logic, with no Better Auth instance.
- `tests/integration`: real Better Auth instances. Schema tests run Better Auth's own migrations through `getTestInstance`.
- `tests/type-tests`: `*.test-d.ts` files checked with `expectTypeOf`.

Integration tests run against SQLite by default. You can widen the adapter matrix with
`CRM_TEST_ADAPTERS=sqlite,postgres,mysql,mongodb pnpm test`, which needs the drivers and servers to be available.
See [docs/architecture/testing.md](docs/architecture/testing.md).

## Roadmap

1. **Foundation** (current): architecture, schema, tooling, docs.
2. **Contacts & accounts**: get/list/update endpoints, lifecycle transitions, authorization wiring, `contact.*` events.
3. **Activities**: server-only `track`, timeline listing with cursor pagination.
4. **Notes & tags**: CRUD and assignment endpoints.
5. **Custom attributes**: after ADR 0008 is accepted.
6. **Segments**: filter evaluation through adapter `where` clauses.
7. **0.1.0 release**: schema freeze and npm publish.
8. **Later**: webhooks/outbox, automations, import/export, integrations.

## Contributing

Contributions are welcome once the foundation stabilizes. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
