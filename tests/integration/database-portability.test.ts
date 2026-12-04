import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_DEAL_AMOUNT_MAX, CRM_ERROR_CODES, CRM_MODELS, crm } from "../../src";
import { CRM_STORED_DATE_RANGE } from "../../src/validation/primitives";
import { createCrmTestInstance, getTestKinds, type TestKind } from "../helpers/test-instance";
import { rejection } from "../helpers/world";

/**
 * Behavior that depends on how a database stores and compares values, found
 * while running the suite on MySQL 8.4 (B-09). Every suite runs on each
 * configured database and on the memory adapter, so the contract stays the
 * same everywhere; where a database legitimately differs, the test says so.
 */

const PASSWORD = "password1234";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const options = {
  companies: true,
  deals: true,
  activities: true,
  tags: true,
  lifecycle,
  authorize: () => true,
} as const;

function typedAuth() {
  return betterAuth({ plugins: [crm(options)] });
}
type Auth = ReturnType<typeof typedAuth>;

async function makeWorld(kind: TestKind) {
  const plugin = crm(options);
  if (kind !== "memory") {
    const instance = await createCrmTestInstance(kind, { plugins: [plugin] });
    const { headers } = await instance.signInWithTestUser();
    return {
      api: (instance.auth as unknown as Auth).api,
      db: instance.db as unknown as DBAdapter,
      headers,
    };
  }
  const tables: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  for (const table of Object.keys(plugin.schema)) tables[table] = [];
  const auth = betterAuth({
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    plugins: [plugin],
  }) as unknown as Auth;
  const response = await auth.api.signUpEmail({
    body: { email: "user@example.com", password: PASSWORD, name: "User" },
    asResponse: true,
  });
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return {
    api: auth.api,
    db: (await auth.$context).adapter as unknown as DBAdapter,
    headers: new Headers({ cookie }),
  };
}

const invalid = { status: "BAD_REQUEST", code: "VALIDATION_ERROR" };
const duplicateTag = { status: "CONFLICT", code: CRM_ERROR_CODES.DUPLICATE_TAG.code };

describe.each(getTestKinds())("deal amounts on %s", (kind) => {
  // Regression: Better Auth creates `number` fields as 32-bit integer columns
  // on PostgreSQL and MySQL; amounts up to Number.MAX_SAFE_INTEGER were
  // accepted and failed there with a database error (500).
  it("stores the largest amount exactly and rejects larger ones with 400", async () => {
    const { api, headers } = await makeWorld(kind);
    const deal = await api.crmCreateDeal({
      body: { name: "Big", amount: CRM_DEAL_AMOUNT_MAX },
      headers,
    });
    const stored = await api.crmGetDeal({ query: { dealId: deal.id }, headers });
    expect(stored.amount).toBe(CRM_DEAL_AMOUNT_MAX);
    for (const amount of [CRM_DEAL_AMOUNT_MAX + 1, 3_000_000_000]) {
      await expect(
        rejection(api.crmCreateDeal({ body: { name: "Big", amount }, headers })),
      ).resolves.toEqual(invalid);
      await expect(
        rejection(api.crmUpdateDeal({ body: { dealId: deal.id, amount }, headers })),
      ).resolves.toEqual(invalid);
    }
  });
});

const { min, max } = CRM_STORED_DATE_RANGE;
const beforeMin = new Date(min.getTime() - 1);
const afterMax = new Date(max.getTime() + 1);

describe.each(getTestKinds())("stored dates on %s", (kind) => {
  // MySQL stores Better Auth `date` fields as timestamp(3). Outside its range
  // the write failed with a database error (500) instead of a 400.
  it("stores the first and last date of the range exactly", async () => {
    const { api, headers } = await makeWorld(kind);
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    for (const date of [min, max]) {
      const deal = await api.crmCreateDeal({
        body: { name: "D", expectedCloseDate: date },
        headers,
      });
      const task = await api.crmCreateActivity({
        body: { type: "task", title: "T", occurredAt: date, dueAt: date, contactId: contact.id },
        headers,
      });
      const tracked = await api.crmTrackActivity({
        body: { type: "app.event", occurredAt: date, contactId: contact.id },
      });
      const stored = {
        deal: await api.crmGetDeal({ query: { dealId: deal.id }, headers }),
        task: await api.crmGetActivity({ query: { activityId: task.id }, headers }),
      };
      expect(new Date(stored.deal.expectedCloseDate as Date).toISOString()).toBe(
        date.toISOString(),
      );
      expect(new Date(stored.task.occurredAt).toISOString()).toBe(date.toISOString());
      expect(new Date(stored.task.dueAt as Date).toISOString()).toBe(date.toISOString());
      expect(new Date(tracked.occurredAt).toISOString()).toBe(date.toISOString());
    }
  });

  it("rejects dates outside the range with 400 on create, update and track", async () => {
    const { api, db, headers } = await makeWorld(kind);
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    const deal = await api.crmCreateDeal({ body: { name: "D" }, headers });
    const task = await api.crmCreateActivity({
      body: { type: "task", title: "T", contactId: contact.id },
      headers,
    });
    for (const date of [beforeMin, afterMax, new Date("2040-01-01T00:00:00.000Z")]) {
      const iso = date.toISOString();
      const attempts = [
        api.crmCreateDeal({ body: { name: "D", expectedCloseDate: date }, headers }),
        api.crmCreateDeal({ body: { name: "D", expectedCloseDate: iso }, headers }),
        api.crmUpdateDeal({ body: { dealId: deal.id, expectedCloseDate: date }, headers }),
        api.crmCreateActivity({
          body: { type: "task", title: "T", dueAt: iso, contactId: contact.id },
          headers,
        }),
        api.crmCreateActivity({
          body: { type: "call", title: "C", occurredAt: date, contactId: contact.id },
          headers,
        }),
        api.crmUpdateActivity({ body: { activityId: task.id, dueAt: date }, headers }),
        api.crmUpdateActivity({ body: { activityId: task.id, occurredAt: iso }, headers }),
        api.crmTrackActivity({
          body: { type: "app.event", occurredAt: date, contactId: contact.id },
        }),
      ];
      for (const [index, attempt] of attempts.entries()) {
        await expect(rejection(attempt), `${iso} #${index}`).resolves.toEqual(invalid);
      }
    }
    // Nothing was written by the rejected calls.
    expect(await db.count({ model: CRM_MODELS.deal })).toBe(1);
    expect(await db.count({ model: CRM_MODELS.activityRecord })).toBe(1);
    expect(
      await db.count({
        model: CRM_MODELS.activity,
        where: [{ field: "type", value: "app.event" }],
      }),
    ).toBe(0);
    const unchanged = await api.crmGetDeal({ query: { dealId: deal.id }, headers });
    expect(unchanged.expectedCloseDate ?? null).toBeNull();
  });

  it("does not limit dates in filters", async () => {
    const { api, headers } = await makeWorld(kind);
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    await api.crmCreateActivity({
      body: { type: "task", title: "T", dueAt: max, contactId: contact.id },
      headers,
    });
    const wide = { after: "1900-01-01T00:00:00.000Z", before: "2100-01-01T00:00:00.000Z" };
    const contacts = await api.crmListContacts({
      query: { createdAfter: wide.after, createdBefore: wide.before },
      headers,
    });
    expect(contacts.items.map((item) => item.id)).toEqual([contact.id]);
    const tasks = await api.crmListActivities({
      query: { dueAfter: wide.after, dueBefore: wide.before, occurredAfter: wide.after },
      headers,
    });
    expect(tasks.items).toHaveLength(1);
  });
});

describe.each(getTestKinds())("tag identity and collation on %s", (kind) => {
  // MySQL's default collation (utf8mb4_0900_ai_ci) compares strings without
  // accents, and ß equals ss. Tag slugs are compared by the database (the
  // lookup and the unique index), so there such names are the same tag.
  // Documented in docs/architecture/tags.md › Limits.
  const accentInsensitive = kind === "mysql";

  it("treats names that differ only in accents as distinct, except on MySQL", async () => {
    const { api, headers } = await makeWorld(kind);
    await api.crmCreateTag({ body: { name: "Café" }, headers });
    await api.crmCreateTag({ body: { name: "Straße" }, headers });
    for (const name of ["Cafe", "strasse"]) {
      const attempt = api.crmCreateTag({ body: { name }, headers });
      if (accentInsensitive) await expect(rejection(attempt)).resolves.toEqual(duplicateTag);
      else await expect(attempt).resolves.toMatchObject({ name });
    }
    const byName = await api.crmListTags({ query: { name: "cafe" }, headers });
    expect(byName.items.map((tag) => tag.name)).toEqual(accentInsensitive ? ["Café"] : ["Cafe"]);
  });

  it("is case-insensitive on every database", async () => {
    const { api, headers } = await makeWorld(kind);
    await api.crmCreateTag({ body: { name: "VIP" }, headers });
    await expect(rejection(api.crmCreateTag({ body: { name: "vip" }, headers }))).resolves.toEqual(
      duplicateTag,
    );
  });

  it("pages tags sorted by slug, each tag once, in the database's order", async () => {
    const { api, headers } = await makeWorld(kind);
    const names = ["b", "A", "ä", "c", "Z", "é", "a-b", "a b c", "ÿ", "0"];
    const created: string[] = [];
    for (const name of names) {
      const attempt = api.crmCreateTag({ body: { name }, headers });
      // On MySQL, "ä" is the same tag as "A" (see above).
      if (accentInsensitive && name === "ä") {
        await expect(rejection(attempt)).resolves.toEqual(duplicateTag);
      } else {
        created.push((await attempt).name);
      }
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await api.crmListTags({ query: { limit: 1, cursor }, headers });
      seen.push(...page.items.map((tag) => tag.name));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect([...seen].sort()).toEqual([...created].sort());
    const all = await api.crmListTags({ query: { limit: 100 }, headers });
    expect(seen).toEqual(all.items.map((tag) => tag.name));
  });
});

/**
 * Regression (MongoDB, 0.1.2): an optional field that a create left out was
 * returned as `null` by SQL databases but was missing on MongoDB and the
 * memory adapter, so `contact.jobTitle === null` depended on the database.
 * Creates now write every optional field explicitly.
 */
describe.each(getTestKinds())("record shape on %s", (kind) => {
  it("returns unset optional fields as null, never as missing", async () => {
    const { api, headers } = await makeWorld(kind);
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers });
    const deal = await api.crmCreateDeal({ body: { name: "Big" }, headers });
    const read = {
      contact: await api.crmGetContact({ query: { contactId: contact.id }, headers }),
      company: await api.crmGetCompany({ query: { companyId: company.id }, headers }),
      deal: await api.crmGetDeal({ query: { dealId: deal.id }, headers }),
    };
    for (const record of [contact, read.contact]) {
      expect(record).toMatchObject({
        lastName: null,
        email: null,
        phone: null,
        jobTitle: null,
        description: null,
        ownerUserId: null,
        linkedUserId: null,
        companyId: null,
      });
    }
    for (const record of [company, read.company]) {
      expect(record).toMatchObject({
        description: null,
        domain: null,
        industry: null,
        website: null,
        phone: null,
        ownerUserId: null,
      });
    }
    for (const record of [deal, read.deal]) {
      expect(record).toMatchObject({
        amount: null,
        currency: null,
        expectedCloseDate: null,
        description: null,
        ownerUserId: null,
        companyId: null,
        closedAt: null,
      });
    }
  });
});
