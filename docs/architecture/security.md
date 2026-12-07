# Security & authorization principles

1. **Deny by default.** `assertCrmAuthorized` throws `FORBIDDEN` unless the
   configured `authorize` returns exactly `true`. If no policy is configured,
   nothing is allowed over HTTP. The only other answer accepted is a list
   constraint, and only for `<entity>:list` actions (see
   [List authorization](#list-authorization)).
2. **Two surfaces with different trust:**
   - **HTTP endpoints** (`/crm/*`) are untrusted. They require a session and
     the policy.
   - **Server-only endpoints** (path-less, `SERVER_ONLY_METADATA`) are
     trusted. They are reachable only through `auth.api.*` in server code.
     Operations such as `track` from a backend job or bulk imports belong
     here: `crmTrackActivity`
     ([ADR 0028](../adr/0028-server-only-activity-tracking.md)),
     `crmEraseContact`, `crmExportContactData`, `crmDispatchWebhooks`,
     `crmPruneWebhookEvents` and `crmGetWebhookStats`. They skip the policy,
     take `scopeId` from trusted code, and must never be wrapped in a route
     by the application without its own authentication and authorization:
     an erase or export behind an open route would let anyone erase or read
     any contact of the scope. Every other operation is an HTTP endpoint.
3. **Native vocabulary.** Actions are Better Auth access-control statements
   (`crmStatements`), so applications can reuse `createAccessControl` roles.
   A role-based policy can delegate to a Better Auth role (sketch):
   `authorize: ({ action }) => role.authorize(toRequest(action)).success`.
4. **Validate everything at the boundary.** All endpoint input goes through
   Zod schemas. Ids are opaque, bounded strings. Tracked `properties` are
   plain JSON objects of at most 16 KiB and 10 levels
   (`CRM_TRACK_PROPERTIES_LIMITS`).
5. **CRM data is not authentication data.** Contacts hold their own CRM
   fields (name, email, phone) because most contacts never have a login; no
   field is copied from Better Auth's `user`, and the optional `linkedUserId`
   only references it. Deleting a Better Auth user never deletes CRM data:
   references are cleared (`set null` plus a `user.delete.after` hook).
   Deleting CRM PII is an explicit `crmDeleteContact`. Timeline entries
   record changed field **names**, never values. Activity records (calls,
   meetings, emails, tasks) are user-written content and are **kept** when a
   linked contact is deleted (only the link is cleared, ADR 0023): to erase a
   person's data, list their activities (`crmListActivities({ contactId })`)
   and delete or edit them **before** deleting the contact. Tags are shared
   by everyone in the scope with `tag:read`; their names are labels, not a
   place for personal data. Deleting a record removes its tag assignments.
6. **Rate limiting.** CRM endpoints use Better Auth's rate limiter. The CRM
   declares no rules of its own; see [Rate limiting](#rate-limiting).
7. **Error hygiene.** Errors use `APIError.from(status, CRM_ERROR_CODES.X)`
   and fixed messages without record data. Requests must not reveal whether
   a record exists: create and list actions are authorized before any read
   (`FORBIDDEN`), and an id-addressed record that is missing, in another
   scope or denied answers the same `<ENTITY>_NOT_FOUND`
   ([ADR 0018](../adr/0018-tenant-scoped-access-and-list-contract.md)).
8. **Events never leak across trust boundaries.** Event handlers are
   server-side configuration. Webhooks, when they exist, will be signed.

9. **Scope is server-side and structural.** The CRM scope is resolved from
   the session and headers by application code (never from body or query),
   added to every query, and never part of an input schema. A client-selected
   scope must be verified by the resolver. See [multi-tenancy.md](multi-tenancy.md)
   and [crm-api-foundation.md](crm-api-foundation.md).
10. **Identity linking is privileged.** `contact:link` is separate from
    `contact:update`, linking is not possible through update, and one user
    links to at most one contact per scope. Never grant `contact:link` on
    existing contacts to ordinary users ([contacts.md](contacts.md#authorization)).
11. **Ownership is assignment, separately authorized.** `ownerUserId` on
    contacts, companies, deals and activity records names a CRM operator,
    never an identity. Every change needs `contact:assign` / `company:assign`
    / `deal:assign` / `activity:assign`, and the policy sees the assignee as
    `targetUserId`.
12. **Relationships stay inside one scope, and deletes never orphan them.** A
    contact's or deal's `companyId`, and a deal's linked contacts, must
    reference readable records of the same scope; deleting a company
    detaches its contacts and deals instead of deleting them
    ([companies.md](companies.md)). Every declared reference's `onDelete`
    action is applied explicitly on every adapter, and references to Better
    Auth users can only be `set null` ([relationships.md](relationships.md)).
    Exception: a delete racing a concurrent write that references the deleted
    record can still orphan that reference on MySQL, and fails with a raw
    database error on PostgreSQL
    ([relationships.md › Concurrency and limits](relationships.md#concurrency-and-limits)).

13. **Lists never expose what reads hide.** A list returns only records the
    caller may `read`; restrict lists with a list constraint
    ([List authorization](#list-authorization), [ADR 0025](../adr/0025-list-authorization.md)).

14. **User references stay inside the scope.** An owner or linked user must
    belong to the request's scope, not merely exist
    ([ADR 0026](../adr/0026-scope-membership-of-user-references.md)). The
    scope decides through `isUserInScope` (`crmOrganizationScope()`:
    organization membership); a custom scope without it admits only the
    caller. The check comes after the policy (which still decides
    permission), is repeated inside the write's transaction, and answers
    unknown and out-of-scope users with the same `400 INVALID_REFERENCE`.
    Clearing a reference and attribution (`actorUserId`, `authorUserId`) are
    never checked. See
    [multi-tenancy.md](multi-tenancy.md#user-references-must-belong-to-the-scope).

## List authorization

`list` and `read` are separate permissions: being allowed to read a record
never implies enumerating records, and `<entity>:list` decides whether a
caller may enumerate at all. But a list never returns a record the caller may
not read. Every endpoint that returns records (or record ids) enforces both:

| Endpoint                | Lists                       | Also needs                    |
| ----------------------- | --------------------------- | ----------------------------- |
| `crmListContacts`       | contacts                    |                               |
| `crmListCompanies`      | companies                   |                               |
| `crmListDeals`          | deals                       |                               |
| `crmQueryContacts`      | contacts matching a filter  |                               |
| `crmQueryCompanies`     | companies matching a filter |                               |
| `crmQueryDeals`         | deals matching a filter     |                               |
| `crmListActivities`     | activity records            |                               |
| `crmListTags`           | tags                        |                               |
| `crmListRecordTags`     | tags of a record            | `<entity>:read` on the record |
| `crmListTaggedRecords`  | records with a tag          | `tag:read` on the tag         |
| `crmListDealContacts`   | contacts of a deal          | `deal:read` on the deal       |
| `crmListContactDeals`   | deals of a contact          | `contact:read` on the contact |
| `crmListAttributes`     | attribute definitions       |                               |
| `crmListSegments`       | segments                    |                               |
| `crmListSegmentMembers` | records of a segment        | `segment:read` on the segment |

For the listed type, the policy is asked `<type>:list` once, before any
database read:

- `true`: the whole scope (subject to the client's filters);
- a **list constraint**: `{ where: { field: value | value[] } }`. Equality
  or membership on allow-listed fields (`CRM_LIST_CONSTRAINT_FIELDS`: `id`,
  `ownerUserId`, and relationship columns such as `contactId`), AND-ed with
  the scope and the client's filters. It can only narrow; it can never name
  `scopeId`, and it is never taken from the request. An empty list
  matches nothing. A malformed constraint fails closed with
  `500 INVALID_LIST_CONSTRAINT` (and a server log line);
- anything else: `403 FORBIDDEN`.

Then every record about to be returned is checked with `<type>:read` on the
stored record, as `crmGet*` would. If one is denied, the whole request fails
with `403 FORBIDDEN` and the server logs a warning: the policy allowed a list
broader than its reads. Rows are never silently dropped, because shorter
pages would reveal that hidden records exist. Responses
carry no totals (`{ items, nextCursor }` only).

**Writing an ownership policy safely**: give `list` the same rule as `read`,
as a constraint:

```ts
const authorize: CrmAuthorize = ({ action, session, entity }) => {
  const me = session.user.id;
  if (isManager(session.user)) return true;
  const [resource, verb] = action.split(":");
  if (resource === "tag") return true; // tags are shared by the scope
  if (verb === "list") return { where: { ownerUserId: me } };
  if (verb === "read" || verb === "update") return entity?.ownerUserId === me;
  return verb === "create";
};
```

Notes and limits:

- Constraints are AND-only. For "mine **or** unassigned", return an `id`
  list computed by the policy (at most 1000 values), or keep reads and lists
  unrestricted for that role.
- Relationship lists (`crmListRecordTags`, `crmListTaggedRecords`,
  `crmListDealContacts`) apply a constraint to the target records, which
  the adapter cannot join: the parent's links are read (at most
  `CRM_LIST_CONSTRAINT_MAX_ROWS` = 1000, else `403 LIST_CONSTRAINT_LIMIT`)
  and filtered with one constrained query. Unrestricted lists have no such
  limit.
- The query endpoints (`crmQuery*`) and `crmListSegmentMembers` AND the
  list constraint with the filter, so a filter or a segment can never widen
  it. Conditions the database cannot answer directly are evaluated among the
  records the caller may list, at most 5,000 per set
  (`400 QUERY_TOO_BROAD`); see [query.md](query.md#authorization) and
  [segments.md](segments.md#authorization).
- The per-record check calls the policy once per returned record (in
  process, at most the page size). Keep `read` checks cheap; membership
  lookups through `getOrganizationMember` are cached per request.
- A policy that denies `read` but allows an unconstrained `list` makes those
  lists fail with `403` until it returns a matching constraint.
- Constraints use only `eq` and `in` on indexed scalar columns, which every
  Better Auth adapter supports; they are verified on SQLite and the memory
  adapter.

## Webhooks

The webhooks module (0.1.3) sends server-side HTTP requests to URLs that CRM
users configure. [webhooks.md](webhooks.md) has the full model. In short:

- **SSRF.** Only `https:` URLs. IP literals in any notation are normalized
  and classified: loopback, unspecified, private, link-local, metadata,
  CGNAT and reserved IPv4 ranges are refused; IPv6 is an allowlist of global
  unicast `2000::/3` minus special ranges, so IPv4-compatible,
  IPv4-translated, NAT64, ULA, link-local and unallocated addresses are
  refused; IPv4-mapped addresses are judged as their IPv4 address; zoned
  and ambiguous addresses are refused. Internal host names are refused.
  Every resolved address is checked **at connection time** by the default
  transport, which defeats DNS rebinding, and the connected peer address is
  checked again before the request is written. Redirects are never followed.
  Response bodies are never read. The development switches `allowHttp` and
  `allowPrivateNetworks` are off by default. `crmFetchWebhookTransport`
  (edge runtimes) cannot check DNS answers or the connected address; see
  [webhooks.md](webhooks.md#network-security-ssrf).
- **Secrets.** A webhook's secret is generated server-side (256 bits),
  returned once, and stored encrypted (AES-256-GCM with an HKDF key derived
  from Better Auth's secret). It is never part of a read, list, log or error.
  Rotation supports a grace period. **Changing Better Auth's `secret` makes
  every stored webhook secret unreadable** (decryption fails closed,
  `tests/unit/webhook-signing.test.ts` › "fails closed with another key or
  tampered data"), so deliveries can no longer be signed: rotate each
  webhook's secret, or recreate the webhooks, after changing it.
- **Signatures.** `X-CRM-Signature: v1=HMAC-SHA256(secret, timestamp.body)`.
  `verifyCrmWebhookSignature` compares in constant time and enforces a
  timestamp tolerance against replays. It returns `false` — never throws —
  for an empty or missing secret, malformed headers, and an invalid
  tolerance or clock, so a misconfiguration cannot disable the replay check.
- **Logging.** Delivery errors are stored and logged as sanitized reasons:
  the status code, a timeout, or a network error code. Logs never contain
  payloads, response bodies, header values or secrets. A failing in-process
  event handler is logged with the event name and id, never the payload.
- **Authorization.** Every webhook action is a policy action (`webhook:*`)
  and denied without a policy. A webhook receives all subscribed events of
  its scope, so grant `webhook:create` and `webhook:update` only to roles
  trusted with all of the scope's CRM data. The dispatcher
  (`crmDispatchWebhooks`) has no HTTP route.

## Personal data: the library's part and yours

The CRM stores personal data in ordinary database columns (see the
[data inventory](../legal/data-inventory.md)).

**What the library does:**

- Error responses carry fixed codes and messages, never field values or
  database messages (`tests/integration/contact-erasure.test.ts` › "failure
  injection: a database error during the erasure is a fixed 500 without
  PII, and a repeat completes").
- Its own log lines carry ids, event names and error class names, never
  field values: delivery errors are sanitized reasons, an export failure
  logs the error class only (`tests/integration/contact-export.test.ts` ›
  "an unexpected failure is 500 CONTACT_EXPORT_FAILED; nothing of the data
  or the database message is logged"), and the webhook subscription
  warning names the webhook id and event names only
  (`tests/integration/webhook-erasure-warning.test.ts` › "warns once with
  the webhook id and the in-scope event names only"). Errors thrown by your
  own hooks and event handlers are passed to the logger as error objects,
  and can hold whatever your code put in them.
- Webhook secrets are encrypted; everything else is stored as plain
  columns.
- Erasure, export and retention: see [erasure.md](../guides/erasure.md)
  and [retention.md](../guides/retention.md).

**What you must do:**

- Encrypt the database at rest and its backups, and use TLS between your
  server and the database.
- Keep Better Auth's `secret` secret and stable (see Webhooks above).
- Decide who may call the server-only operations, and never expose them
  without your own authentication and authorization.
- Protect your logs: your hooks, handlers and the database driver can log
  data.
- Delete or limit backups and copies outside the database according to
  your retention periods.

## References to Better Auth users

Operators are people too: the CRM stores their user ids in these fields.
Deleting a Better Auth user clears every reference to it and deletes no CRM
data (`tests/integration/relationships.test.ts` › "deleting a Better Auth
user clears every CRM reference to it and deletes no CRM data").

| Field                                                   | On user delete                     | Declared in                        |
| ------------------------------------------------------- | ---------------------------------- | ---------------------------------- |
| `crmContact.linkedUserId`                               | set to `null`; the contact is kept | `src/modules/contacts/schema.ts`   |
| `crmContact.ownerUserId`                                | set to `null`                      | `src/modules/contacts/schema.ts`   |
| `crmCompany.ownerUserId`                                | set to `null`                      | `src/modules/companies/schema.ts`  |
| `crmDeal.ownerUserId`                                   | set to `null`                      | `src/modules/deals/schema.ts`      |
| `crmActivityRecord.ownerUserId`                         | set to `null`                      | `src/modules/activities/schema.ts` |
| `crmActivity.actorUserId`                               | set to `null`                      | `src/modules/activities/schema.ts` |
| `crmNote.authorUserId`                                  | set to `null`; the note is kept    | `src/modules/notes/schema.ts`      |
| `crmSegment.createdByUserId`                            | set to `null`                      | `src/modules/segments/schema.ts`   |
| `crmWebhook.createdByUserId`                            | set to `null`                      | `src/modules/webhooks/schema.ts`   |
| user ids inside timeline `properties` and stored events | **kept**                           | `src/core/activity-log.ts` (types) |

Each "set to `null`" is the field's declared
`references: { model: "user", onDelete: "set null" }`, applied by the CRM's
`user.delete.after` database hook once Better Auth has deleted the user
(`src/plugin.ts`).

The ids kept inside timeline `properties` and stored webhook events are
opaque, but they still refer to the person while you hold other data about
them. If you must remove them, the privacy guide has a recipe for the
timeline ([section 10](../guides/privacy.md#10-operators-who-are-also-data-subjects));
stored events go when you prune them. The data an
operator created (notes, records, timeline entries) stays when their user
is deleted; if a request concerns that operator, find it by their user id.

## Rate limiting

Every CRM HTTP request goes through Better Auth's handler, and therefore through
its rate limiter. Verified against Better Auth 1.7 and pinned by
`tests/integration/rate-limit.test.ts`:

- **On in production only, by default.** Better Auth enables the limiter
  when `NODE_ENV` is `production` (`rateLimit.enabled` overrides this).
  Default rule: 100 requests per 10 seconds.
- **Keyed by client IP and path.** Every CRM endpoint (`/crm/contact/list`,
  `/crm/deal/create`, …) has its own budget per client IP. Better Auth reads
  the IP from `x-forwarded-for` (a single address) unless you configure
  `advanced.ipAddress` (`ipAddressHeaders`, `trustedProxies`). Behind a proxy
  that sets neither, all clients share one bucket per path, and Better Auth
  logs a warning.
- **Server calls are not limited.** `auth.api.crm*()` called from your server
  code never passes the limiter. If you expose such calls through your own
  routes, rate-limit those routes yourself.
- **Better Auth 1.6** checks the limit when a request arrives but counts it
  when the response is sent, so requests in flight at the same time can
  together exceed a limit. From 1.7 the decision is atomic per request.
- **Storage.** The default `memory` store is per process. With several
  instances or serverless functions, use `rateLimit.storage: "database"` or
  `"secondary-storage"` so the limit is shared.

The CRM declares no `rateLimit` rules of its own. CRM callers are
authenticated and authorized by your policy. Every request does bounded work:
lists return at most 100 records, relationship lists with a policy constraint
read at most 1000 join rows, and deletes run one bulk statement per declared
reference. Workloads also differ widely: a CRM UI loading a dashboard issues
many reads per second from one office IP. A fixed CRM default would therefore
either be loose enough to be meaningless or throttle legitimate use. Tune CRM
routes in your Better Auth configuration instead:

```ts
betterAuth({
  rateLimit: {
    // enabled: true,        // also outside production
    // storage: "database",  // shared across instances
    customRules: {
      // The first matching key wins: put specific paths before "/crm/**".
      "/crm/contact/create": { window: 60, max: 30 },
      // `**` spans path segments; "/crm/*" would match only "/crm/<one segment>".
      "/crm/**": { window: 10, max: 200 },
    },
  },
  plugins: [
    crm({
      /* … */
    }),
  ],
});
```

A rule set to `false` exempts a path from rate limiting.

Please report vulnerabilities as described in [SECURITY.md](../../SECURITY.md).
