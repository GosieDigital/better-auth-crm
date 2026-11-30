import { betterAuth } from "better-auth";
import { afterEach, describe, expect, it } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_QUERY_LIMITS,
  type CrmAuthorize,
  type CrmQueryFilter,
  type CrmScopeOptions,
  crm,
} from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Query model (ADR 0033) through the real `crmQuery*` endpoints, on every
 * configured database and on the memory adapter.
 */

const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer", "churned"] },
    deal: { stages: ["open", { id: "won", outcome: "won" as const }] },
  },
} as const;

const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};

const typed = () =>
  betterAuth({
    plugins: [crm({ companies: true, deals: true, customAttributes: true, lifecycle })],
  });
type Auth = ReturnType<typeof typed>;

const limits = CRM_QUERY_LIMITS as { maxMatches: number };
const defaultMaxMatches = limits.maxMatches;
afterEach(() => {
  limits.maxMatches = defaultMaxMatches;
});

describe.each(getTestKinds())("query model on %s", (kind) => {
  async function setup(authorize: CrmAuthorize = () => true) {
    const world = await createCrmWorld<Auth>(
      kind,
      crm({ companies: true, deals: true, customAttributes: true, lifecycle, scope, authorize }),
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
    /** Names of the contacts a filter returns (all pages). */
    const contacts = async (filter?: CrmQueryFilter, h = headers) => {
      const names: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.crmQueryContacts({
          body: { filter, limit: 2, ...(cursor ? { cursor } : {}) },
          headers: h,
        });
        names.push(...page.items.map((c) => c.firstName ?? ""));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return names.sort();
    };
    return { ...world, api, owner, other, headers, inScope, contacts };
  }

  /** Five contacts with standard fields and attributes. */
  async function seed(t: Awaited<ReturnType<typeof setup>>) {
    const { api, headers } = t;
    await api.crmCreateAttribute({
      body: { entityType: "contact", key: "seats", label: "Seats", type: "number" },
      headers,
    });
    await api.crmCreateAttribute({
      body: { entityType: "contact", key: "vip", label: "VIP", type: "boolean" },
      headers,
    });
    await api.crmCreateAttribute({
      body: {
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "enum",
        options: ["free", "pro", "enterprise"],
      },
      headers,
    });
    await api.crmCreateAttribute({
      body: {
        entityType: "contact",
        key: "channels",
        label: "Channels",
        type: "multiEnum",
        options: ["email", "phone", "sms"],
      },
      headers,
    });
    await api.crmCreateAttribute({
      body: { entityType: "contact", key: "renewal", label: "Renewal", type: "date" },
      headers,
    });
    const create = (body: NonNullable<Parameters<typeof api.crmCreateContact>[0]>["body"]) =>
      api.crmCreateContact({ body, headers });
    await create({
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@acme.test",
      jobTitle: "Engineer",
      lifecycleStage: "customer",
      ownerUserId: t.owner.id,
      attributes: {
        seats: 50,
        vip: true,
        plan: "enterprise",
        channels: ["email", "sms"],
        renewal: new Date("2027-01-15T00:00:00Z"),
      },
    });
    await create({
      firstName: "Bob",
      email: "bob@beta.test",
      lifecycleStage: "lead",
      ownerUserId: t.other.id,
      attributes: { seats: 5, vip: false, plan: "free", channels: ["phone"] },
    });
    await create({
      firstName: "Cleo",
      lastName: "Patra",
      email: "cleo@acme.test",
      jobTitle: "CEO",
      lifecycleStage: "customer",
      ownerUserId: t.owner.id,
      attributes: { seats: 12, plan: "pro", renewal: new Date("2026-06-01T00:00:00Z") },
    });
    await create({ firstName: "Dan", lifecycleStage: "churned" });
    await create({
      firstName: "Eve",
      email: "eve@gamma.test",
      lifecycleStage: "lead",
      ownerUserId: t.other.id,
      attributes: { channels: ["email"] },
    });
  }

  describe("standard fields", () => {
    it("filters with every operator of string, id, enum and date fields", async () => {
      const t = await setup();
      await seed(t);
      const q = t.contacts;
      expect(await q()).toEqual(["Ada", "Bob", "Cleo", "Dan", "Eve"]);
      expect(await q({ field: "email", op: "eq", value: "ada@acme.test" })).toEqual(["Ada"]);
      expect(await q({ field: "email", op: "endsWith", value: "@acme.test" })).toEqual([
        "Ada",
        "Cleo",
      ]);
      expect(await q({ field: "email", op: "startsWith", value: "bob" })).toEqual(["Bob"]);
      expect(await q({ field: "jobTitle", op: "contains", value: "ngine" })).toEqual(["Ada"]);
      expect(await q({ field: "lifecycleStage", op: "in", value: ["lead", "churned"] })).toEqual([
        "Bob",
        "Dan",
        "Eve",
      ]);
      expect(await q({ field: "ownerUserId", op: "eq", value: t.owner.id })).toEqual([
        "Ada",
        "Cleo",
      ]);
      expect(await q({ field: "lastName", op: "isNotNull" })).toEqual(["Ada", "Cleo"]);
      expect(await q({ field: "email", op: "isNull" })).toEqual(["Dan"]);
      expect(await q({ field: "createdAt", op: "lt", value: new Date(0) })).toEqual([]);
      expect(
        await q({ field: "createdAt", op: "gte", value: new Date(Date.now() - 3_600_000) }),
      ).toHaveLength(5);
    });

    it("never matches a missing value with a comparison, including neq and notIn", async () => {
      const t = await setup();
      await seed(t);
      // Dan has no email: SQL semantics on every adapter.
      expect(await t.contacts({ field: "email", op: "neq", value: "ada@acme.test" })).toEqual([
        "Bob",
        "Cleo",
        "Eve",
      ]);
      expect(await t.contacts({ field: "email", op: "notIn", value: ["bob@beta.test"] })).toEqual([
        "Ada",
        "Cleo",
        "Eve",
      ]);
      // Include the missing ones explicitly.
      expect(
        await t.contacts({
          or: [
            { field: "email", op: "neq", value: "ada@acme.test" },
            { field: "email", op: "isNull" },
          ],
        }),
      ).toEqual(["Bob", "Cleo", "Dan", "Eve"]);
    });

    it("combines and/or groups", async () => {
      const t = await setup();
      await seed(t);
      expect(
        await t.contacts({
          and: [
            { field: "lifecycleStage", op: "eq", value: "customer" },
            {
              or: [
                { field: "jobTitle", op: "eq", value: "CEO" },
                { field: "email", op: "eq", value: "ada@acme.test" },
              ],
            },
          ],
        }),
      ).toEqual(["Ada", "Cleo"]);
      expect(
        await t.contacts({
          or: [
            { field: "lifecycleStage", op: "eq", value: "churned" },
            {
              and: [
                { field: "lifecycleStage", op: "eq", value: "lead" },
                { field: "email", op: "endsWith", value: "@gamma.test" },
              ],
            },
          ],
        }),
      ).toEqual(["Dan", "Eve"]);
    });

    it("filters deals by number, enum and pipeline fields and sorts by name", async () => {
      const t = await setup();
      const deal = (name: string, amount?: number) =>
        t.api.crmCreateDeal({
          body: { name, ...(amount !== undefined ? { amount } : {}) },
          headers: t.headers,
        });
      await deal("Charlie", 300);
      await deal("Alpha", 100);
      const won = await deal("Bravo", 200);
      await deal("Delta");
      await t.api.crmMoveDealStage({ body: { dealId: won.id, stage: "won" }, headers: t.headers });
      const names = async (body: NonNullable<Parameters<typeof t.api.crmQueryDeals>[0]>["body"]) =>
        (await t.api.crmQueryDeals({ body, headers: t.headers })).items.map((d) => d.name);
      expect(
        await names({
          filter: { field: "amount", op: "gte", value: 200 },
          sortBy: { field: "name", direction: "asc" },
        }),
      ).toEqual(["Bravo", "Charlie"]);
      expect(await names({ filter: { field: "status", op: "eq", value: "won" } })).toEqual([
        "Bravo",
      ]);
      expect(await names({ filter: { field: "amount", op: "lt", value: 250 } })).toHaveLength(2);
      expect(await names({ sortBy: { field: "name", direction: "desc" }, limit: 2 })).toEqual([
        "Delta",
        "Charlie",
      ]);
      // Pages continue in sort order.
      const first = await t.api.crmQueryDeals({
        body: { sortBy: { field: "name", direction: "asc" }, limit: 3 },
        headers: t.headers,
      });
      const second = await t.api.crmQueryDeals({
        body: {
          sortBy: { field: "name", direction: "asc" },
          limit: 3,
          cursor: first.nextCursor ?? "",
        },
        headers: t.headers,
      });
      expect([...first.items, ...second.items].map((d) => d.name)).toEqual([
        "Alpha",
        "Bravo",
        "Charlie",
        "Delta",
      ]);
    });
  });

  describe("custom attributes", () => {
    it("filters by attributes of every type, alone and with standard fields", async () => {
      const t = await setup();
      await seed(t);
      const q = t.contacts;
      expect(await q({ field: "attributes.seats", op: "gt", value: 10 })).toEqual(["Ada", "Cleo"]);
      expect(await q({ field: "attributes.vip", op: "eq", value: false })).toEqual(["Bob"]);
      expect(await q({ field: "attributes.plan", op: "in", value: ["pro", "free"] })).toEqual([
        "Bob",
        "Cleo",
      ]);
      expect(await q({ field: "attributes.channels", op: "in", value: ["email"] })).toEqual([
        "Ada",
        "Eve",
      ]);
      expect(
        await q({ field: "attributes.renewal", op: "lt", value: "2026-12-31T00:00:00Z" }),
      ).toEqual(["Cleo"]);
      expect(await q({ field: "attributes.plan", op: "neq", value: "pro" })).toEqual([
        "Ada",
        "Bob",
      ]);
      expect(await q({ field: "attributes.seats", op: "isNotNull" })).toEqual([
        "Ada",
        "Bob",
        "Cleo",
      ]);
      expect(await q({ field: "attributes.seats", op: "isNull" })).toEqual(["Dan", "Eve"]);
      expect(
        await q({
          and: [
            { field: "lifecycleStage", op: "eq", value: "customer" },
            { field: "attributes.seats", op: "lt", value: 20 },
          ],
        }),
      ).toEqual(["Cleo"]);
      expect(
        await q({
          or: [
            { field: "attributes.vip", op: "eq", value: true },
            { field: "email", op: "endsWith", value: "@gamma.test" },
          ],
        }),
      ).toEqual(["Ada", "Eve"]);
    });

    it("pages through a set narrowed by attributes, each record once", async () => {
      const t = await setup();
      await t.api.crmCreateAttribute({
        body: { entityType: "contact", key: "seats", label: "Seats", type: "number" },
        headers: t.headers,
      });
      for (let i = 0; i < 7; i += 1) {
        await t.api.crmCreateContact({
          body: { firstName: `C${i}`, attributes: { seats: i } },
          headers: t.headers,
        });
      }
      expect(await t.contacts({ field: "attributes.seats", op: "gte", value: 2 })).toEqual([
        "C2",
        "C3",
        "C4",
        "C5",
        "C6",
      ]);
    });
  });

  describe("validation", () => {
    it("rejects unknown fields, unsuitable operators and mistyped values", async () => {
      const t = await setup();
      await seed(t);
      const code = CRM_ERROR_CODES.INVALID_QUERY.code;
      const bad = async (filter: unknown) =>
        rejection(t.api.crmQueryContacts({ body: { filter } as never, headers: t.headers }));
      const invalid = { status: "BAD_REQUEST", code };
      expect(await bad({ field: "scopeId", op: "eq", value: "b" })).toEqual(invalid);
      expect(await bad({ field: "password", op: "eq", value: "x" })).toEqual(invalid);
      expect(await bad({ field: "attributes.unknown", op: "eq", value: "x" })).toEqual(invalid);
      expect(await bad({ field: "email", op: "gt", value: "a" })).toEqual(invalid);
      expect(await bad({ field: "attributes.channels", op: "eq", value: "email" })).toEqual(
        invalid,
      );
      expect(await bad({ field: "lifecycleStage", op: "eq", value: "prospect" })).toEqual(invalid);
      expect(await bad({ field: "attributes.seats", op: "gt", value: "5" })).toEqual(invalid);
      expect(await bad({ field: "createdAt", op: "lt", value: "yesterday" })).toEqual(invalid);
      expect(await bad({ field: "email", op: "in", value: [] })).toEqual(invalid);
      expect(await bad({ field: "email", op: "in", value: "a@b.c" })).toEqual(invalid);
      expect(await bad({ field: "email", op: "isNull", value: "x" })).toEqual(invalid);
      // SQL LIKE wildcards are not portable: rejected.
      expect(await bad({ field: "email", op: "contains", value: "%" })).toEqual(invalid);
      expect(await bad({ field: "email", op: "startsWith", value: "a_b" })).toEqual(invalid);
      // isNull on an attribute needs a complement: top level only.
      expect(
        await bad({
          or: [
            { field: "attributes.seats", op: "isNull" },
            { field: "firstName", op: "eq", value: "Ada" },
          ],
        }),
      ).toEqual(invalid);
      // Too many conditions.
      expect(
        await bad({
          and: Array.from({ length: CRM_QUERY_LIMITS.maxConditions + 1 }, () => ({
            field: "firstName",
            op: "eq",
            value: "x",
          })),
        }),
      ).toMatchObject({ status: "BAD_REQUEST" });
    });

    it("rejects unsupported shapes at the boundary: NOT, extra keys, deep nesting", async () => {
      const t = await setup();
      const status = async (filter: unknown) =>
        (await rejection(t.api.crmQueryContacts({ body: { filter } as never, headers: t.headers })))
          .status;
      expect(await status({ not: { field: "firstName", op: "eq", value: "x" } })).toBe(
        "BAD_REQUEST",
      );
      expect(await status({ field: "firstName", op: "eq", value: "x", connector: "OR" })).toBe(
        "BAD_REQUEST",
      );
      expect(await status({ field: "firstName", op: "like", value: "x" })).toBe("BAD_REQUEST");
      let deep: unknown = { field: "firstName", op: "eq", value: "x" };
      for (let i = 0; i < CRM_QUERY_LIMITS.maxDepth; i += 1) deep = { and: [deep] };
      expect(await status(deep)).toBe("BAD_REQUEST");
      expect(
        (
          await rejection(
            t.api.crmQueryContacts({
              body: { sortBy: { field: "email" } },
              headers: t.headers,
            }),
          )
        ).code,
      ).toBe(CRM_ERROR_CODES.INVALID_QUERY.code);
    });
  });

  describe("authorization and isolation", () => {
    it("needs <entity>:list, applies its constraint and every record's read check", async () => {
      // Members list and read only their own contacts.
      const t = await setup(({ action, session, entity }) => {
        if (action === "contact:list") return { where: { ownerUserId: session.user.id } };
        if (action === "contact:read") return entity?.ownerUserId === session.user.id;
        return action !== "deal:list";
      });
      await seed(t);
      // The filter cannot widen the constraint.
      expect(await t.contacts({ field: "ownerUserId", op: "eq", value: t.other.id })).toEqual([]);
      expect(
        await t.contacts({
          or: [
            { field: "ownerUserId", op: "eq", value: t.other.id },
            { field: "attributes.channels", op: "in", value: ["email"] },
          ],
        }),
      ).toEqual(["Ada"]);
      expect(await t.contacts()).toEqual(["Ada", "Cleo"]);
      expect(await rejection(t.api.crmQueryDeals({ body: {}, headers: t.headers }))).toEqual({
        status: "FORBIDDEN",
        code: CRM_ERROR_CODES.FORBIDDEN.code,
      });
    });

    it("never returns or counts records of another scope", async () => {
      const t = await setup();
      await seed(t);
      const b = t.inScope("b");
      await t.api.crmCreateAttribute({
        body: { entityType: "contact", key: "seats", label: "Seats", type: "number" },
        headers: b,
      });
      await t.api.crmCreateContact({
        body: { firstName: "Bea", email: "ada@acme.test", attributes: { seats: 99 } },
        headers: b,
      });
      expect(await t.contacts({ field: "email", op: "eq", value: "ada@acme.test" })).toEqual([
        "Ada",
      ]);
      expect(await t.contacts({ field: "attributes.seats", op: "gt", value: 10 })).toEqual([
        "Ada",
        "Cleo",
      ]);
      expect(await t.contacts({ field: "attributes.seats", op: "gt", value: 10 }, b)).toEqual([
        "Bea",
      ]);
      // Scope A's attribute keys do not exist in scope B and vice versa.
      expect(
        (
          await rejection(
            t.api.crmQueryContacts({
              body: { filter: { field: "attributes.plan", op: "eq", value: "pro" } },
              headers: b,
            }),
          )
        ).code,
      ).toBe(CRM_ERROR_CODES.INVALID_QUERY.code);
    });

    it("bounds evaluated sets, without counting records the caller may not list", async () => {
      limits.maxMatches = 3;
      const t = await setup(({ action, session, entity }) => {
        if (session.user.id !== t.owner.id) return true; // "other" sees everything
        if (action === "contact:list") return { where: { ownerUserId: session.user.id } };
        if (action === "contact:read") return entity?.ownerUserId === session.user.id;
        return true;
      });
      await t.api.crmCreateAttribute({
        body: { entityType: "contact", key: "vip", label: "VIP", type: "boolean" },
        headers: t.other.headers,
      });
      for (let i = 0; i < 4; i += 1) {
        await t.api.crmCreateContact({
          body: { firstName: `Hidden${i}`, attributes: { vip: true } },
          headers: t.other.headers,
        });
      }
      await t.api.crmCreateContact({
        body: { firstName: "Mine", ownerUserId: t.owner.id, attributes: { vip: true } },
        headers: t.other.headers,
      });
      const vip: CrmQueryFilter = { field: "attributes.vip", op: "eq", value: true };
      // Five matches exceed the bound for a caller who may list them all…
      expect(
        await rejection(
          t.api.crmQueryContacts({ body: { filter: vip }, headers: t.other.headers }),
        ),
      ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.QUERY_TOO_BROAD.code });
      // …but the restricted caller's set is confined to their own records first.
      expect(await t.contacts(vip)).toEqual(["Mine"]);
    });
  });

  it("works over HTTP with JSON bodies and ISO date strings", async () => {
    const t = await setup();
    await seed(t);
    const response = await t.auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/query", {
        method: "POST",
        headers: { ...Object.fromEntries(t.headers), "content-type": "application/json" },
        body: JSON.stringify({
          filter: {
            and: [
              { field: "attributes.renewal", op: "gt", value: "2026-12-31T00:00:00+00:00" },
              { field: "createdAt", op: "lte", value: new Date(Date.now() + 60_000).toISOString() },
            ],
          },
        }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: { firstName: string }[] };
    expect(body.items.map((c) => c.firstName)).toEqual(["Ada"]);
  });
});
