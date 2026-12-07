# better-auth-crm

> A headless, framework-agnostic and database-agnostic CRM / customer relationship layer for [Better Auth](https://better-auth.com).

> [!NOTE]
> **`0.x` release.** `0.1.0` is the first published version: HTTP APIs for
> contacts, companies, deals, activities, notes and tags, the activity
> timeline and server-side tracking. See [Project status](#project-status).
> While the version is `0.x`, a minor release may contain breaking changes;
> the changelog calls each one out. Before production use, review the
> [security model](docs/architecture/security.md), the
> [privacy guide](docs/guides/privacy.md) and the known limitations linked
> from each module document.
>
> **Release status.** The latest published version is `0.1.4`. The features
> marked **0.1.5** below (contact erasure, contact data export, webhook
> retention controls) are on the development branch and are **not in a
> published release yet**; check the [changelog](CHANGELOG.md) and npm for
> the version you install.

## Vision

Better Auth already knows your users and organizations. `better-auth-crm` adds
customer context on top of them: lifecycles you define yourself, deals,
activity timelines, notes, tags, custom attributes and segments. It lives
inside your existing Better Auth instance and database, with no extra service.

It is **headless**. There is no UI, dashboard or hosted service. You get a
typed server API, optional HTTP endpoints and a typed client plugin, and you
build whatever interface you need on top of them.

## Key principles

| Principle                 | What it means here                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Headless**              | No UI, components or dashboard. Ever.                                                                  |
| **Framework-agnostic**    | Works wherever Better Auth works: no Next.js, Hono, SvelteKit or other framework dependency.           |
| **Database-agnostic**     | All persistence goes through Better Auth's adapter. No direct database driver, no extra ORM.           |
| **Better Auth native**    | Plugin schema, `createAuthEndpoint`, `$ERROR_CODES`, access-control statements, client plugin.         |
| **No built-in lifecycle** | You define lifecycle models, stages and transitions. The stage names in this README are only examples. |
| **Type-safe**             | Configured stage names become TypeScript unions in endpoint inputs, results and events.                |
| **Modular**               | Each capability is a module you switch on. Disabled modules add no tables.                             |
| **Secure by default**     | HTTP CRM actions are denied unless you configure an `authorize` policy.                                |
| **No telemetry**          | Sends nothing to its maintainers. Its only network access is webhook delivery to URLs you configure.   |
| **Lightweight**           | Runtime dependencies: `zod`, plus `better-auth` as a peer.                                             |

## Better Auth compatibility

| Better Auth    | Status         | Tested versions | Notes                                                                                                                                              |
| -------------- | -------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1.6.x**      | ✅ Supported   | 1.6.0, 1.6.35   | Compound (multi-column) unique indexes are not created on 1.6; see [compatibility](docs/architecture/better-auth-compatibility.md#16-limitations). |
| **1.7.x**      | ✅ Supported   | 1.7.0, 1.7.28   | Reference version for development.                                                                                                                 |
| **1.8.x beta** | 🧪 Beta-tested | 1.8.0-beta.11   | The peer range admits `1.8.0-beta.11` and later betas/RCs. **1.8.0 stable is not admitted until it is tested.**                                    |

"Tested" means the **full** typecheck and test suite passed against that exact
version, including migrations and endpoint calls on SQLite. Passing
compilation alone does not count. The peer range is
`>=1.6.0 <1.8.0 || >=1.8.0-beta.11 <1.8.0`. Reproduce the matrix with
`pnpm test:compat`. Details: [docs/architecture/better-auth-compatibility.md](docs/architecture/better-auth-compatibility.md).

## Project status

| Capability                                                                                                                                                                                                                       | Status                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Plugin registration (`crm()`, `crmClient()`)                                                                                                                                                                                     | ✅ Implemented                                                                                                                       |
| Configuration validation and module dependencies                                                                                                                                                                                 | ✅ Implemented                                                                                                                       |
| **Configurable lifecycle models** (stages, labels, metadata, defaults, order, outcomes)                                                                                                                                          | ✅ Implemented                                                                                                                       |
| **Transition rules** (optional allow-lists, final stages), centralized checks                                                                                                                                                    | ✅ Implemented                                                                                                                       |
| Type inference of configured stages (`$Infer`, endpoint inputs/results, events)                                                                                                                                                  | ✅ Implemented                                                                                                                       |
| Schema / migrations: contacts, companies, **deals**, activities, notes, tags                                                                                                                                                     | ✅ Implemented (later schema changes are announced in the changelog)                                                                 |
| **Contacts API**: create, get, list (filters, pagination), update (lifecycle transitions), delete — HTTP + `auth.api`                                                                                                            | ✅ Implemented ([contacts.md](docs/architecture/contacts.md))                                                                        |
| **Companies API**: create, get, list (filters, pagination), update (owner assignment, lifecycle transitions), delete; contacts ↔ companies (0..1)                                                                                | ✅ Implemented ([companies.md](docs/architecture/companies.md))                                                                      |
| **Deals API**: create, get, list (filters, pagination), update (owner assignment), stage moves, delete; deal → company (0..1), deal ↔ contacts (n..m)                                                                            | ✅ Implemented ([deals.md](docs/architecture/deals.md#api))                                                                          |
| **Activities API**: calls, meetings, emails, tasks (status, due date, completion); optional links to a contact, company and deal; kept when those are deleted                                                                    | ✅ Implemented ([activities.md](docs/architecture/activities.md))                                                                    |
| Lifecycle activities (`crm.lifecycle.stage_changed`, `crm.deal.*`, `crm.contact.*`, `crm.company.*`) and events (`contact.*`, `company.*`, `deal.*`, `lifecycle.stageChanged`)                                                   | ✅ Emitted by the contact, company and deal endpoints                                                                                |
| **Tags API**: tags shared per scope (case-insensitive unique names) on contacts, companies, deals and activities; assign/unassign, list a record's tags or a tag's records                                                       | ✅ Implemented ([tags.md](docs/architecture/tags.md))                                                                                |
| **Server-side tracking** (`auth.api.crmTrackActivity`): application events on a contact's, company's or deal's timeline; server-only, no HTTP route; `activity.tracked` event                                                    | ✅ Implemented ([activities.md](docs/architecture/activities.md))                                                                    |
| **Timeline read API**: a contact's, company's or deal's timeline entries, newest first, with type filter and pagination (`crmListTimeline`)                                                                                      | ✅ Implemented ([activities.md](docs/architecture/activities.md#timeline))                                                           |
| **Notes API**: notes on a contact, company or deal (one subject, author = caller); create, get, list a record's notes (newest first), update content, delete; removed with the record                                            | ✅ Implemented ([notes.md](docs/architecture/notes.md))                                                                              |
| **Custom attributes**: fields defined at runtime per scope (string, number, boolean, date, enum, multi-enum) on contacts, companies and deals; no migration per field                                                            | ✅ Implemented in 0.1.2 ([custom-attributes.md](docs/architecture/custom-attributes.md))                                             |
| **Query model**: one validated filter language (`and` / `or`, 13 operators) over standard fields and custom attributes of contacts, companies and deals (`crmQueryContacts` …)                                                   | ✅ Implemented in 0.1.2 ([query.md](docs/architecture/query.md))                                                                     |
| **Segments**: saved query-model filters over contacts, companies or deals; members evaluated on every read, never cached, never wider than the reader's own list                                                                 | ✅ Implemented in 0.1.2 ([segments.md](docs/architecture/segments.md))                                                               |
| **Webhooks**: signed (HMAC-SHA256), retried HTTP delivery of every CRM event per scope; transactional outbox, server-only dispatcher, SSRF protection, secret rotation                                                           | ✅ Implemented in 0.1.3 ([webhooks.md](docs/architecture/webhooks.md))                                                               |
| **Lifecycle hooks**: typed `before*` / `after*` hooks for create, update, delete, stage moves, links, tag assignments and tracking; veto or rewrite input, after-commit reactions                                                | ✅ Implemented in 0.1.3 ([hooks.md](docs/guides/hooks.md))                                                                           |
| **Contact erasure**: `crmDeleteContact` erases the contact's stored webhook events and cancels their undelivered deliveries; server-only `crmEraseContact` also erases activity records and completes failed or earlier erasures | 🚧 0.1.5, not yet released ([erasure guide](docs/guides/erasure.md))                                                                 |
| **Contact data export**: server-only `crmExportContactData`, a read-only JSON export of what the CRM stores about one contact, as raw material for an access or portability request                                              | 🚧 0.1.5, not yet released ([contacts.md](docs/architecture/contacts.md#exporting-a-contacts-data-crmexportcontactdata-server-only)) |
| **Webhook retention controls**: `failedOlderThanSeconds` for dead letters in `crmPruneWebhookEvents`; a warning for webhooks that receive contact data without `contact.deleted`                                                 | 🚧 0.1.5, not yet released ([retention guide](docs/guides/retention.md))                                                             |
| Automations, integrations                                                                                                                                                                                                        | 💭 Future, outside the MVP                                                                                                           |

## Lifecycles: you define them

No lifecycle is built in. A **lifecycle model** is a named list of stages. It
can optionally have transitions and per-stage metadata. The model key decides
what the model governs:

| Model key                                      | Governs             | Stored in                            |
| ---------------------------------------------- | ------------------- | ------------------------------------ |
| `contact`                                      | contacts            | `crmContact.lifecycleStage`          |
| `company`                                      | companies           | `crmCompany.lifecycleStage`          |
| any other key (`deal`, `sales`, `renewals`, …) | a **deal pipeline** | `crmDeal.pipeline` + `crmDeal.stage` |

```ts
crm({
  deals: true,
  activities: true,
  lifecycle: {
    models: {
      contact: { stages: ["lead", "trial", "customer", "churned"] },
      deal: {
        label: "New business",
        stages: [
          "discovery",
          { id: "proposal", label: "Proposal sent", meta: { probability: 0.4 } },
          "negotiation",
          { id: "won", outcome: "won", final: true },
          { id: "lost", outcome: "lost", final: true },
        ],
        // Optional. Without it, any stage may move to any non-final stage.
        transitions: {
          discovery: ["proposal", "lost"],
          proposal: ["negotiation", "won", "lost"],
          negotiation: ["won", "lost"],
        },
      },
      renewals: { stages: ["upcoming", "negotiating", { id: "renewed", outcome: "won" }] },
    },
  },
});
```

Each configured stage name becomes a type:

```ts
await auth.api.crmCreateDeal({
  body: { name: "ACME", pipeline: "deal", stage: "proposal" },
  headers,
}); // ✅
await auth.api.crmCreateDeal({
  body: { name: "ACME", pipeline: "deal", stage: "closed" },
  headers,
}); // ❌ type error
await auth.api.crmCreateDeal({
  body: { name: "ACME", pipeline: "renewals", stage: "won" },
  headers,
}); // ❌ wrong pipeline
```

Invalid configurations are compile errors, such as a `defaultStage` or a
transition target that isn't a configured stage. They are also rejected at
startup for JavaScript users.

Lifecycle **definitions** live only in your configuration. The database stores
only stage ids. See [docs/architecture/lifecycle.md](docs/architecture/lifecycle.md)
for the full design and its known limitations.

## Deals

Deals are a first-class entity. A deal has a pipeline, a stage, a status
derived from the stage outcome (`open`/`won`/`lost`), an amount in integer
minor units (at most `CRM_DEAL_AMOUNT_MAX`) with a currency, an expected close date, an owner and a
description. A deal can optionally belong to one company and relate to any
number of contacts. Notes, tags, timeline entries and activities attach to deals, as they do to
contacts and companies. Every deal endpoint is an HTTP endpoint
(`authClient.crm.deal.*`) with session, scope and policy; stages change only
through `crmMoveDealStage`. See [docs/architecture/deals.md](docs/architecture/deals.md).

## Installation

Requires Better Auth 1.6.x or 1.7.x ([compatibility](#better-auth-compatibility)).

```sh
pnpm add @gosiedigital/better-auth-crm better-auth
```

## Usage

```ts
// auth.ts
import { betterAuth } from "better-auth";
import { crm } from "@gosiedigital/better-auth-crm";

export const auth = betterAuth({
  database: /* any Better Auth adapter */,
  plugins: [
    crm({
      deals: true,
      activities: true,
      lifecycle: {
        models: {
          // `outcome` makes a stage close the deal: reaching it emits deal.won / deal.lost.
          deal: { stages: ["open", { id: "won", outcome: "won" }, { id: "lost", outcome: "lost" }] },
        },
      },
      // No `scope`: a single-tenant CRM (see "Operating models" below).
      authorize: ({ session, action }) => isStaff(session.user), // your policy (HTTP endpoints)
      events: { "deal.won": ({ deal }) => notifySales(deal) },
    }),
  ],
});

// Record-level rules ("reps see their own deals") also restrict lists: return a
// list constraint for `<entity>:list`, e.g. `{ where: { ownerUserId: session.user.id } }`.
// Lists never return a record the policy denies `read` for (docs/architecture/security.md#list-authorization).

// HTTP endpoints (session + authorize), also callable server-side with headers.
// Contacts are CRM records: no Better Auth user needed. Linking one is optional.
const contact = await auth.api.crmCreateContact({
  body: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", jobTitle: "CTO" },
  headers,
});
await auth.api.crmLinkContactUser({ body: { contactId: contact.id, userId: user.id }, headers });

// Deals: optional company, any number of contacts, stage moves through the pipeline.
const deal = await auth.api.crmCreateDeal({
  body: { name: "ACME", amount: 120_000, currency: "EUR" },
  headers,
});
await auth.api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });
await auth.api.crmMoveDealStage({ body: { dealId: deal.id, stage: "won" }, headers });
```

### Operating models

Better Auth organizations are **optional** in every model.

| `scope`                  | Model                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| _omitted_                | **Single-tenant**: one shared CRM; access decided by `authorize` only. Not an isolation mechanism between customers. |
| `{ resolve }`            | **Multi-tenant** with your own tenancy: resolve the tenant from trusted server-side context on every request.        |
| `crmOrganizationScope()` | Multi-tenant via the active Better Auth organization (requires `organization()`).                                    |

```ts
// Multi-tenant, your own tenant/membership model (no organization plugin):
crm({
  scope: {
    resolve: async ({ session }) => (await tenantOf(session.user.id)) ?? null,
    // Owners / linked users must be in the tenant. Omit it and only the
    // caller can be assigned or linked (fail closed).
    isUserInScope: ({ userId, scopeId }) => isTenantMember(userId, scopeId),
  },
  authorize,
});

// Multi-tenant via Better Auth organizations:
betterAuth({ plugins: [organization(), crm({ scope: crmOrganizationScope(), authorize })] });
```

Owners and linked users must belong to the request's scope (`isUserInScope`;
organization members under `crmOrganizationScope()`), so records never
reference users of another tenant. Details and security rules:
[docs/architecture/multi-tenancy.md](docs/architecture/multi-tenancy.md).

**Scope ids on MySQL.** With MySQL's default collation, scope ids that
differ only in case or accents (`tenant-a`, `Tenant-A`) compare as equal
in the database: the CRM's own reads compare the scope exactly and refuse
such rows, but unique names, per-scope limits, webhook pruning and
statistics by scope, and your own queries by `scopeId` can reach both
scopes. On MySQL databases that Better Auth 1.7 created, several tables
hold `scopeId` as `varchar(191)`: longer scope ids fail there with strict
SQL mode (the default), and without it they are silently cut off, so a
cut-off id can collide with another scope. Keep scope ids distinct
regardless of case and accents and at most 191 characters, keep strict
mode on, or make the `scopeId` columns compare exactly as the
[upgrading guide](docs/guides/upgrading.md#mysql-scope-ids-that-differ-only-in-case-or-accents)
shows.

```ts
// auth-client.ts
import { createAuthClient } from "better-auth/client";
import { crmClient } from "@gosiedigital/better-auth-crm/client";

export const authClient = createAuthClient({ plugins: [crmClient()] });

const { data: page } = await authClient.crm.contact.list({ query: { limit: 25 } });
```

### Companies

Companies (businesses, customers, prospects) are CRM records with their own identity — not Better
Auth organizations. Enable them with `companies: true`; no organization plugin
is needed. (Many CRMs call these "accounts"; this plugin says "company" so it
never clashes with Better Auth's own `account` model of sign-in methods.)

```ts
// auth.ts — a multi-tenant app with its own tenant table (no organization plugin)
crm({
  companies: true,
  scope: {
    resolve: async ({ session }) => (await tenantOf(session.user.id)) ?? null,
    isUserInScope: ({ userId, scopeId }) => isTenantMember(userId, scopeId), // owners must be in the tenant
  },
  authorize, // e.g. tenant admins: everything; sales reps: companies they own
});

const acme = await auth.api.crmCreateCompany({
  body: { name: "Acme Corp", domain: "acme.com", industry: "Manufacturing" },
  headers,
});
await auth.api.crmUpdateCompany({ body: { companyId: acme.id, ownerUserId: repId }, headers }); // company:assign
const { items } = await auth.api.crmListCompanies({
  query: { industry: "Manufacturing" },
  headers,
});

// Contacts belong to at most one company of the same scope.
const ada = await auth.api.crmCreateContact({
  body: { firstName: "Ada", email: "ada@acme.com", companyId: acme.id },
  headers,
});
await auth.api.crmListContacts({ query: { companyId: acme.id }, headers });

// auth-client.ts — tell the client the server enabled companies:
createAuthClient({ plugins: [crmClient<typeof lifecycleModels, { companies: true }>()] });
```

Details: [docs/architecture/companies.md](docs/architecture/companies.md).

### Server-side activity tracking

Record your application's own events on a CRM record's timeline from **server
code** with `auth.api.crmTrackActivity` (needs `activities: true`). It is a
trusted, server-only call: it has no HTTP route and no client method, takes no
session, and does not consult `authorize`. Only call it after your own code
has decided the event is real.

```ts
await auth.api.crmTrackActivity({
  body: {
    scopeId: tenantId, // required with a scope resolver; omit in single-scope mode
    contactId: ada.id, // exactly one of contactId / companyId / dealId
    type: "feature_used", // "crm." is reserved for the CRM's own entries
    properties: { feature: "analytics" }, // JSON object, ≤ 16 KiB
  },
});
```

Details: [docs/architecture/activities.md](docs/architecture/activities.md#server-only-tracking-crmtrackactivity).

### Notes

With `notes: true`, CRM users write notes on one contact, company or deal.
The author is the signed-in caller; a note is removed with its record.

```ts
const note = await auth.api.crmCreateNote({
  body: { contactId: ada.id, content: "Wants an enterprise quote" }, // note:create + contact:read
  headers,
});
await auth.api.crmUpdateNote({ body: { noteId: note.id, content: "Quote sent" }, headers });
const { items } = await auth.api.crmListNotes({ query: { contactId: ada.id }, headers }); // newest first

// Client: crmClient<typeof lifecycleModels, { notes: true }>() → authClient.crm.note.*
```

Details: [docs/architecture/notes.md](docs/architecture/notes.md).

### Webhooks

With `webhooks: true`, CRM users register HTTPS endpoints per scope; every
subscribed CRM event is written to an outbox in the same transaction as the
change and delivered, signed and retried, by a dispatcher your server runs.

```ts
const { webhook, secret } = await authClient.crm.webhook.create({
  url: "https://example.com/hooks/crm",
  events: ["deal.won", "contact.created"], // or ["*"]
}); // `secret` is shown once

// Server, from cron / a queue / a loop (no HTTP route):
await auth.api.crmDispatchWebhooks({ body: { limit: 100 } });
// Monitoring and retention, also server-only:
await auth.api.crmGetWebhookStats({ body: {} });
await auth.api.crmPruneWebhookEvents({ body: { olderThanSeconds: 30 * 86_400 } });

// Receiver:
import { verifyCrmWebhookSignature } from "@gosiedigital/better-auth-crm";
const ok = await verifyCrmWebhookSignature({
  secret,
  body: rawBody,
  timestamp: request.headers.get("x-crm-timestamp"),
  signature: request.headers.get("x-crm-signature"),
});
```

Stored events and their deliveries stay in the outbox until your code
prunes them: **nothing is pruned unless you schedule `crmPruneWebhookEvents`**
(loop while `hasMore` is `true`; [retention guide](docs/guides/retention.md)).
Since 0.1.5 (not yet released), deleting a contact also erases its stored
events and cancels their undelivered deliveries, with the limits described
under [Privacy and personal data](#privacy-and-personal-data). A receiver learns
of a contact's deletion only if its webhook subscribes to `contact.deleted`
(or `"*"`); creating or updating a webhook that receives contact data
without that subscription logs a warning.

Guide (signature verification, BullMQ, Inngest, Trigger.dev, Cloudflare
Workers, cron): [docs/guides/webhooks.md](docs/guides/webhooks.md).
Design and guarantees: [docs/architecture/webhooks.md](docs/architecture/webhooks.md).

### Lifecycle hooks

`hooks` runs your code in the create, update and delete operations of every
CRM resource, and in deal stage moves, links, tag assignments and server-side
tracking. `before*` hooks can reject an operation (nothing is written);
`beforeCreate` / `beforeUpdate` can rewrite its input (validated again,
authorized as usual). `after*` hooks run after the commit; their failures are
logged, never returned.

```ts
import { APIError } from "better-auth/api";

crm({
  deals: true,
  lifecycle: { models: { deal: { stages: ["open", { id: "won", outcome: "won" }] } } },
  hooks: {
    contact: {
      beforeCreate: ({ input }) => ({ ...input, email: input.email?.toLowerCase() }),
      afterCreate: async ({ contact, ctx }) => {
        await analytics.track("contact_created", { id: contact.id, scope: ctx.scopeId });
      },
    },
    deal: {
      beforeDelete: ({ deal }) => {
        if (deal.status === "won") {
          throw APIError.from("FORBIDDEN", { code: "DEAL_LOCKED", message: "Won deals stay" });
        }
      },
      afterMoveStage: async ({ deal, from, to }) => {
        await analytics.track("deal_moved", { id: deal.id, from, to });
      },
    },
  },
});
```

Guide (arguments, order, transactions, concurrency):
[docs/guides/hooks.md](docs/guides/hooks.md). When to use hooks, events or
webhooks, with examples: [docs/guides/integration.md](docs/guides/integration.md).

Generate or run migrations with the Better Auth CLI as usual (`npx @better-auth/cli generate` / `migrate`).
Every endpoint is listed in the [API reference](docs/api/api-design.md).

## Privacy and personal data

The CRM stores personal data about the people in it, in ordinary database
columns of your own database ([data inventory](docs/legal/data-inventory.md)).
You, the organization that deploys it and decides how its data is used,
are the controller of that data. If you run the CRM for your own customers
(as a SaaS), you are usually their processor for the data they put in it,
and you need an Art. 28 agreement with each of them
([privacy guide §1](docs/guides/privacy.md#1-roles)). The library runs in your infrastructure
and sends its maintainers nothing. Which data-protection laws apply, and
whether your use of the CRM meets them, depends on your deployment and is
for you and your counsel to decide. This section and the guides it links
to are not legal advice.

### What the library does

Technical controls (the linked guides cite the tests that cover them):

- HTTP CRM actions are denied unless your `authorize` policy allows them,
  and the CRM's endpoints read and write only the request's scope, subject
  to the MySQL caveats under [Operating models](#operating-models)
  ([security model](docs/architecture/security.md),
  [multi-tenancy](docs/architecture/multi-tenancy.md)).
- Error responses carry fixed codes and messages, and the library's own
  log lines carry ids, event names and error classes, never field values.
  Webhook secrets are encrypted; everything else is stored in plain
  columns.
- **Deleting a contact** (`crmDeleteContact`, 0.1.5) erases the contact's
  stored webhook events (their data is replaced by an erasure marker with
  the contact id) and cancels their undelivered deliveries. Erasure takes
  precedence over at-least-once delivery; a delivery attempt already past
  its last check when the erasure commits can still send once
  ([erasure guide](docs/guides/erasure.md#outbox-modes-use-transactional)).
- **Erasing a contact** (server-only `auth.api.crmEraseContact`, 0.1.5)
  does the same, and with `activityRecords: "erase"` (the default) also
  deletes the contact's activity records, or redacts them where they are
  linked to a company or deal. It completes an erasure that failed and
  erases the stored events of contacts deleted earlier. It records
  `contact.deleted` with `reason: "erasure"`.
- **Exporting a contact's data** (server-only
  `auth.api.crmExportContactData`, 0.1.5) returns a read-only JSON export
  of what the CRM stores about one contact, including which webhooks
  received its events. It is raw material for your answer to an access or
  portability request, not an answer ready to hand over.
- **Retention controls**: `crmPruneWebhookEvents` prunes delivered events
  and, with `failedOlderThanSeconds` (0.1.5), dead letters.

```ts
// Server code only: neither call has an HTTP route or a client method.
await auth.api.crmEraseContact({
  body: { contactId, scopeId, activityRecords: "erase" }, // or "keep"; default "erase"
});

const data = await auth.api.crmExportContactData({
  body: { contactId, scopeId, maxRecords: 10_000 }, // maxRecords optional
});
```

`crmEraseContact` and `crmExportContactData` do not consult the `authorize`
policy. **Never expose them on a route without your own authentication,
authorization and, for requests from the people in your CRM, identity
verification** ([privacy guide §4](docs/guides/privacy.md#4-requests-from-the-people-in-your-crm)).
Which call to use, and what each one deletes, keeps and leaves to you:
[erasure guide](docs/guides/erasure.md).

### What remains your responsibility

- Decide which laws apply, your legal bases, your retention periods and
  who may call the server-only operations
  ([privacy guide §3](docs/guides/privacy.md#3-your-checklist)).
- Schedule pruning: nothing is pruned unless your code calls
  `crmPruneWebhookEvents` ([retention guide](docs/guides/retention.md)).
- Tell recipients about an erasure. Data already delivered to a webhook
  receiver is outside the CRM, and a receiver learns of a deletion only if
  its webhook subscribes to `contact.deleted` (or `"*"`). Review the
  subscriptions of webhooks created before 0.1.5 by hand
  ([erasure guide §4](docs/guides/erasure.md#4-receivers)).
- Find what the CRM cannot attribute to a person: notes and records on
  companies and deals, segment filters that name the person, and records
  detached by earlier deletes
  ([erasure guide §5](docs/guides/erasure.md#5-what-you-must-find-yourself)).
- Encrypt the database and its backups, use TLS to the database, protect
  your logs (your hooks, handlers and database driver can log data), and
  delete backups and copies according to your retention periods
  ([security model](docs/architecture/security.md#personal-data-the-librarys-part-and-yours)).
- Use the `"transactional"` outbox mode where the adapter supports
  transactions. After any `500 CONTACT_ERASURE_FAILED`, repeat the call and
  check that your own downstream cleanup ran for that contact id: a repeat
  never runs your `afterDelete` hooks or `contact.deleted` handlers again
  ([erasure guide §7](docs/guides/erasure.md#7-failures-and-recovery)).

### Known limitations

- `crmDeleteContact` keeps the text of the contact's activity records and
  only detaches them; use `crmEraseContact` when they may hold the
  person's data. Records already detached can no longer be found by
  contact.
- Contacts deleted before 0.1.5 keep their stored events' data until those
  events are pruned or `crmEraseContact` is called with the contact's id.
- Erasure and export read the scope's whole outbox, so their cost grows
  with the number of stored events in the scope, not with the person's own
  data. Run them as background jobs, prune on a schedule and create the
  0.1.5 outbox index ([erasure guide §9](docs/guides/erasure.md#9-cost-and-scale)).
- The export lists a webhook as a recipient only while its delivery rows
  are stored: pruning or deleting the webhook removes that history.
- A receiver can get `contact.deleted` more than once for one contact.
  Receivers must be idempotent.
- On MySQL, scope ids that differ only in case or accents, or that are
  longer than 191 characters, need care (see
  [Operating models](#operating-models)).

The library and its documentation make no claim that a deployment meets
any data-protection law. The maintainers are not your processor for the
data in your CRM, since they receive none of it through the library
([privacy guide §1](docs/guides/privacy.md#1-roles)). See
[what this library does not claim](docs/guides/privacy.md#12-what-this-library-does-not-claim).

## Upgrading

Upgrade notes for each version are in the [changelog](CHANGELOG.md) and
the [upgrading guide](docs/guides/upgrading.md). From 0.1.4 to 0.1.5 (not
yet released):

- **One new index**, `crmOutbox_scopeId_createdAt_idx` on
  `crmOutbox (scopeId, createdAt)`, only where webhooks are enabled. It adds
  no table and alters no existing column. With Better Auth 1.7, Better
  Auth's migration creates it on SQL databases (MongoDB: at application
  start); with Better Auth 1.6, create it by hand. Without it, erasure and
  export work and return the same results, but are not faster.
- **MySQL databases first migrated with Better Auth 1.6** need a tested
  sequence of manual steps before Better Auth 1.7's migration succeeds
  ([upgrading guide](docs/guides/upgrading.md#mysql-databases-first-migrated-with-better-auth-16)).
  On a fresh MySQL database created by Better Auth 1.7,
  `crmOutbox.scopeId` is `varchar(191)` instead of `varchar(255)`.
- **Behaviour change:** with webhooks enabled, `crmDeleteContact` erases
  the contact's stored events and cancels their undelivered deliveries (see
  [Privacy and personal data](#privacy-and-personal-data) for the limits).
  New error codes: `500 CONTACT_ERASURE_FAILED`, `409 WEBHOOK_EVENT_ERASED`,
  `500 CONTACT_EXPORT_FAILED`. `contact.deleted` gains an optional
  `reason: "erasure"`. No API is removed.
- Rolling back to 0.1.4 needs no schema change (0.1.4 ignores the index),
  but 0.1.4 does not erase stored events when a contact is deleted and has
  no `crmEraseContact` or `crmExportContactData`.

## Database portability

Every table is declared through Better Auth's plugin schema, using only
portable field types (`string`, `number`, `boolean`, `date`, `json`). There
is no raw SQL, no ORM, no JSON operators and no CHECK constraints.
Lifecycle configuration is never persisted: adding, renaming the labels of,
or reordering stages and pipelines needs no migration. Two configuration
changes do touch the schema. Configuring a lifecycle for contacts or companies
for the first time adds a `lifecycleStage` column. Changing a default stage
changes a SQL column default, which only matters for rows written outside
Better Auth. Known limitations: [lifecycle.md › Known limitations](docs/architecture/lifecycle.md#known-limitations).

Tested databases: the full test suite runs on SQLite, PostgreSQL 16, MySQL
8.4 and MongoDB 7 (a replica set, with the pinned Better Auth version), and on
Better Auth's memory adapter. Database-specific behavior is in
[Better Auth compatibility](docs/architecture/better-auth-compatibility.md):
[MySQL](docs/architecture/better-auth-compatibility.md#mysql) (no foreign
keys, `timestamp` date range, case- and accent-insensitive collation, which
affects scope ids: see [Operating models](#operating-models)) and
[MongoDB](docs/architecture/better-auth-compatibility.md#mongodb) (replica set
for transactions, index setup at startup).

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Lifecycle architecture](docs/architecture/lifecycle.md)
- [Contacts API](docs/architecture/contacts.md)
- [Companies API](docs/architecture/companies.md)
- [Deal architecture](docs/architecture/deals.md)
- [Activities, timeline and tracking](docs/architecture/activities.md)
- [Notes API](docs/architecture/notes.md)
- [Tags API](docs/architecture/tags.md)
- [Webhooks](docs/architecture/webhooks.md) · [guide](docs/guides/webhooks.md) · [endpoints](docs/api/webhooks.md)
- [Events, metadata and hooks](docs/architecture/extensibility.md) · [hooks guide](docs/guides/hooks.md) · [integration guide](docs/guides/integration.md)
- [Relationships](docs/architecture/relationships.md)
- [Multi-tenancy](docs/architecture/multi-tenancy.md)
- [Security](docs/architecture/security.md)
- [Privacy guide for integrators](docs/guides/privacy.md) · [erasing a person](docs/guides/erasure.md) · [retention](docs/guides/retention.md) · [purging a scope](docs/guides/scope-purge.md) · [data inventory](docs/legal/data-inventory.md) · [erasure contract (ADR 0038)](docs/adr/0038-contact-erasure-contract.md)
- [Upgrading guide](docs/guides/upgrading.md) · [changelog](CHANGELOG.md)
- [Better Auth compatibility](docs/architecture/better-auth-compatibility.md)
- [Better Auth integration & database strategy](docs/architecture/better-auth-integration.md)
- [Data model](docs/architecture/data-model.md)
- [API reference](docs/api/api-design.md)
- [Architecture Decision Records](docs/adr/README.md)
- [Full docs index](docs/README.md)

## Development

Requirements: Node.js ≥ 22.13 (the tests use the built-in `node:sqlite`) and pnpm 10.

```sh
pnpm install          # install dependencies
pnpm check            # everything CI runs: lint, typecheck, test, build, package checks

pnpm lint             # Biome lint + format check
pnpm lint:fix         # apply safe fixes
pnpm typecheck        # tsc --noEmit (src, tests, examples)
pnpm test             # unit + integration + type tests (Vitest)
pnpm test:types       # type tests only
pnpm test:compat      # full suite against Better Auth 1.6.0, 1.6.x, 1.7.0, latest, beta
pnpm build            # tsdown → dist/ (ESM + .d.ts)
pnpm check:package    # publint + are-the-types-wrong on the packed tarball
pnpm changeset        # record a change for the next release
```

`scripts/compat.sh <versions…>` runs the suite against any Better Auth
versions or dist-tags, each in an isolated copy, so your lockfile is never
touched.

### Testing

- `tests/unit`: pure logic (lifecycle configuration, transitions, validation, schema composition).
- `tests/integration`: real Better Auth instances. Migrations, adapter round-trips, and every module's endpoints called through `auth.api` and HTTP (`auth.handler`).
- `tests/type-tests`: `*.test-d.ts` checks of inference, including negative cases.

Integration tests run on SQLite by default. Widen the adapter matrix with
`CRM_TEST_ADAPTERS=sqlite,postgres,mysql,mongodb pnpm test` (needs drivers and servers;
see [testing.md](docs/architecture/testing.md#adapter-matrix)).
See [docs/architecture/testing.md](docs/architecture/testing.md).

## Roadmap

1. **Foundation**: architecture, schema, tooling, docs. ✅
2. **Lifecycle & compatibility**: configurable lifecycles, transitions, deal scaffolding, Better Auth 1.6–1.8 matrix. ✅
3. **CRM API foundation** (authorization, CRM scope, lists) ✅, **Contacts API** ✅ (independent of Better Auth users, [ADR 0019](docs/adr/0019-independent-crm-domain-and-scope.md)), **Companies API** ✅ (with contacts ↔ companies, [ADR 0020](docs/adr/0020-companies-api-and-contact-company-relationship.md)).
4. **Deals, part 2**: get/list/update/delete, HTTP endpoints, contact/company linking. ✅
5. **Activities** API ✅, **Tags** API ✅, server-side `track` ✅, timeline listing ✅, **Notes** API ✅.
6. **0.1.0 release**: first npm release with the API and schema above ([ADR 0031](docs/adr/0031-0-1-0-release-baseline.md)). Better Auth 1.8.0 is admitted once it is released and tested.
7. **Custom attributes** ✅ (0.1.2, [ADR 0033](docs/adr/0033-custom-attributes-query-model-and-segments.md)), the **query model** and **segments** ✅ (0.1.2).
8. **Webhooks** ✅ (0.1.3, [ADR 0034](docs/adr/0034-webhooks-transactional-outbox.md)): event metadata, transactional outbox, signed delivery.
9. **Lifecycle hooks** ✅ (0.1.3, [ADR 0035](docs/adr/0035-lifecycle-hooks.md)): typed before/after hooks for record and relationship operations, with optimistic concurrency.
10. **Privacy** 🚧 (0.1.5, not yet released, [ADR 0038](docs/adr/0038-contact-erasure-contract.md)): contact erasure, contact data export, webhook retention controls, privacy, erasure, retention and scope-purge guides.
11. **Later**: automations, bulk import/export, integrations.

How the MVP was scoped and completed: [docs/roadmap/mvp-completion-plan.md](docs/roadmap/mvp-completion-plan.md) (historical).

## Contributing

Contributions are welcome once the foundation stabilizes. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
