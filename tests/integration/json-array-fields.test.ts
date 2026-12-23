import { betterAuth } from "better-auth";
import { createAdapterFactory } from "better-auth/adapters";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmWebhookRequest, crm } from "../../src";
import { rawSql } from "../helpers/raw-sql";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * `json` fields that hold a list (webhook `events`, attribute `options`),
 * through the real endpoints. Before Better Auth 1.7.23 its Kysely adapter
 * gives the list to `pg` as it is, which writes a PostgreSQL array instead
 * of JSON, and every such write fails with "invalid input syntax for type
 * json" (src/core/json-array.ts). CI runs this file on PostgreSQL with the
 * lowest supported version, where it fails without the `transform`.
 */

const plugin = (kind: string, sent: string[] = []) =>
  crm({
    companies: true,
    customAttributes: true,
    webhooks: {
      outbox: kind === "mongodb" || kind === "memory" ? "best-effort" : "transactional",
      transport: async ({ body }: CrmWebhookRequest) => {
        sent.push((JSON.parse(body) as { type: string }).type);
        return { status: 200 };
      },
    },
    authorize: () => true,
  });
const typed = () => betterAuth({ plugins: [plugin("sqlite")] });
type Auth = ReturnType<typeof typed>;

/** Quotes, a comma, braces and a backslash: characters of PostgreSQL's array syntax. */
const OPTIONS = ['a "quoted", {braced} \\ value', "plain", "NULL"];

/** The JSON type of a stored value as the database itself reports it, in lower case. */
async function storedType(auth: Auth, table: string, column: string, id: string): Promise<string> {
  const { type, query } = rawSql(auth);
  const text = {
    mysql: `select json_type(\`${column}\`) as type from \`${table}\` where id = ?`,
    postgres: `select jsonb_typeof("${column}") as type from "${table}" where id = $1`,
    sqlite: `select json_type("${column}") as type from "${table}" where id = ?`,
  }[type];
  const [row] = await query(text, [id]);
  return String(row?.type).toLowerCase();
}

describe.each(getTestKinds())("lists in json fields on %s", (kind) => {
  const hasSql = kind !== "memory" && kind !== "mongodb";

  async function setup() {
    const sent: string[] = [];
    const world = await createCrmWorld<Auth>(kind, plugin(kind, sent));
    const { headers } = await world.signUp("ops@example.com");
    return { auth: world.auth, api: world.auth.api, headers, sent };
  }

  it("creates, updates and reads a webhook's events", async () => {
    const { auth, api, headers } = await setup();
    const url = "https://hooks.example.com/crm";
    const { webhook: created } = await api.crmCreateWebhook({
      body: { url, events: ["contact.created", "contact.deleted"] },
      headers,
    });
    expect(created.events).toEqual(["contact.created", "contact.deleted"]);
    const read = async () => (await api.crmListWebhooks({ query: {}, headers })).items[0]?.events;
    expect(await read()).toEqual(["contact.created", "contact.deleted"]);
    if (hasSql) {
      expect(await storedType(auth, CRM_MODELS.webhook, "events", created.id)).toBe("array");
    }

    const updated = await api.crmUpdateWebhook({
      body: { webhookId: created.id, events: ["*"] },
      headers,
    });
    expect(updated.events).toEqual(["*"]);
    expect(await read()).toEqual(["*"]);
    if (hasSql) {
      expect(await storedType(auth, CRM_MODELS.webhook, "events", created.id)).toBe("array");
    }
  });

  it("creates, updates and reads an enum attribute's options", async () => {
    const { auth, api, headers } = await setup();
    const created = await api.crmCreateAttribute({
      body: {
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "enum",
        options: OPTIONS,
      },
      headers,
    });
    expect(created.options).toEqual(OPTIONS);
    const read = async () =>
      (await api.crmListAttributes({ query: { entityType: "contact" }, headers })).items[0]
        ?.options;
    expect(await read()).toEqual(OPTIONS);
    const table = CRM_MODELS.attributeDefinition;
    if (hasSql) expect(await storedType(auth, table, "options", created.id)).toBe("array");

    const options = [...OPTIONS, "added"];
    const updated = await api.crmUpdateAttribute({
      body: { attributeId: created.id, options },
      headers,
    });
    expect(updated.options).toEqual(options);
    expect(await read()).toEqual(options);
    if (hasSql) expect(await storedType(auth, table, "options", created.id)).toBe("array");
  });

  it("sends the subscribed events and accepts only the listed options", async () => {
    const { api, headers, sent } = await setup();
    await api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
      headers,
    });
    await api.crmCreateAttribute({
      body: { entityType: "contact", key: "plan", label: "Plan", type: "enum", options: OPTIONS },
      headers,
    });
    const create = (plan: string) =>
      api.crmCreateContact({ body: { firstName: "Ada", attributes: { plan } }, headers });
    const contact = await create(OPTIONS[0] as string);
    expect(contact.attributes).toMatchObject({ plan: OPTIONS[0] });
    await expect(create("not listed")).rejects.toMatchObject({ status: "BAD_REQUEST" });
    await api.crmUpdateContact({ body: { contactId: contact.id, firstName: "Bob" }, headers });
    await api.crmDispatchWebhooks({ body: {} });
    expect(sent).toEqual(["contact.created"]);
  });
});

describe("lists in json fields with an adapter that answers with the object it was given", () => {
  type Row = Record<string, unknown>;
  type Where = { field: string; value: unknown }[];

  /** Declares JSON support, so Better Auth hands it the values as they are. */
  function echoAdapter() {
    const tables = new Map<string, Row[]>();
    const rows = (model: string) => tables.get(model) ?? tables.set(model, []).get(model) ?? [];
    const matching = (model: string, where: Where = []) =>
      rows(model).filter((row) => where.every(({ field, value }) => row[field] === value));
    return createAdapterFactory({
      config: {
        adapterId: "echo",
        supportsJSON: true,
        supportsDates: true,
        supportsBooleans: true,
      },
      adapter: () =>
        ({
          create: async ({ model, data }: { model: string; data: Row }) => {
            rows(model).push(data);
            return data;
          },
          update: async ({
            model,
            where,
            update,
          }: {
            model: string;
            where: Where;
            update: Row;
          }) => {
            const [row] = matching(model, where);
            return row ? Object.assign(row, update) : null;
          },
          findOne: async ({ model, where }: { model: string; where: Where }) =>
            matching(model, where)[0] ?? null,
          findMany: async ({ model, where }: { model: string; where?: Where }) =>
            matching(model, where),
          count: async ({ model, where }: { model: string; where?: Where }) =>
            matching(model, where).length,
          updateMany: async () => 0,
          delete: async () => {},
          deleteMany: async () => 0,
        }) as never,
    });
  }

  it("returns lists from create, update and read", async () => {
    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: echoAdapter(),
      plugins: [plugin("memory")],
    });
    const { adapter } = await auth.$context;
    const expectList = (value: unknown, list: string[]) => {
      expect(Array.isArray(value)).toBe(true);
      expect(value).toEqual(list);
    };
    for (const [model, field] of [
      [CRM_MODELS.webhook, "events"],
      [CRM_MODELS.attributeDefinition, "options"],
    ] as const) {
      // A full date-time stays the text it is.
      const list = [...OPTIONS, "2024-01-01T00:00:00Z"];
      const created = await adapter.create<Row, Row>({ model, data: { [field]: list } });
      expectList(created[field], list);
      const where = [{ field: "id", value: created.id as string }];
      const updated = await adapter.update<Row>({ model, where, update: { [field]: ["*"] } });
      expectList(updated?.[field], ["*"]);
      expectList((await adapter.findOne<Row>({ model, where }))?.[field], ["*"]);
    }
  });
});
