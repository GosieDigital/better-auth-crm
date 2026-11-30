# Segments

> **Status:** ✅ Implemented in 0.1.2 (`segments: true`). Design:
> [ADR 0033](../adr/0033-custom-attributes-query-model-and-segments.md).

A segment is a **named, saved filter** over contacts, companies or deals, in
the [query model](query.md)'s language: "Pro customers", "Leads without an
owner", "Deals closing this quarter". Its members are computed whenever they
are read, so they always reflect the current records, attribute values and
authorization policy. Nothing is cached, so nothing has to be invalidated.

```ts
crm({ customAttributes: true, segments: true, authorize });
```

Run Better Auth's migration once after enabling it: it adds `crmSegment`.

```ts
const pro = await authClient.crm.segment.create({
  entityType: "contact", // "contact" | "company" | "deal"
  name: "Pro customers",
  filter: {
    and: [
      { field: "lifecycleStage", op: "eq", value: "customer" },
      { field: "attributes.plan", op: "eq", value: "pro" },
    ],
  },
});

const page = await authClient.crm.segment.members({ segmentId: pro.id, limit: 50 });
// { entityType: "contact", items: CrmContact[], nextCursor }
```

| Endpoint                | Path                        | Input                                             |
| ----------------------- | --------------------------- | ------------------------------------------------- |
| `crmCreateSegment`      | `POST /crm/segment/create`  | `{ entityType, name, description?, filter }`      |
| `crmGetSegment`         | `GET /crm/segment/get`      | `{ segmentId }`                                   |
| `crmListSegments`       | `GET /crm/segment/list`     | `{ entityType?, limit?, cursor? }` (oldest first) |
| `crmUpdateSegment`      | `POST /crm/segment/update`  | `{ segmentId, name?, description?, filter? }`     |
| `crmDeleteSegment`      | `POST /crm/segment/delete`  | `{ segmentId }`; the records are untouched        |
| `crmListSegmentMembers` | `POST /crm/segment/members` | `{ segmentId, sortBy?, limit?, cursor? }`         |

- `entityType` never changes. A segment's filter can only use that record
  type's fields and custom attributes.
- The filter is validated when it is saved (`400 INVALID_QUERY`, with the
  same rules as a query) and again whenever members are read.
- Limits (`CRM_SEGMENT_LIMITS`): 200 segments per scope, names up to 200
  characters, descriptions up to 2,000.
- Members are paged and sorted exactly like `crmQuery*`, with the same
  `QUERY_TOO_BROAD` bound for conditions that are evaluated to id sets.

## When the schema changes

A segment that uses a custom attribute keeps referring to it by key. If the
attribute is deleted, or an option the filter names no longer exists, the
stored filter no longer validates. Reading its members then answers
`409 SEGMENT_INVALID`; update the filter to fix it. The CRM never evaluates
a stale filter without the condition it can no longer check, because that
would silently widen the segment. Changing a lifecycle so that a stage
disappears has the same effect.

Stored filters carry a format version (`{ version: 1, filter }`), so a later
grammar change can migrate them instead of misreading them.

## Authorization

| Action                                      | Needs                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Create, get, list, update, delete a segment | `segment:create` / `read` / `list` / `update` / `delete`                                                                                         |
| Read members                                | `segment:read` on the segment **and** what the record type's list needs: `<entity>:list` (its constraint applies) and `<entity>:read` per record |

**A segment never widens access.** Two people reading the same segment can
see different members: each sees only the records their own list constraint
and read rules allow. `segment:read` alone does not reveal any member.

- Hidden, missing and other-scope segments are all `404 SEGMENT_NOT_FOUND`.
- List constraints for `segment:list` can use `id`, `entityType` and
  `createdByUserId`.
- Before the stored filter is resolved, the record type's list is
  authorized. A caller who may not list the records learns nothing about
  whether the segment is stale.
- A segment's **definition** (its filter) is visible to whoever has
  `segment:read`. A filter can name attribute values ("plan = enterprise"),
  so treat `segment:read` accordingly.
- `createdByUserId` records the creator (attribution, `set null` when that
  user is deleted). It is not an ownership check; a policy may use it.

## Performance

Members are one [query](query.md#how-a-query-runs) per page: no full-table
scan for top-level AND conditions on standard fields, and one indexed query
per attribute condition or `or` member. Reading members of a segment over a
large scope costs the same as running its filter with `crmQuery*`. Tune
`/crm/segment/members` with Better Auth's rate-limit `customRules` like the
query endpoints ([security.md](security.md)).

## Tests

`tests/integration/segments.test.ts` runs on every configured database and
the memory adapter: CRUD, validation on save, live membership, stale
filters, authorization layering, scope isolation, limits and the creator's
deletion.
