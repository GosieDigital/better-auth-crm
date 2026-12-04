import { betterAuth } from "better-auth";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ACTIVITY_TYPES,
  CRM_ATTRIBUTE_LIMITS,
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CreateAttributeInput,
  type CrmAuthorize,
  type CrmScopeOptions,
  crm,
} from "../../src";
import { betterAuthCapabilities } from "../helpers/better-auth-version";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Custom attributes (ADR 0033) through the real endpoints, on every
 * configured database and on the memory adapter (no foreign keys).
 */

const lifecycle = {
  models: { deal: { stages: ["open", { id: "won", outcome: "won" as const }] } },
} as const;

/** Header-selected scope (trusted here; access.test.ts covers verification). */
const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};

const typed = () =>
  betterAuth({
    plugins: [
      crm({
        companies: true,
        deals: true,
        activities: true,
        customAttributes: true,
        lifecycle,
      }),
    ],
  });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("custom attributes on %s", (kind) => {
  async function setup(authorize: CrmAuthorize = () => true) {
    const events = {
      "contact.updated": vi.fn(),
      "attribute.created": vi.fn(),
      "attribute.deleted": vi.fn(),
    };
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        companies: true,
        deals: true,
        activities: true,
        customAttributes: true,
        lifecycle,
        scope,
        authorize,
        events,
      }),
    );
    const user = await world.signUp("ops@example.com");
    const headers = user.headers;
    const inScope = (id: string) => {
      const h = new Headers(headers);
      h.set("x-scope", id);
      return h;
    };
    const api = world.auth.api;
    const define = (body: CreateAttributeInput, h = headers) =>
      api.crmCreateAttribute({ body, headers: h });
    const values = (filter: { field: string; value: string }[] = []) =>
      world.db.findMany<Record<string, unknown>>({
        model: CRM_MODELS.attributeValue,
        where: filter,
        limit: 1000,
      });
    return { ...world, api, user, headers, inScope, define, values, events };
  }

  /** One attribute of every type on contacts. */
  async function defineAll(t: Awaited<ReturnType<typeof setup>>) {
    await t.define({ entityType: "contact", key: "nickname", label: "Nickname", type: "string" });
    await t.define({ entityType: "contact", key: "seats", label: "Seats", type: "number" });
    await t.define({ entityType: "contact", key: "vip", label: "VIP", type: "boolean" });
    await t.define({ entityType: "contact", key: "renewal", label: "Renewal", type: "date" });
    await t.define({
      entityType: "contact",
      key: "plan",
      label: "Plan",
      type: "enum",
      options: ["free", "pro", "enterprise"],
    });
    await t.define({
      entityType: "contact",
      key: "channels",
      label: "Channels",
      type: "multiEnum",
      options: ["email", "phone", "sms"],
    });
  }

  describe("definitions", () => {
    it("creates, reads, lists, updates and deletes definitions", async () => {
      const t = await setup();
      const plan = await t.define({
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "enum",
        options: ["free", "pro"],
      });
      expect(plan).toMatchObject({
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "enum",
        options: ["free", "pro"],
        scopeId: "a",
      });
      expect(t.events["attribute.created"]).toHaveBeenCalledOnce();
      await t.define({ entityType: "company", key: "tier", label: "Tier", type: "number" });

      await expect(
        t.api.crmGetAttribute({ query: { attributeId: plan.id }, headers: t.headers }),
      ).resolves.toMatchObject({ id: plan.id, options: ["free", "pro"] });
      const all = await t.api.crmListAttributes({ query: {}, headers: t.headers });
      expect(all.items.map((a) => a.key)).toEqual(["plan", "tier"]);
      const contacts = await t.api.crmListAttributes({
        query: { entityType: "contact" },
        headers: t.headers,
      });
      expect(contacts.items.map((a) => a.key)).toEqual(["plan"]);

      const renamed = await t.api.crmUpdateAttribute({
        body: { attributeId: plan.id, label: "Plan tier", options: ["free", "pro", "team"] },
        headers: t.headers,
      });
      expect(renamed).toMatchObject({ label: "Plan tier", options: ["free", "pro", "team"] });

      await t.api.crmDeleteAttribute({ body: { attributeId: plan.id }, headers: t.headers });
      expect(t.events["attribute.deleted"]).toHaveBeenCalledWith(
        {
          attributeId: plan.id,
          scopeId: "a",
        },
        expect.objectContaining({ event: "attribute.deleted" }),
      );
      expect(
        await rejection(
          t.api.crmGetAttribute({ query: { attributeId: plan.id }, headers: t.headers }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.ATTRIBUTE_NOT_FOUND.code });
    });

    it("validates keys, types and options", async () => {
      const t = await setup();
      for (const key of ["Plan", "1plan", "plan-tier", "", "a".repeat(64)]) {
        expect(
          (await rejection(t.define({ entityType: "contact", key, label: "X", type: "string" })))
            .status,
        ).toBe("BAD_REQUEST");
      }
      const optionsError = { status: "BAD_REQUEST", code: "ATTRIBUTE_OPTIONS_INVALID" };
      expect(
        await rejection(t.define({ entityType: "contact", key: "a", label: "A", type: "enum" })),
      ).toEqual(optionsError);
      expect(
        await rejection(
          t.define({ entityType: "contact", key: "b", label: "B", type: "string", options: ["x"] }),
        ),
      ).toEqual(optionsError);
      expect(
        (
          await rejection(
            t.define({
              entityType: "contact",
              key: "c",
              label: "C",
              type: "enum",
              options: ["x", "x"],
            }),
          )
        ).status,
      ).toBe("BAD_REQUEST");
      expect(
        (
          await rejection(
            t.define({
              entityType: "contact",
              key: "d",
              label: "D",
              type: "enum",
              options: Array.from(
                { length: CRM_ATTRIBUTE_LIMITS.maxOptions + 1 },
                (_, i) => `o${i}`,
              ),
            }),
          )
        ).status,
      ).toBe("BAD_REQUEST");
      expect(
        (
          await rejection(
            t.define({
              entityType: "contact",
              key: "e",
              label: "E",
              // @ts-expect-error unsupported type
              type: "json",
            }),
          )
        ).status,
      ).toBe("BAD_REQUEST");
    });

    it("keeps keys unique per scope and record type, never across them", async () => {
      const t = await setup();
      await t.define({ entityType: "contact", key: "plan", label: "Plan", type: "string" });
      expect(
        await rejection(
          t.define({ entityType: "contact", key: "plan", label: "Again", type: "number" }),
        ),
      ).toEqual({ status: "CONFLICT", code: CRM_ERROR_CODES.DUPLICATE_ATTRIBUTE.code });
      // Same key on another record type, or in another scope: allowed.
      await t.define({ entityType: "company", key: "plan", label: "Plan", type: "string" });
      await t.define(
        { entityType: "contact", key: "plan", label: "Plan", type: "string" },
        t.inScope("b"),
      );
    });

    it("never changes key, record type or type; options only for enums", async () => {
      const t = await setup();
      const seats = await t.define({
        entityType: "contact",
        key: "seats",
        label: "Seats",
        type: "number",
      });
      const updated = await t.api.crmUpdateAttribute({
        body: {
          attributeId: seats.id,
          label: "Licensed seats",
          // Not part of the update schema: stripped.
          ...({ key: "renamed", type: "string", entityType: "company", scopeId: "b" } as object),
        },
        headers: t.headers,
      });
      expect(updated).toMatchObject({
        key: "seats",
        type: "number",
        entityType: "contact",
        scopeId: "a",
        label: "Licensed seats",
      });
      expect(
        await rejection(
          t.api.crmUpdateAttribute({
            body: { attributeId: seats.id, options: ["1"] },
            headers: t.headers,
          }),
        ),
      ).toEqual({ status: "BAD_REQUEST", code: "ATTRIBUTE_OPTIONS_INVALID" });
    });

    it("refuses to remove an option that a value still uses", async () => {
      const t = await setup();
      const plan = await t.define({
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "enum",
        options: ["free", "pro", "legacy"],
      });
      await t.api.crmCreateContact({
        body: { firstName: "Ada", attributes: { plan: "pro" } },
        headers: t.headers,
      });
      expect(
        await rejection(
          t.api.crmUpdateAttribute({
            body: { attributeId: plan.id, options: ["free", "legacy"] },
            headers: t.headers,
          }),
        ),
      ).toEqual({ status: "CONFLICT", code: CRM_ERROR_CODES.ATTRIBUTE_OPTION_IN_USE.code });
      // An unused option can go.
      await expect(
        t.api.crmUpdateAttribute({
          body: { attributeId: plan.id, options: ["free", "pro"] },
          headers: t.headers,
        }),
      ).resolves.toMatchObject({ options: ["free", "pro"] });
    });

    it("limits the number of definitions per record type", async () => {
      const t = await setup();
      for (let i = 0; i < CRM_ATTRIBUTE_LIMITS.maxDefinitions; i += 1) {
        await t.define({ entityType: "deal", key: `f${i}`, label: `F${i}`, type: "boolean" });
      }
      expect(
        await rejection(t.define({ entityType: "deal", key: "over", label: "O", type: "boolean" })),
      ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.ATTRIBUTE_LIMIT_REACHED.code });
      // Other record types have their own budget.
      await t.define({ entityType: "contact", key: "f0", label: "F0", type: "boolean" });
    });
  });

  describe("values", () => {
    it("stores, returns, updates and clears values of every type", async () => {
      const t = await setup();
      await defineAll(t);
      const renewal = new Date("2027-03-31T00:00:00.000Z");
      const contact = await t.api.crmCreateContact({
        body: {
          firstName: "Ada",
          attributes: {
            nickname: "ada",
            seats: 25,
            vip: true,
            renewal,
            plan: "pro",
            channels: ["sms", "email"],
          },
        },
        headers: t.headers,
      });
      const expected = {
        nickname: "ada",
        seats: 25,
        vip: true,
        renewal,
        plan: "pro",
        // Returned in the definition's option order.
        channels: ["email", "sms"],
      };
      expect(contact.attributes).toEqual(expected);
      await expect(
        t.api.crmGetContact({ query: { contactId: contact.id }, headers: t.headers }),
      ).resolves.toMatchObject({ attributes: expected });
      const page = await t.api.crmListContacts({ query: {}, headers: t.headers });
      expect(page.items[0]?.attributes).toEqual(expected);

      // Partial update: given keys change, `null` / `[]` clear, others stay.
      const updated = await t.api.crmUpdateContact({
        body: {
          contactId: contact.id,
          attributes: { seats: 30, vip: null, channels: [] },
        },
        headers: t.headers,
      });
      expect(updated.attributes).toEqual({
        nickname: "ada",
        seats: 30,
        renewal,
        plan: "pro",
      });
      // One row per value; a multiEnum had one per option and now none.
      expect(await t.values([{ field: "contactId", value: contact.id }])).toHaveLength(4);
    });

    it("rejects unknown keys and values that do not match the definition", async () => {
      const t = await setup();
      await defineAll(t);
      const contact = await t.api.crmCreateContact({
        body: { firstName: "Ada" },
        headers: t.headers,
      });
      const invalid = { status: "BAD_REQUEST", code: CRM_ERROR_CODES.INVALID_ATTRIBUTE_VALUE.code };
      const cases: [Record<string, unknown>, unknown][] = [
        [{ unknown: "x" }, { status: "BAD_REQUEST", code: "UNKNOWN_ATTRIBUTE" }],
        [{ nickname: 5 }, invalid],
        [{ nickname: "" }, invalid],
        [{ seats: 1.5 }, invalid],
        [{ seats: Number.MAX_SAFE_INTEGER + 1 }, invalid],
        [{ seats: "5" }, invalid],
        [{ vip: "true" }, invalid],
        [{ renewal: "2027-03-31" }, invalid],
        [{ renewal: "2099-01-01T00:00:00Z" }, invalid],
        [{ plan: "gold" }, invalid],
        [{ channels: "email" }, invalid],
        [{ channels: ["email", "email"] }, invalid],
        [{ channels: ["fax"] }, invalid],
      ];
      for (const [attributes, error] of cases) {
        expect(
          await rejection(
            t.api.crmUpdateContact({
              body: { contactId: contact.id, attributes } as never,
              headers: t.headers,
            }),
          ),
          JSON.stringify(attributes),
        ).toEqual(error);
        expect(
          await rejection(
            t.api.crmCreateContact({
              body: { firstName: "Bob", attributes } as never,
              headers: t.headers,
            }),
          ),
          JSON.stringify(attributes),
        ).toEqual(error);
      }
      // Shape limits at the boundary: oversized strings never reach a service.
      expect(
        (
          await rejection(
            t.api.crmUpdateContact({
              body: { contactId: contact.id, attributes: { nickname: "x".repeat(256) } },
              headers: t.headers,
            }),
          )
        ).status,
      ).toBe("BAD_REQUEST");
      // Nothing of a rejected write was stored.
      expect(await t.values()).toHaveLength(0);
      await expect(t.db.count({ model: CRM_MODELS.contact })).resolves.toBe(1);
    });

    it("treats an unchanged value as a no-op and names changed attributes, never values", async () => {
      const t = await setup();
      await defineAll(t);
      const contact = await t.api.crmCreateContact({
        body: { firstName: "Ada", attributes: { plan: "pro", seats: 3 } },
        headers: t.headers,
      });
      await t.api.crmUpdateContact({
        body: { contactId: contact.id, attributes: { plan: "pro", seats: 3 } },
        headers: t.headers,
      });
      expect(t.events["contact.updated"]).not.toHaveBeenCalled();

      await t.api.crmUpdateContact({
        body: { contactId: contact.id, lastName: "Lovelace", attributes: { plan: "enterprise" } },
        headers: t.headers,
      });
      expect(t.events["contact.updated"]).toHaveBeenCalledWith(
        expect.objectContaining({ changes: ["lastName", "attributes.plan"] }),
        expect.objectContaining({ event: "contact.updated" }),
      );
      const timeline = await t.api.crmListTimeline({
        query: { contactId: contact.id, type: CRM_ACTIVITY_TYPES.contactUpdated },
        headers: t.headers,
      });
      expect(timeline.items).toHaveLength(1);
      expect(timeline.items[0]?.properties).toEqual({ fields: ["lastName", "attributes.plan"] });
      expect(JSON.stringify(timeline.items)).not.toContain("enterprise");
    });

    it("works on companies and deals", async () => {
      const t = await setup();
      await t.define({ entityType: "company", key: "employees", label: "E", type: "number" });
      await t.define({ entityType: "deal", key: "source", label: "S", type: "string" });
      const company = await t.api.crmCreateCompany({
        body: { name: "Acme", attributes: { employees: 120 } },
        headers: t.headers,
      });
      expect(company.attributes).toEqual({ employees: 120 });
      const deal = await t.api.crmCreateDeal({
        body: { name: "Big", attributes: { source: "web" } },
        headers: t.headers,
      });
      expect(deal.attributes).toEqual({ source: "web" });
      const moved = await t.api.crmMoveDealStage({
        body: { dealId: deal.id, stage: "won" },
        headers: t.headers,
      });
      expect(moved.attributes).toEqual({ source: "web" });
      const updated = await t.api.crmUpdateDeal({
        body: { dealId: deal.id, attributes: { source: "referral" } },
        headers: t.headers,
      });
      expect(updated.attributes).toEqual({ source: "referral" });
      const companies = await t.api.crmListCompanies({ query: {}, headers: t.headers });
      expect(companies.items[0]?.attributes).toEqual({ employees: 120 });
      // A contact key is not a company key.
      expect(
        await rejection(
          t.api.crmUpdateCompany({
            body: { companyId: company.id, attributes: { source: "x" } },
            headers: t.headers,
          }),
        ),
      ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.UNKNOWN_ATTRIBUTE.code });
    });

    it("removes values with their record and with their definition", async () => {
      const t = await setup();
      await defineAll(t);
      const keep = await t.api.crmCreateContact({
        body: { firstName: "Keep", attributes: { seats: 1, channels: ["email", "sms"] } },
        headers: t.headers,
      });
      const drop = await t.api.crmCreateContact({
        body: { firstName: "Drop", attributes: { seats: 2 } },
        headers: t.headers,
      });
      await t.api.crmDeleteContact({ body: { contactId: drop.id }, headers: t.headers });
      expect(await t.values([{ field: "contactId", value: drop.id }])).toHaveLength(0);
      expect(await t.values([{ field: "contactId", value: keep.id }])).toHaveLength(3);

      const list = await t.api.crmListAttributes({
        query: { entityType: "contact" },
        headers: t.headers,
      });
      const channels = list.items.find((a) => a.key === "channels");
      if (!channels) throw new Error("missing definition");
      await t.api.crmDeleteAttribute({ body: { attributeId: channels.id }, headers: t.headers });
      await expect(
        t.api.crmGetContact({ query: { contactId: keep.id }, headers: t.headers }),
      ).resolves.toMatchObject({ attributes: { seats: 1 } });
      expect(await t.values([{ field: "contactId", value: keep.id }])).toHaveLength(1);
    });
  });

  describe("authorization and isolation", () => {
    it("gates definitions with attribute:* and values with the record's own actions", async () => {
      const allowed = new Set<string>(["contact:create", "contact:read", "attribute:create"]);
      const t = await setup(({ action }) => allowed.has(action));
      await t.define({ entityType: "contact", key: "plan", label: "Plan", type: "string" });
      const forbidden = { status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code };
      expect(await rejection(t.api.crmListAttributes({ query: {}, headers: t.headers }))).toEqual(
        forbidden,
      );
      const contact = await t.api.crmCreateContact({
        body: { firstName: "Ada", attributes: { plan: "pro" } },
        headers: t.headers,
      });
      // Reading the record shows its values; writing them needs contact:update.
      await expect(
        t.api.crmGetContact({ query: { contactId: contact.id }, headers: t.headers }),
      ).resolves.toMatchObject({ attributes: { plan: "pro" } });
      expect(
        await rejection(
          t.api.crmUpdateContact({
            body: { contactId: contact.id, attributes: { plan: "free" } },
            headers: t.headers,
          }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.CONTACT_NOT_FOUND.code });
      expect(await t.values()).toHaveLength(1);
    });

    it("validates attributes only after the record write is authorized", async () => {
      // Denied callers learn nothing about which keys exist.
      const t = await setup(({ action }) => action !== "contact:create");
      expect(
        await rejection(
          t.api.crmCreateContact({
            body: { firstName: "Ada", attributes: { secret_key: "x" } },
            headers: t.headers,
          }),
        ),
      ).toEqual({ status: "FORBIDDEN", code: CRM_ERROR_CODES.FORBIDDEN.code });
    });

    it("isolates definitions and values per scope", async () => {
      const t = await setup();
      const plan = await t.define({
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "string",
      });
      const b = t.inScope("b");
      // Another scope cannot see, change or use scope A's definition.
      expect(
        await rejection(t.api.crmGetAttribute({ query: { attributeId: plan.id }, headers: b })),
      ).toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.ATTRIBUTE_NOT_FOUND.code });
      expect(
        await rejection(t.api.crmDeleteAttribute({ body: { attributeId: plan.id }, headers: b })),
      ).toEqual({ status: "NOT_FOUND", code: CRM_ERROR_CODES.ATTRIBUTE_NOT_FOUND.code });
      await expect(t.api.crmListAttributes({ query: {}, headers: b })).resolves.toMatchObject({
        items: [],
      });
      expect(
        await rejection(
          t.api.crmCreateContact({
            body: { firstName: "Bea", attributes: { plan: "pro" } },
            headers: b,
          }),
        ),
      ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.UNKNOWN_ATTRIBUTE.code });
      // B's own definition with the same key is independent.
      await t.define({ entityType: "contact", key: "plan", label: "Plan", type: "number" }, b);
      const bea = await t.api.crmCreateContact({
        body: { firstName: "Bea", attributes: { plan: 3 } },
        headers: b,
      });
      expect(bea.attributes).toEqual({ plan: 3 });
      const ada = await t.api.crmCreateContact({
        body: { firstName: "Ada", attributes: { plan: "pro" } },
        headers: t.headers,
      });
      expect(ada.attributes).toEqual({ plan: "pro" });
    });
  });

  // Needs transaction isolation: none on the memory adapter (relationships.md
  // › Concurrency and limits), and none for Better Auth 1.6's SQLite test
  // instances, which do not enable transactions (custom-attributes.md).
  it.skipIf(kind === "memory" || (kind === "sqlite" && !betterAuthCapabilities.autoTransactions))(
    "never duplicates a value when two writes to one record race",
    async () => {
      // Both requests pass every check before either writes (policy barrier).
      let arrived = 0;
      let release: () => void = () => {};
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const race = { armed: false };
      const t = await setup(async ({ action }) => {
        if (race.armed && action === "contact:update") {
          arrived += 1;
          if (arrived === 2) release();
          await barrier;
        }
        return true;
      });
      await t.define({ entityType: "contact", key: "plan", label: "Plan", type: "string" });
      const contact = await t.api.crmCreateContact({
        body: { firstName: "Ada", attributes: { plan: "start" } },
        headers: t.headers,
      });
      race.armed = true;
      const results = await Promise.allSettled(
        ["alpha", "beta"].map((plan) =>
          t.api.crmUpdateContact({
            body: { contactId: contact.id, attributes: { plan } },
            headers: t.headers,
          }),
        ),
      );
      // SQL databases serialize on the contact row; MongoDB retries the
      // conflicting transaction. A conflict that survives retries is a 409.
      for (const result of results) {
        if (result.status === "rejected") {
          expect(result.reason).toMatchObject({
            status: "CONFLICT",
            body: { code: CRM_ERROR_CODES.ATTRIBUTE_CONFLICT.code },
          });
        }
      }
      expect(results.some((result) => result.status === "fulfilled")).toBe(true);
      const rows = await t.values([{ field: "contactId", value: contact.id }]);
      expect(rows).toHaveLength(1);
      expect(["alpha", "beta"]).toContain(rows[0]?.valueString);
    },
  );

  it("accepts dates as ISO strings over HTTP and returns them as ISO strings", async () => {
    const t = await setup();
    await t.define({ entityType: "contact", key: "renewal", label: "Renewal", type: "date" });
    const response = await t.auth.handler(
      new Request("http://localhost:3000/api/auth/crm/contact/create", {
        method: "POST",
        headers: { ...Object.fromEntries(t.headers), "content-type": "application/json" },
        body: JSON.stringify({
          firstName: "Ada",
          attributes: { renewal: "2027-03-31T12:00:00+02:00" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { attributes: Record<string, unknown> };
    expect(body.attributes).toEqual({ renewal: "2027-03-31T10:00:00.000Z" });
  });
});

describe("custom attributes configuration", () => {
  it("rejects attribute values when the module is off, instead of dropping them", async () => {
    const world = await createCrmWorld<Auth>(
      "memory",
      crm({ companies: true, authorize: () => true }),
    );
    const { headers } = await world.signUp("ops@example.com");
    expect(
      await rejection(
        world.auth.api.crmCreateContact({
          body: { firstName: "Ada", attributes: { plan: "pro" } },
          headers,
        }),
      ),
    ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.ATTRIBUTES_DISABLED.code });
    // An empty map is nothing to write.
    await expect(
      world.auth.api.crmCreateContact({ body: { firstName: "Ada", attributes: {} }, headers }),
    ).resolves.not.toHaveProperty("attributes");
    expect("crmCreateAttribute" in world.auth.api).toBe(false);
  });

  it("only defines attributes on record types whose module is enabled", async () => {
    const world = await createCrmWorld<Auth>(
      "memory",
      crm({ customAttributes: true, authorize: () => true }),
    );
    const { headers } = await world.signUp("ops@example.com");
    expect(
      await rejection(
        world.auth.api.crmCreateAttribute({
          body: { entityType: "deal", key: "source", label: "Source", type: "string" },
          headers,
        }),
      ),
    ).toEqual({ status: "BAD_REQUEST", code: CRM_ERROR_CODES.ATTRIBUTES_DISABLED.code });
  });
});
