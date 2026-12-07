import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_ERROR_CODES, CRM_MODELS, type CrmAuthorize, crm } from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { crmReferences, crmReferencesTo } from "../../src/core/relationships";
import {
  createCrmTestInstance,
  getDefaultTestAdapter,
  getTestAdapters,
  type TestAdapter,
} from "../helpers/test-instance";

/**
 * Referential integrity, checked generically from the declared schema
 * references (core/relationships.ts, ADR 0021): whatever references a deleted
 * record is removed (`cascade`) or cleared (`set null`), nothing else is
 * touched — on SQLite (foreign keys enforced) and on the memory adapter (no
 * foreign keys at all, so only the plugin's explicit actions can do it).
 */

const config = {
  companies: true,
  deals: true,
  activities: true,
  notes: true,
  tags: true,
  lifecycle: { models: { deal: { stages: ["open", "won"] } } },
  authorize: (() => true) as CrmAuthorize,
} as const;
const resolved = resolveCrmOptions(config);

type Api = ReturnType<typeof makeApi>;
function makeApi() {
  return betterAuth({ plugins: [crm(config)] }).api;
}

interface World {
  api: Api;
  adapter: DBAdapter;
  headers: Headers;
  userId: string;
  deleteUser: (id: string) => Promise<void>;
}

async function databaseWorld(adapter: TestAdapter): Promise<World> {
  const instance = await createCrmTestInstance(adapter, { plugins: [crm(config)] });
  const { headers, user } = await instance.signInWithTestUser();
  const ctx = await instance.auth.$context;
  return {
    api: instance.auth.api as unknown as Api,
    adapter: ctx.adapter as unknown as DBAdapter,
    headers,
    userId: user.id,
    deleteUser: (id) => ctx.internalAdapter.deleteUser(id),
  };
}

async function memoryWorld(): Promise<World> {
  const tables = Object.keys(crm(config).schema);
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [] };
  for (const table of tables) db[table] = [];
  const auth = betterAuth({
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    plugins: [crm(config)],
  });
  const response = await auth.api.signUpEmail({
    body: { email: "ops@example.com", password: "password1234", name: "Ops" },
    asResponse: true,
  });
  const cookies = response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
  const headers = new Headers({ cookie: cookies });
  const session = await auth.api.getSession({ headers });
  if (!session) throw new Error("no session");
  const ctx = await auth.$context;
  return {
    api: auth.api as unknown as Api,
    adapter: ctx.adapter as unknown as DBAdapter,
    headers,
    userId: session.user.id,
    deleteUser: (id) => ctx.internalAdapter.deleteUser(id),
  };
}

/** Seeds every declared relationship twice: a target set and an untouched control set. */
async function seed({ api, adapter, headers, userId }: World) {
  async function graph(name: string) {
    const company = await api.crmCreateCompany({
      body: { name, ownerUserId: userId },
      headers,
    });
    const contact = await api.crmCreateContact({
      body: { firstName: name, companyId: company.id, ownerUserId: userId, linkedUserId: userId },
      headers,
    });
    const deal = await api.crmCreateDeal({
      body: { name, ownerUserId: userId, companyId: company.id },
      headers,
    });
    await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });
    for (const subject of [
      { contactId: contact.id },
      { companyId: company.id },
      { dealId: deal.id },
    ]) {
      await adapter.create({
        model: CRM_MODELS.note,
        data: { scopeId: "default", ...subject, content: "note", authorUserId: userId },
      });
    }
    // An activity record linked to all three: deleting any of them must keep it.
    const activity = await api.crmCreateActivity({
      body: {
        type: "call",
        title: name,
        ownerUserId: userId,
        contactId: contact.id,
        companyId: company.id,
        dealId: deal.id,
      },
      headers,
    });
    // One tag per graph, on all four record types (through the Tags API).
    const tag = await api.crmCreateTag({ body: { name: `${name} tag` }, headers });
    for (const [entityType, entityId] of [
      ["contact", contact.id],
      ["company", company.id],
      ["deal", deal.id],
      ["activity", activity.id],
    ] as const) {
      await api.crmAssignTag({ body: { tagId: tag.id, entityType, entityId }, headers });
    }
    return { company, contact, deal, activity, tag };
  }
  // Linking the same user to two contacts in one scope is refused, so the
  // control graph is linked to nobody.
  const target = await graph("Target");
  await api.crmUnlinkContactUser({ body: { contactId: target.contact.id }, headers });
  const control = await graph("Control");
  return { target, control };
}

/** The stored activity record, or `null`; used to prove it outlives linked records. */
async function storedActivity(adapter: DBAdapter, id: string) {
  return adapter.findOne<Record<string, unknown>>({
    model: CRM_MODELS.activityRecord,
    where: [{ field: "id", value: id }],
  });
}

async function countWhere(adapter: DBAdapter, model: string, field: string, value: string) {
  return adapter.count({ model, where: [{ field, value }] });
}

describe.each([
  ...getTestAdapters().map(
    (adapter) =>
      [`${adapter} (foreign keys enforced)`, () => databaseWorld(adapter)] as [
        string,
        () => Promise<World>,
      ],
  ),
  ["memory adapter (no foreign keys)", memoryWorld] as [string, () => Promise<World>],
])("referential integrity on %s", (_label, makeWorld) => {
  it("deleting a contact applies exactly the declared actions", async () => {
    const world = await makeWorld();
    const { target, control } = await seed(world);
    await world.api.crmDeleteContact({
      body: { contactId: target.contact.id },
      headers: world.headers,
    });
    const references = crmReferencesTo(resolved, CRM_MODELS.contact);
    expect(references.length).toBeGreaterThan(0);
    for (const { model, field } of references) {
      await expect(
        countWhere(world.adapter, model, field, target.contact.id),
        `${model}.${field}`,
      ).resolves.toBe(0);
      await expect(
        countWhere(world.adapter, model, field, control.contact.id),
        `${model}.${field} (control)`,
      ).resolves.toBeGreaterThan(0);
    }
    // The activity record is history: kept, only its contact link cleared.
    await expect(storedActivity(world.adapter, target.activity.id)).resolves.toMatchObject({
      contactId: null,
      companyId: target.company.id,
      dealId: target.deal.id,
    });
    // Referenced records are untouched.
    for (const [model, id] of [
      [CRM_MODELS.company, target.company.id],
      [CRM_MODELS.deal, target.deal.id],
      ["user", world.userId],
    ] as const) {
      await expect(countWhere(world.adapter, model, "id", id), model).resolves.toBe(1);
    }
    // Notes on the contact's company and deal are other subjects: kept
    // (IMP-08 store table, AUD-015 §R16 D01).
    for (const [field, id] of [
      ["companyId", target.company.id],
      ["dealId", target.deal.id],
    ] as const) {
      await expect(countWhere(world.adapter, CRM_MODELS.note, field, id), field).resolves.toBe(1);
    }
  });

  it("deleting a company removes or detaches every reference, keeping contacts and deals", async () => {
    const world = await makeWorld();
    const { target, control } = await seed(world);
    await world.api.crmDeleteCompany({
      body: { companyId: target.company.id },
      headers: world.headers,
    });
    for (const { model, field, onDelete } of crmReferencesTo(resolved, CRM_MODELS.company)) {
      await expect(
        countWhere(world.adapter, model, field, target.company.id),
        `${model}.${field} (${onDelete})`,
      ).resolves.toBe(0);
      await expect(
        countWhere(world.adapter, model, field, control.company.id),
        `${model}.${field} (control)`,
      ).resolves.toBeGreaterThan(0);
    }
    // "set null" kept the records themselves.
    await expect(
      countWhere(world.adapter, CRM_MODELS.contact, "id", target.contact.id),
    ).resolves.toBe(1);
    await expect(countWhere(world.adapter, CRM_MODELS.deal, "id", target.deal.id)).resolves.toBe(1);
    await expect(storedActivity(world.adapter, target.activity.id)).resolves.toMatchObject({
      contactId: target.contact.id,
      companyId: null,
      dealId: target.deal.id,
    });
  });

  it("deleting a deal applies exactly the declared actions", async () => {
    const world = await makeWorld();
    const { target, control } = await seed(world);
    await world.api.crmDeleteDeal({ body: { dealId: target.deal.id }, headers: world.headers });
    const references = crmReferencesTo(resolved, CRM_MODELS.deal);
    expect(references.map((r) => r.model).sort()).toEqual(
      [
        CRM_MODELS.activity,
        CRM_MODELS.activityRecord,
        CRM_MODELS.dealContact,
        CRM_MODELS.dealTag,
        CRM_MODELS.note,
      ].sort(),
    );
    for (const { model, field } of references) {
      await expect(
        countWhere(world.adapter, model, field, target.deal.id),
        `${model}.${field}`,
      ).resolves.toBe(0);
      await expect(
        countWhere(world.adapter, model, field, control.deal.id),
        `${model}.${field} (control)`,
      ).resolves.toBeGreaterThan(0);
    }
    for (const [model, id] of [
      [CRM_MODELS.deal, target.deal.id],
      [CRM_MODELS.contact, target.contact.id],
      [CRM_MODELS.company, target.company.id],
      ["user", world.userId],
    ] as const) {
      await expect(countWhere(world.adapter, model, "id", id), model).resolves.toBe(
        model === CRM_MODELS.deal ? 0 : 1,
      );
    }
    await expect(storedActivity(world.adapter, target.activity.id)).resolves.toMatchObject({
      contactId: target.contact.id,
      companyId: target.company.id,
      dealId: null,
    });
  });

  it("deleting a tag removes its assignments and nothing else", async () => {
    const world = await makeWorld();
    const { target, control } = await seed(world);
    await world.api.crmDeleteTag({ body: { tagId: target.tag.id }, headers: world.headers });
    const references = crmReferencesTo(resolved, CRM_MODELS.tag);
    expect(references.map((r) => r.model).sort()).toEqual(
      [
        CRM_MODELS.activityRecordTag,
        CRM_MODELS.companyTag,
        CRM_MODELS.contactTag,
        CRM_MODELS.dealTag,
      ].sort(),
    );
    for (const { model, field } of references) {
      await expect(
        countWhere(world.adapter, model, field, target.tag.id),
        `${model}.${field}`,
      ).resolves.toBe(0);
      await expect(
        countWhere(world.adapter, model, field, control.tag.id),
        `${model}.${field} (control)`,
      ).resolves.toBe(1);
    }
    // The tagged records are untouched.
    for (const [model, id] of [
      [CRM_MODELS.contact, target.contact.id],
      [CRM_MODELS.company, target.company.id],
      [CRM_MODELS.deal, target.deal.id],
      [CRM_MODELS.activityRecord, target.activity.id],
    ] as const) {
      await expect(countWhere(world.adapter, model, "id", id), model).resolves.toBe(1);
    }
  });

  it("deleting an activity removes its tag assignments, keeping the tag", async () => {
    const world = await makeWorld();
    const { target, control } = await seed(world);
    await world.api.crmDeleteActivity({
      body: { activityId: target.activity.id },
      headers: world.headers,
    });
    const references = crmReferencesTo(resolved, CRM_MODELS.activityRecord);
    expect(references.map((r) => r.model)).toEqual([CRM_MODELS.activityRecordTag]);
    for (const { model, field } of references) {
      await expect(countWhere(world.adapter, model, field, target.activity.id)).resolves.toBe(0);
      await expect(countWhere(world.adapter, model, field, control.activity.id)).resolves.toBe(1);
    }
    await expect(countWhere(world.adapter, CRM_MODELS.tag, "id", target.tag.id)).resolves.toBe(1);
    // The tag's other assignments stay.
    await expect(
      countWhere(world.adapter, CRM_MODELS.contactTag, "tagId", target.tag.id),
    ).resolves.toBe(1);
  });

  it("deleting a Better Auth user clears every CRM reference to it and deletes no CRM data", async () => {
    const world = await makeWorld();
    await seed(world);
    const totals = async () => {
      const counts: Record<string, number> = {};
      for (const model of Object.keys(crm(config).schema)) {
        counts[model] = await world.adapter.count({ model, where: [] });
      }
      return counts;
    };
    const before = await totals();
    const userReferences = crmReferencesTo(resolved, "user");
    for (const { model, field } of userReferences) {
      await expect(
        countWhere(world.adapter, model, field, world.userId),
        `${model}.${field} seeded`,
      ).resolves.toBeGreaterThan(0);
    }

    await world.deleteUser(world.userId);

    for (const { model, field } of userReferences) {
      await expect(
        countWhere(world.adapter, model, field, world.userId),
        `${model}.${field}`,
      ).resolves.toBe(0);
    }
    await expect(totals()).resolves.toEqual(before);
  });
});

describe("relationship writes under concurrent deletion", () => {
  it("rejects linking a contact to a company deleted after the reference check", async () => {
    const race: { db?: DBAdapter; victim?: string } = {};
    // Simulates a concurrent delete: the company disappears right after the
    // (authorized) reference check and before the contact is written.
    const authorize: CrmAuthorize = async ({ action, entity }) => {
      if (action === "company:read" && entity && entity.id === race.victim && race.db) {
        await race.db.delete({
          model: CRM_MODELS.company,
          where: [{ field: "id", value: entity.id }],
        });
      }
      return true;
    };
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ ...config, authorize })],
    });
    race.db = instance.db as unknown as DBAdapter;
    const { auth } = instance;
    const { headers } = await instance.signInWithTestUser();
    const doomed = await auth.api.crmCreateCompany({ body: { name: "Doomed" }, headers });
    const contact = await auth.api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    race.victim = doomed.id;

    await expect(
      auth.api.crmCreateContact({ body: { firstName: "Bob", companyId: doomed.id }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    const second = await auth.api.crmCreateCompany({ body: { name: "Doomed 2" }, headers });
    race.victim = second.id;
    await expect(
      auth.api.crmUpdateContact({ body: { contactId: contact.id, companyId: second.id }, headers }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });

    await expect(
      auth.api.crmGetContact({ query: { contactId: contact.id }, headers }),
    ).resolves.toMatchObject({ companyId: null });
    await expect(
      instance.db.count({
        model: CRM_MODELS.contact,
        where: [{ field: "firstName", value: "Bob" }],
      }),
    ).resolves.toBe(0);
  });
});

describe("user references under concurrent user deletion", () => {
  it("rejects assigning an owner who was deleted after the reference check", async () => {
    const race: { deleteUser?: (id: string) => Promise<void>; victim?: string } = {};
    // The owner is deleted after the (outside-transaction) user check, during
    // the later company:read authorization, and before the contact is written.
    const authorize: CrmAuthorize = async ({ action }) => {
      if (action === "company:read" && race.victim && race.deleteUser) {
        const victim = race.victim;
        race.victim = undefined;
        await race.deleteUser(victim);
      }
      return true;
    };
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [crm({ ...config, authorize })],
    });
    const { auth } = instance;
    const ctx = await auth.$context;
    race.deleteUser = (id) => ctx.internalAdapter.deleteUser(id);
    const { headers } = await instance.signInWithTestUser();
    await auth.api.signUpEmail({
      body: { email: "rep@example.com", password: "password1234", name: "Rep" },
    });
    const rep = await instance.db.findOne<{ id: string }>({
      model: "user",
      where: [{ field: "email", value: "rep@example.com" }],
    });
    if (!rep) throw new Error("rep not created");
    const company = await auth.api.crmCreateCompany({ body: { name: "Acme" }, headers });

    race.victim = rep.id;
    await expect(
      auth.api.crmCreateContact({
        body: { firstName: "Ada", ownerUserId: rep.id, companyId: company.id },
        headers,
      }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
    await expect(
      instance.db.count({
        model: CRM_MODELS.contact,
        where: [{ field: "firstName", value: "Ada" }],
      }),
    ).resolves.toBe(0);
    await expect(
      instance.db.count({ model: "user", where: [{ field: "id", value: rep.id }] }),
    ).resolves.toBe(0);
  });
});

describe("relationship validation at configuration time", () => {
  it("validates the declared references when crm() is called", () => {
    expect(() => crm(config)).not.toThrow();
    expect(crmReferences(resolved).length).toBeGreaterThan(0);
  });
});
