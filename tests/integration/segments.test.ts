import { betterAuth } from "better-auth";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_MODELS,
  CRM_SEGMENT_LIMITS,
  type CrmAuthorize,
  type CrmScopeOptions,
  crm,
} from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Segments (ADR 0033): saved query-model filters, evaluated on read, through
 * the real endpoints on every configured database and the memory adapter.
 */

const lifecycle = { models: { contact: { stages: ["lead", "customer"] } } } as const;

const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};

const typed = () =>
  betterAuth({
    plugins: [crm({ companies: true, customAttributes: true, segments: true, lifecycle })],
  });
type Auth = ReturnType<typeof typed>;

const limits = CRM_SEGMENT_LIMITS as { maxSegments: number };
const defaultMax = limits.maxSegments;
afterEach(() => {
  limits.maxSegments = defaultMax;
});

describe.each(getTestKinds())("segments on %s", (kind) => {
  async function setup(authorize: CrmAuthorize = () => true) {
    const events = {
      "segment.created": vi.fn(),
      "segment.updated": vi.fn(),
      "segment.deleted": vi.fn(),
    };
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        companies: true,
        customAttributes: true,
        segments: true,
        lifecycle,
        scope,
        authorize,
        events,
      }),
    );
    const owner = await world.signUp("owner@example.com");
    const other = await world.signUp("other@example.com");
    const api = world.auth.api;
    const headers = owner.headers;
    const inScope = (id: string) => {
      const h = new Headers(headers);
      h.set("x-scope", id);
      return h;
    };
    await api.crmCreateAttribute({
      body: {
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "enum",
        options: ["free", "pro", "legacy"],
      },
      headers,
    });
    const contact = (firstName: string, extra: Record<string, unknown> = {}) =>
      api.crmCreateContact({ body: { firstName, ...extra } as never, headers });
    const members = async (segmentId: string, h = headers) =>
      (await api.crmListSegmentMembers({ body: { segmentId }, headers: h })).items
        .map((c) => (c as { firstName?: string | null }).firstName ?? "")
        .sort();
    return { ...world, api, owner, other, headers, inScope, contact, members, events };
  }

  it("creates, reads, lists, updates and deletes segments", async () => {
    const t = await setup();
    const segment = await t.api.crmCreateSegment({
      body: {
        entityType: "contact",
        name: "Paying customers",
        description: "Customers on a paid plan",
        filter: {
          and: [
            { field: "lifecycleStage", op: "eq", value: "customer" },
            { field: "attributes.plan", op: "in", value: ["pro"] },
          ],
        },
      },
      headers: t.headers,
    });
    expect(segment).toMatchObject({
      entityType: "contact",
      name: "Paying customers",
      scopeId: "a",
      createdByUserId: t.owner.id,
      filter: { and: [{ field: "lifecycleStage" }, { field: "attributes.plan" }] },
    });
    expect(t.events["segment.created"]).toHaveBeenCalledOnce();
    await expect(
      t.api.crmGetSegment({ query: { segmentId: segment.id }, headers: t.headers }),
    ).resolves.toMatchObject({ id: segment.id, filter: segment.filter });
    await t.api.crmCreateSegment({
      body: {
        entityType: "company",
        name: "Big",
        filter: { field: "name", op: "startsWith", value: "A" },
      },
      headers: t.headers,
    });
    const contactsOnly = await t.api.crmListSegments({
      query: { entityType: "contact" },
      headers: t.headers,
    });
    expect(contactsOnly.items.map((s) => s.name)).toEqual(["Paying customers"]);

    const updated = await t.api.crmUpdateSegment({
      body: {
        segmentId: segment.id,
        name: "Pro customers",
        description: null,
        // Not part of the update schema: stripped, entityType never changes.
        ...({ entityType: "company" } as object),
      },
      headers: t.headers,
    });
    expect(updated).toMatchObject({
      name: "Pro customers",
      description: null,
      entityType: "contact",
    });
    expect(t.events["segment.updated"]).toHaveBeenCalledWith(
      expect.objectContaining({ changes: ["name", "description"] }),
      expect.objectContaining({ event: "segment.updated" }),
    );

    await t.api.crmDeleteSegment({ body: { segmentId: segment.id }, headers: t.headers });
    expect(
      await rejection(
        t.api.crmGetSegment({ query: { segmentId: segment.id }, headers: t.headers }),
      ),
    ).toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.SEGMENT_NOT_FOUND.code });
    // Deleting a segment never touches records.
    await expect(t.db.count({ model: CRM_MODELS.contact })).resolves.toBe(0);
  });

  it("validates the filter when it is saved", async () => {
    const t = await setup();
    const invalid = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_QUERY.code };
    for (const filter of [
      { field: "attributes.unknown", op: "eq", value: "x" },
      { field: "lifecycleStage", op: "eq", value: "prospect" },
      { field: "name", op: "eq", value: "x" }, // a company field, not a contact field
    ]) {
      expect(
        await rejection(
          t.api.crmCreateSegment({
            body: { entityType: "contact", name: "S", filter } as never,
            headers: t.headers,
          }),
        ),
      ).toEqual(invalid);
    }
    const segment = await t.api.crmCreateSegment({
      body: { entityType: "contact", name: "S", filter: { field: "email", op: "isNull" } },
      headers: t.headers,
    });
    expect(
      await rejection(
        t.api.crmUpdateSegment({
          body: {
            segmentId: segment.id,
            filter: { field: "attributes.plan", op: "eq", value: "gold" },
          },
          headers: t.headers,
        }),
      ),
    ).toEqual(invalid);
    // Shape errors never reach the service (e.g. `not`).
    expect(
      (
        await rejection(
          t.api.crmCreateSegment({
            body: {
              entityType: "contact",
              name: "S",
              filter: { not: { field: "email", op: "isNull" } },
            } as never,
            headers: t.headers,
          }),
        )
      ).status,
    ).toBe("BAD_REQUEST");
  });

  it("evaluates members on every read, with standard fields and attributes", async () => {
    const t = await setup();
    await t.contact("Ada", { lifecycleStage: "customer", attributes: { plan: "pro" } });
    const bob = await t.contact("Bob", { lifecycleStage: "lead", attributes: { plan: "pro" } });
    await t.contact("Cleo", { lifecycleStage: "customer", attributes: { plan: "free" } });
    const segment = await t.api.crmCreateSegment({
      body: {
        entityType: "contact",
        name: "Pro customers",
        filter: {
          and: [
            { field: "lifecycleStage", op: "eq", value: "customer" },
            { field: "attributes.plan", op: "eq", value: "pro" },
          ],
        },
      },
      headers: t.headers,
    });
    expect(await t.members(segment.id)).toEqual(["Ada"]);
    const page = await t.api.crmListSegmentMembers({
      body: { segmentId: segment.id },
      headers: t.headers,
    });
    expect(page.entityType).toBe("contact");
    expect(page.items[0]).toMatchObject({ firstName: "Ada", attributes: { plan: "pro" } });

    // Membership follows the records: no cache.
    await t.api.crmUpdateContact({
      body: { contactId: bob.id, lifecycleStage: "customer" },
      headers: t.headers,
    });
    expect(await t.members(segment.id)).toEqual(["Ada", "Bob"]);

    // Sorting and paging like a query.
    const first = await t.api.crmListSegmentMembers({
      body: { segmentId: segment.id, limit: 1, sortBy: { field: "createdAt", direction: "asc" } },
      headers: t.headers,
    });
    expect(first.items.map((c) => (c as { firstName: string }).firstName)).toEqual(["Ada"]);
    const second = await t.api.crmListSegmentMembers({
      body: {
        segmentId: segment.id,
        limit: 1,
        sortBy: { field: "createdAt", direction: "asc" },
        cursor: first.nextCursor ?? "",
      },
      headers: t.headers,
    });
    expect(second.items.map((c) => (c as { firstName: string }).firstName)).toEqual(["Bob"]);
    // An invalid sort is the caller's error (400), not a stale segment.
    expect(
      await rejection(
        t.api.crmListSegmentMembers({
          body: { segmentId: segment.id, sortBy: { field: "email" } },
          headers: t.headers,
        }),
      ),
    ).toMatchObject({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_QUERY.code });
  });

  it("reports a segment whose attribute was deleted as stale instead of widening it", async () => {
    const t = await setup();
    await t.contact("Ada", { attributes: { plan: "pro" } });
    await t.contact("Bob");
    const segment = await t.api.crmCreateSegment({
      body: {
        entityType: "contact",
        name: "Pro",
        filter: { field: "attributes.plan", op: "eq", value: "pro" },
      },
      headers: t.headers,
    });
    expect(await t.members(segment.id)).toEqual(["Ada"]);
    const plan = (
      await t.api.crmListAttributes({ query: { entityType: "contact" }, headers: t.headers })
    ).items[0];
    if (!plan) throw new Error("missing attribute");
    await t.api.crmDeleteAttribute({ body: { attributeId: plan.id }, headers: t.headers });
    expect(
      await rejection(
        t.api.crmListSegmentMembers({ body: { segmentId: segment.id }, headers: t.headers }),
      ),
    ).toEqual({ status: "CONFLICT", code: CRM_ERROR_CODES.SEGMENT_INVALID.code });
    // Fixing the filter makes it usable again.
    await t.api.crmUpdateSegment({
      body: { segmentId: segment.id, filter: { field: "firstName", op: "eq", value: "Bob" } },
      headers: t.headers,
    });
    expect(await t.members(segment.id)).toEqual(["Bob"]);
  });

  it("never shows members the reader could not list: segment:read plus the list's rules", async () => {
    // Members list and read only their own contacts; segments are shared.
    // "other" may read segments but not list contacts.
    const users = { other: "" };
    const t = await setup(({ action, session, entity }) => {
      if (session.user.id === users.other) return action !== "contact:list";
      if (action === "contact:list") return { where: { ownerUserId: session.user.id } };
      if (action === "contact:read") return entity?.ownerUserId === session.user.id;
      return true;
    });
    users.other = t.other.id;
    await t.contact("Mine", { ownerUserId: t.owner.id, attributes: { plan: "pro" } });
    await t.contact("Theirs", { ownerUserId: t.other.id, attributes: { plan: "pro" } });
    const segment = await t.api.crmCreateSegment({
      body: {
        entityType: "contact",
        name: "Pro",
        filter: { field: "attributes.plan", op: "eq", value: "pro" },
      },
      headers: t.headers,
    });
    // The constraint applies to members; the segment cannot widen it.
    expect(await t.members(segment.id)).toEqual(["Mine"]);
    // segment:read alone is not enough: the record type's list is needed.
    expect(
      await rejection(
        t.api.crmListSegmentMembers({
          body: { segmentId: segment.id },
          headers: t.other.headers,
        }),
      ),
    ).toEqual({ status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code });
  });

  it("needs segment:read, concealing segments the policy hides", async () => {
    const t = await setup(({ action }) => action !== "segment:read");
    const segment = await t.api.crmCreateSegment({
      body: { entityType: "contact", name: "S", filter: { field: "email", op: "isNull" } },
      headers: t.headers,
    });
    const hidden = { status: "NOT_FOUND", code: CRM_ERROR_CODES.SEGMENT_NOT_FOUND.code };
    expect(
      await rejection(
        t.api.crmGetSegment({ query: { segmentId: segment.id }, headers: t.headers }),
      ),
    ).toEqual(hidden);
    expect(
      await rejection(
        t.api.crmListSegmentMembers({ body: { segmentId: segment.id }, headers: t.headers }),
      ),
    ).toEqual(hidden);
  });

  it("isolates segments per scope", async () => {
    const t = await setup();
    const segment = await t.api.crmCreateSegment({
      body: { entityType: "contact", name: "S", filter: { field: "email", op: "isNull" } },
      headers: t.headers,
    });
    const b = t.inScope("b");
    const hidden = { status: "NOT_FOUND", code: CRM_ERROR_CODES.SEGMENT_NOT_FOUND.code };
    expect(
      await rejection(t.api.crmGetSegment({ query: { segmentId: segment.id }, headers: b })),
    ).toEqual(hidden);
    expect(
      await rejection(t.api.crmListSegmentMembers({ body: { segmentId: segment.id }, headers: b })),
    ).toEqual(hidden);
    expect(
      await rejection(t.api.crmDeleteSegment({ body: { segmentId: segment.id }, headers: b })),
    ).toEqual(hidden);
    await expect(t.api.crmListSegments({ query: {}, headers: b })).resolves.toMatchObject({
      items: [],
    });
    // Scope A's attribute keys cannot be saved in scope B.
    expect(
      await rejection(
        t.api.crmCreateSegment({
          body: {
            entityType: "contact",
            name: "S",
            filter: { field: "attributes.plan", op: "eq", value: "pro" },
          },
          headers: b,
        }),
      ),
    ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_QUERY.code });
  });

  it("limits the number of segments per scope", async () => {
    limits.maxSegments = 2;
    const t = await setup();
    const create = (h = t.headers) =>
      t.api.crmCreateSegment({
        body: { entityType: "contact", name: "S", filter: { field: "email", op: "isNull" } },
        headers: h,
      });
    await create();
    await create();
    expect(await rejection(create())).toEqual({
      status: "BAD_REQUEST",
      code: CRM_ERROR_CODES.SEGMENT_LIMIT_REACHED.code,
    });
    await create(t.inScope("b")); // per scope
  });

  it("keeps a segment when its creator is deleted, clearing the attribution", async () => {
    const t = await setup();
    const segment = await t.api.crmCreateSegment({
      body: { entityType: "contact", name: "S", filter: { field: "email", op: "isNull" } },
      headers: t.other.headers,
    });
    expect(segment.createdByUserId).toBe(t.other.id);
    await t.deleteUser(t.other.id);
    await expect(
      t.api.crmGetSegment({ query: { segmentId: segment.id }, headers: t.headers }),
    ).resolves.toMatchObject({ createdByUserId: null });
  });
});

describe("segments configuration", () => {
  it("only accepts record types whose module is enabled", async () => {
    const world = await createCrmWorld<Auth>(
      "memory",
      crm({ segments: true, authorize: () => true }),
    );
    const { headers } = await world.signUp("ops@example.com");
    expect(
      await rejection(
        world.auth.api.crmCreateSegment({
          body: { entityType: "company", name: "S", filter: { field: "name", op: "isNull" } },
          headers,
        }),
      ),
    ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_SEGMENT.code });
  });
});
