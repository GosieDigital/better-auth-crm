import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { APIError } from "better-auth/api";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_MODELS,
  type CrmAuthorize,
  CrmConfigurationError,
  type CrmHooks,
  type CrmScopeOptions,
  crm,
} from "../../src";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Lifecycle hooks (ADR 0035, docs/guides/hooks.md): every resource and
 * operation through the real endpoints, on every configured database and on
 * the memory adapter (no transactions). Covers order relative to the write,
 * the commit and `events` handlers; vetoes; transformations and their
 * re-validation and re-authorization; failure isolation of after-hooks;
 * rollback; the webhook outbox; and scope isolation.
 */

const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer"] },
    deal: {
      stages: ["open", { id: "won", outcome: "won" }, { id: "lost", outcome: "lost" }],
    },
  },
} as const;

const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};

type Rec = Record<string, unknown> & { id: string };
type Endpoint = (input: { body: unknown; headers: Headers }) => Promise<Rec>;
type Args = Record<string, unknown>;
type AnyHook = (args: Args) => unknown;

/** One create / update / delete round per resource, through the endpoints. */
interface Operations {
  resource: string;
  idField: string;
  create: Record<string, unknown>;
  update: Record<string, unknown>;
  /** A field the update changes, as listed in `changes`. */
  changed: string;
}

const OPERATIONS: Operations[] = [
  {
    resource: "contact",
    idField: "contactId",
    create: { firstName: "Ada" },
    update: { lastName: "Lovelace" },
    changed: "lastName",
  },
  {
    resource: "company",
    idField: "companyId",
    create: { name: "Acme" },
    update: { name: "Acme Inc" },
    changed: "name",
  },
  {
    resource: "deal",
    idField: "dealId",
    create: { name: "Renewal" },
    update: { name: "Renewal 2027" },
    changed: "name",
  },
  {
    resource: "activity",
    idField: "activityId",
    create: { type: "call", title: "Discovery" },
    update: { title: "Discovery call" },
    changed: "title",
  },
  {
    resource: "tag",
    idField: "tagId",
    create: { name: "VIP" },
    update: { name: "Very VIP" },
    changed: "name",
  },
  {
    resource: "attribute",
    idField: "attributeId",
    create: { entityType: "contact", key: "plan", label: "Plan", type: "string" },
    update: { label: "Billing plan" },
    changed: "label",
  },
  {
    resource: "segment",
    idField: "segmentId",
    create: { entityType: "contact", name: "No email", filter: { field: "email", op: "isNull" } },
    update: { name: "Without email" },
    changed: "name",
  },
];

const ENDPOINT: Record<string, string> = {
  contact: "Contact",
  company: "Company",
  deal: "Deal",
  activity: "Activity",
  note: "Note",
  tag: "Tag",
  attribute: "Attribute",
  segment: "Segment",
};

const MODEL: Record<string, string> = {
  contact: CRM_MODELS.contact,
  company: CRM_MODELS.company,
  deal: CRM_MODELS.deal,
  activity: CRM_MODELS.activityRecord,
  note: CRM_MODELS.note,
  tag: CRM_MODELS.tag,
  attribute: CRM_MODELS.attributeDefinition,
  segment: CRM_MODELS.segment,
};

const HOOK_NAMES = [
  "beforeCreate",
  "afterCreate",
  "beforeUpdate",
  "afterUpdate",
  "beforeDelete",
  "afterDelete",
] as const;

describe.each(getTestKinds())("lifecycle hooks on %s", (kind) => {
  /** Whether this test database runs real transactions (see webhooks.test.ts). */
  let atomic: Promise<boolean> | undefined;
  const runsTransactions = () => {
    atomic ??= createCrmWorld(kind, crm({ tags: true })).then(async (world) => {
      const { adapter } = await (
        world.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> }
      ).$context;
      return adapter.transaction(async (trx) => (trx as unknown) !== adapter);
    });
    return atomic;
  };

  async function setup(
    input: {
      hooks?: Record<string, Record<string, AnyHook | AnyHook[]>>;
      events?: Record<string, (event: unknown) => void>;
      authorize?: CrmAuthorize;
      webhooks?: boolean;
    } = {},
  ) {
    const webhooks = input.webhooks
      ? {
          webhooks: {
            ...((await runsTransactions()) ? {} : { outbox: "best-effort" as const }),
            transport: async () => ({ status: 200 }),
          },
        }
      : {};
    const world = await createCrmWorld(
      kind,
      crm({
        companies: true,
        deals: true,
        activities: true,
        tags: true,
        notes: true,
        customAttributes: true,
        segments: true,
        lifecycle,
        scope,
        authorize: input.authorize ?? (() => true),
        ...(input.events ? { events: input.events } : {}),
        ...(input.hooks ? { hooks: input.hooks } : {}),
        ...webhooks,
      } as never),
    );
    const owner = await world.signUp("owner@example.com");
    const api = world.auth as unknown as { api: Record<string, Endpoint> };
    const inScope = (id: string) => {
      const headers = new Headers(owner.headers);
      headers.set("x-scope", id);
      return headers;
    };
    const call = (name: string, body: unknown, headers = owner.headers) =>
      api.api[name]?.({ body, headers }) as Promise<Rec>;
    const create = (resource: string, body: unknown, headers = owner.headers) =>
      call(`crmCreate${ENDPOINT[resource]}`, body, headers);
    const update = (resource: string, body: unknown, headers = owner.headers) =>
      call(`crmUpdate${ENDPOINT[resource]}`, body, headers);
    const remove = (resource: string, body: unknown, headers = owner.headers) =>
      call(`crmDelete${ENDPOINT[resource]}`, body, headers);
    const rows = <T = Rec>(model: string) => world.db.findMany<T>({ model, limit: 1000 });
    const row = async (resource: string, id: string) =>
      world.db.findOne<Rec>({
        model: MODEL[resource] as string,
        where: [{ field: "id", value: id }],
      });
    return { ...world, owner, inScope, call, create, update, remove, rows, row };
  }

  /** Hooks for every resource and name that record their calls. */
  function recorder() {
    const calls: { key: string; args: Args }[] = [];
    const hooks: Record<string, Record<string, AnyHook>> = {};
    for (const resource of Object.keys(ENDPOINT)) {
      hooks[resource] = {};
      for (const name of HOOK_NAMES) {
        (hooks[resource] as Record<string, AnyHook>)[name] = (args) => {
          calls.push({ key: `${resource}.${name}`, args });
        };
      }
    }
    return { calls, hooks, keys: () => calls.map((c) => c.key) };
  }

  describe("every resource and operation", () => {
    it.each(OPERATIONS)("$resource: create, update and delete run their hooks", async (op) => {
      const r = recorder();
      const t = await setup({ hooks: r.hooks });
      const created = await t.create(op.resource, op.create);
      const updated = await t.update(op.resource, { [op.idField]: created.id, ...op.update });
      await t.remove(op.resource, { [op.idField]: created.id });

      const name = op.resource;
      expect(r.keys()).toEqual(HOOK_NAMES.map((hook) => `${name}.${hook}`));
      const [beforeCreate, afterCreate, beforeUpdate, afterUpdate, beforeDelete, afterDelete] =
        r.calls.map((c) => c.args) as Args[];
      const ctx = (operation: string) => ({
        resource: name,
        operation,
        scopeId: "a",
        userId: t.owner.id,
      });

      expect(beforeCreate).toEqual({
        input: expect.objectContaining(op.create),
        ctx: ctx("create"),
      });
      expect(afterCreate).toEqual({
        [name]: expect.objectContaining({ id: created.id, scopeId: "a" }),
        ctx: ctx("create"),
      });
      // The update input has no id field: the id is not changeable.
      expect(beforeUpdate).toEqual({
        input: op.update,
        [name]: expect.objectContaining({ id: created.id }),
        ctx: ctx("update"),
      });
      expect(afterUpdate).toEqual({
        [name]: expect.objectContaining({ id: created.id, ...op.update }),
        previous: expect.objectContaining({ id: created.id }),
        changes: [op.changed],
        ctx: ctx("update"),
      });
      expect(afterUpdate?.previous).not.toMatchObject(op.update);
      expect((afterUpdate?.[name] as Rec | undefined)?.updatedAt).toEqual(updated.updatedAt);
      expect(beforeDelete).toEqual({
        [name]: expect.objectContaining({ id: created.id, ...op.update }),
        ctx: ctx("delete"),
      });
      expect(afterDelete).toEqual({
        [name]: expect.objectContaining({ id: created.id }),
        ctx: ctx("delete"),
      });
    });

    it("note: create, update and delete run their hooks", async () => {
      const r = recorder();
      const t = await setup({ hooks: r.hooks });
      const contact = await t.create("contact", { firstName: "Ada" });
      const note = await t.create("note", { contactId: contact.id, content: "Met at the expo" });
      await t.update("note", { noteId: note.id, content: "Met at the 2026 expo" });
      await t.remove("note", { noteId: note.id });
      expect(r.keys().filter((key) => key.startsWith("note."))).toEqual(
        HOOK_NAMES.map((hook) => `note.${hook}`),
      );
      const byKey = (key: string) => r.calls.find((c) => c.key === key)?.args;
      expect(byKey("note.beforeCreate")?.input).toEqual({
        contactId: contact.id,
        content: "Met at the expo",
      });
      expect(byKey("note.beforeUpdate")?.input).toEqual({ content: "Met at the 2026 expo" });
      expect(byKey("note.afterUpdate")).toMatchObject({
        note: { id: note.id, content: "Met at the 2026 expo" },
        previous: { id: note.id, content: "Met at the expo" },
        changes: ["content"],
      });
      expect(byKey("note.afterDelete")).toMatchObject({ note: { id: note.id } });
    });

    it("contacts, companies and deals: hooks see custom attributes", async () => {
      const r = recorder();
      const t = await setup({ hooks: r.hooks });
      await t.create("attribute", {
        entityType: "contact",
        key: "plan",
        label: "Plan",
        type: "string",
      });
      const contact = await t.create("contact", { firstName: "Ada", attributes: { plan: "free" } });
      await t.update("contact", { contactId: contact.id, attributes: { plan: "pro" } });
      await t.remove("contact", { contactId: contact.id });
      const byKey = (key: string) => r.calls.find((c) => c.key === key)?.args;
      expect(byKey("contact.afterCreate")?.contact).toMatchObject({ attributes: { plan: "free" } });
      expect(byKey("contact.beforeUpdate")?.contact).toMatchObject({
        attributes: { plan: "free" },
      });
      expect(byKey("contact.afterUpdate")).toMatchObject({
        contact: { attributes: { plan: "pro" } },
        previous: { attributes: { plan: "free" } },
        changes: ["attributes.plan"],
      });
      expect(byKey("contact.beforeDelete")?.contact).toMatchObject({ attributes: { plan: "pro" } });
      expect(byKey("contact.afterDelete")?.contact).toMatchObject({ attributes: { plan: "pro" } });
    });

    it("operations without hooks do not run them", async () => {
      const r = recorder();
      const t = await setup({ hooks: r.hooks });
      const contact = await t.create("contact", { firstName: "Ada" });
      const deal = await t.create("deal", { name: "Renewal" });
      const tag = await t.create("tag", { name: "VIP" });
      r.calls.length = 0;
      await t.call("crmMoveDealStage", { dealId: deal.id, stage: "won" });
      await t.call("crmLinkDealContact", { dealId: deal.id, contactId: contact.id });
      await t.call("crmAssignTag", {
        tagId: tag.id,
        entityType: "contact",
        entityId: contact.id,
      });
      expect(r.keys()).toEqual([]);
    });

    it("an update that changes nothing runs beforeUpdate but not afterUpdate", async () => {
      const r = recorder();
      const t = await setup({ hooks: r.hooks });
      const tag = await t.create("tag", { name: "VIP" });
      await t.update("tag", { tagId: tag.id, name: "VIP" });
      expect(r.keys()).toEqual(["tag.beforeCreate", "tag.afterCreate", "tag.beforeUpdate"]);
    });

    it("accepts an empty configuration and runs nothing", async () => {
      const t = await setup({ hooks: {} });
      const tag = await t.create("tag", { name: "VIP" });
      expect(tag.name).toBe("VIP");
    });
  });

  describe("order", () => {
    it("before → write → commit → after → events handler", async () => {
      const order: string[] = [];
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      const count = async () => (await t?.rows(CRM_MODELS.tag))?.length;
      t = await setup({
        hooks: {
          tag: {
            // Outside the transaction: a read through the adapter does not
            // wait for (or deadlock on) an open transaction on SQLite.
            beforeCreate: async () => {
              order.push(`before:${await count()}`);
            },
            afterCreate: async () => {
              order.push(`after:${await count()}`);
            },
          },
        },
        events: { "tag.created": () => void order.push("event") },
      });
      await t.create("tag", { name: "VIP" });
      expect(order).toEqual(["before:0", "after:1", "event"]);
    });

    it("hooks can call the CRM API (no deadlock); nested calls run their own hooks", async () => {
      const order: string[] = [];
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup({
        hooks: {
          tag: {
            beforeCreate: async () => {
              await t?.create("company", { name: "From beforeCreate" });
            },
            afterCreate: async () => {
              await t?.create("company", { name: "From afterCreate" });
            },
          },
          company: {
            afterCreate: ({ company }) => void order.push((company as Rec).name as string),
          },
        },
      });
      await t.create("tag", { name: "VIP" });
      expect(order).toEqual(["From beforeCreate", "From afterCreate"]);
      expect(await t.rows(CRM_MODELS.company)).toHaveLength(2);
    });

    it("awaits async hooks and runs arrays in order", async () => {
      const order: string[] = [];
      const later = (label: string, ms: number) => async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        order.push(label);
      };
      const t = await setup({
        hooks: {
          tag: {
            beforeCreate: [later("before 1", 20), later("before 2", 0)],
            afterCreate: [later("after 1", 20), later("after 2", 0)],
          },
        },
        events: { "tag.created": () => void order.push("event") },
      });
      await t.create("tag", { name: "VIP" });
      expect(order).toEqual(["before 1", "before 2", "after 1", "after 2", "event"]);
    });
  });

  describe("before hooks", () => {
    const veto = () => {
      throw APIError.from("FORBIDDEN", { code: "VETOED", message: "Not today" });
    };

    it("a throw in beforeCreate aborts: nothing is written, no after hook, no event", async () => {
      const after = vi.fn();
      const event = vi.fn();
      const second = vi.fn();
      const t = await setup({
        hooks: { tag: { beforeCreate: [veto, second], afterCreate: after } },
        events: { "tag.created": event },
      });
      expect(await rejection(t.create("tag", { name: "VIP" }))).toEqual({
        status: "FORBIDDEN",
        code: "VETOED",
      });
      expect(await t.rows(CRM_MODELS.tag)).toEqual([]);
      expect(second).not.toHaveBeenCalled();
      expect(after).not.toHaveBeenCalled();
      expect(event).not.toHaveBeenCalled();
    });

    it("errors other than APIError propagate unchanged", async () => {
      const t = await setup({
        hooks: {
          company: {
            beforeCreate: () => {
              throw new TypeError("custom failure");
            },
          },
        },
      });
      await expect(t.create("company", { name: "Acme" })).rejects.toThrow("custom failure");
      expect(await t.rows(CRM_MODELS.company)).toEqual([]);
    });

    it("over HTTP, a hook error that is not an APIError is a 500 that does not leak its message", async () => {
      const t = await setup({
        hooks: {
          company: {
            beforeCreate: () => {
              throw new TypeError("secret detail");
            },
          },
        },
      });
      const headers = new Headers(t.owner.headers);
      headers.set("content-type", "application/json");
      const handler = (t.auth as unknown as { handler: (r: Request) => Promise<Response> }).handler;
      const response = await handler(
        new Request("http://localhost:3000/api/auth/crm/company/create", {
          method: "POST",
          headers,
          body: JSON.stringify({ name: "Acme" }),
        }),
      );
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain("secret detail");
      expect(await t.rows(CRM_MODELS.company)).toEqual([]);
    });

    it("a throw in beforeUpdate leaves the record unchanged", async () => {
      const after = vi.fn();
      const event = vi.fn();
      const t = await setup({
        hooks: { contact: { beforeUpdate: veto, afterUpdate: after } },
        events: { "contact.updated": event },
      });
      const contact = await t.create("contact", { firstName: "Ada" });
      expect(
        (await rejection(t.update("contact", { contactId: contact.id, firstName: "Grace" }))).code,
      ).toBe("VETOED");
      expect((await t.row("contact", contact.id))?.firstName).toBe("Ada");
      expect(after).not.toHaveBeenCalled();
      expect(event).not.toHaveBeenCalled();
    });

    it("a throw in beforeDelete keeps the record and everything it owns", async () => {
      const after = vi.fn();
      const t = await setup({ hooks: { deal: { beforeDelete: veto, afterDelete: after } } });
      const deal = await t.create("deal", { name: "Renewal" });
      await t.create("note", { dealId: deal.id, content: "Keep me" });
      expect((await rejection(t.remove("deal", { dealId: deal.id }))).code).toBe("VETOED");
      expect(await t.row("deal", deal.id)).not.toBeNull();
      expect(await t.rows(CRM_MODELS.note)).toHaveLength(1);
      expect(after).not.toHaveBeenCalled();
    });

    it("a hook can replace the input; the replacement is validated and stored", async () => {
      const event = vi.fn();
      const t = await setup({
        hooks: {
          tag: {
            beforeCreate: [
              ({ input }) => ({ ...(input as Args), name: `${(input as Args).name}!` }),
              ({ input }) => ({ ...(input as Args), color: "#ff0000" }),
            ],
          },
        },
        events: { "tag.created": event },
      });
      const body = { name: "VIP" };
      const tag = await t.create("tag", body);
      expect(tag).toMatchObject({ name: "VIP!", color: "#ff0000" });
      expect(event.mock.calls[0]?.[0]).toMatchObject({ tag: { name: "VIP!" } });
      expect(body).toEqual({ name: "VIP" }); // the caller's object is untouched
    });

    it("returning nothing keeps the input", async () => {
      const t = await setup({ hooks: { tag: { beforeCreate: async () => undefined } } });
      expect((await t.create("tag", { name: "VIP" })).name).toBe("VIP");
    });

    it("hook arguments are frozen copies", async () => {
      const outcomes: string[] = [];
      const attempt = (label: string, change: () => void) => {
        try {
          change();
          outcomes.push(`${label}: changed`);
        } catch (error) {
          outcomes.push(`${label}: ${(error as Error).constructor.name}`);
        }
      };
      const t = await setup({
        hooks: {
          tag: {
            beforeCreate: ({ input, ctx }) => {
              attempt("input", () => Object.assign(input as Args, { name: "Changed" }));
              attempt("ctx", () => Object.assign(ctx as Args, { scopeId: "b" }));
            },
            beforeUpdate: ({ tag }) => {
              attempt("record", () => Object.assign(tag as Args, { name: "Changed" }));
            },
            afterUpdate: ({ previous }) => {
              attempt("previous", () => Object.assign(previous as Args, { name: "Changed" }));
            },
          },
        },
      });
      const tag = await t.create("tag", { name: "VIP" });
      expect(tag.name).toBe("VIP");
      const updated = await t.update("tag", { tagId: tag.id, name: "VIP 2" });
      expect(updated.name).toBe("VIP 2");
      expect(outcomes).toEqual([
        "input: TypeError",
        "ctx: TypeError",
        "record: TypeError",
        "previous: TypeError",
      ]);
    });

    it("an invalid replacement is a 500 INVALID_HOOK_RESULT and nothing is written", async () => {
      // One instance for all cases: each instance is a new database on
      // PostgreSQL and MySQL, which is slow on CI runners.
      let result: unknown;
      const t = await setup({ hooks: { tag: { beforeCreate: () => result } } });
      for (result of [{ name: "" }, "VIP", [{ name: "VIP" }], { name: 42 }]) {
        expect(await rejection(t.create("tag", { name: "VIP" }))).toEqual({
          status: "INTERNAL_SERVER_ERROR",
          code: "INVALID_HOOK_RESULT",
        });
        expect(await t.rows(CRM_MODELS.tag)).toEqual([]);
      }
    });

    it("unknown fields in a replacement are stripped (no scope or id override)", async () => {
      const t = await setup({
        hooks: {
          tag: { beforeCreate: ({ input }) => ({ ...(input as Args), scopeId: "b", id: "x" }) },
        },
      });
      const tag = await t.create("tag", { name: "VIP" });
      expect(tag.scopeId).toBe("a");
      expect(tag.id).not.toBe("x");
    });

    it("a replaced create input is authorized like the original", async () => {
      const t = await setup({
        authorize: ({ action }) => action !== "contact:assign",
        hooks: {
          contact: {
            beforeCreate: ({ input, ctx }) => ({
              ...(input as Args),
              ownerUserId: (ctx as { userId: string }).userId,
            }),
          },
        },
      });
      expect((await rejection(t.create("contact", { firstName: "Ada" }))).status).toBe("FORBIDDEN");
      expect(await t.rows(CRM_MODELS.contact)).toEqual([]);
    });

    it("a replaced update input is validated, re-checked, and keeps the requested id", async () => {
      const t = await setup({
        hooks: {
          tag: {
            beforeUpdate: ({ input }) => ({
              ...(input as Args),
              tagId: other?.id,
              description: "set by a hook",
            }),
          },
        },
      });
      const tag = await t.create("tag", { name: "VIP" });
      const other: Rec | undefined = await t.create("tag", { name: "Other" });
      const updated = await t.update("tag", { tagId: tag.id, name: "VIP 2" });
      expect(updated).toMatchObject({ id: tag.id, name: "VIP 2", description: "set by a hook" });
      expect((await t.row("tag", other.id))?.name).toBe("Other");
    });

    it("a replaced update input is validated with the endpoint schema", async () => {
      const t = await setup({
        hooks: {
          contact: {
            beforeUpdate: ({ input }) => ({ ...(input as Args), lifecycleStage: "unknown" }),
          },
        },
      });
      const contact = await t.create("contact", { firstName: "Ada" });
      const failure = await rejection(
        t.update("contact", { contactId: contact.id, firstName: "A" }),
      );
      expect(failure.code).toBe("INVALID_HOOK_RESULT");
      expect((await t.row("contact", contact.id))?.firstName).toBe("Ada");
    });

    it("a hook can turn an update into a no-op", async () => {
      const after = vi.fn();
      const t = await setup({
        hooks: { tag: { beforeUpdate: () => ({}), afterUpdate: after } },
      });
      const tag = await t.create("tag", { name: "VIP" });
      const result = await t.update("tag", { tagId: tag.id, name: "Other" });
      expect(result.name).toBe("VIP");
      expect(after).not.toHaveBeenCalled();
    });
  });

  describe("after hooks", () => {
    it("a throwing after hook does not fail the request or stop later hooks and events", async () => {
      const second = vi.fn();
      const event = vi.fn();
      const t = await setup({
        hooks: {
          tag: {
            afterCreate: [
              () => {
                throw new Error("after hook broke");
              },
              async () => {
                throw new Error("async after hook broke");
              },
              second,
            ],
          },
        },
        events: { "tag.created": event },
      });
      const tag = await t.create("tag", { name: "VIP" });
      expect(tag.name).toBe("VIP");
      expect(await t.row("tag", tag.id)).not.toBeNull();
      expect(second).toHaveBeenCalledOnce();
      expect(event).toHaveBeenCalledOnce();
    });

    it("never run when the write fails", async () => {
      const before = vi.fn();
      const after = vi.fn();
      const t = await setup({
        hooks: { attribute: { beforeCreate: before, afterCreate: after } },
      });
      const body = { entityType: "contact", key: "plan", label: "Plan", type: "string" };
      await t.create("attribute", body);
      // The duplicate is found inside the write transaction, which rolls back.
      expect((await rejection(t.create("attribute", body))).code).toBe("DUPLICATE_ATTRIBUTE");
      expect(before).toHaveBeenCalledTimes(2);
      expect(after).toHaveBeenCalledTimes(1);
      expect(await t.rows(CRM_MODELS.attributeDefinition)).toHaveLength(1);
    });

    it("never run when a compare-and-set update loses", async () => {
      const after = vi.fn();
      const t = await setup({
        hooks: {
          activity: {
            // Another request completes the task between the read and the write.
            beforeUpdate: async ({ activity }) => {
              await t?.db.update({
                model: CRM_MODELS.activityRecord,
                where: [{ field: "id", value: (activity as Rec).id }],
                update: { status: "completed" },
              });
            },
            afterUpdate: after,
          },
        },
      });
      const task = await t.create("activity", { type: "task", title: "Call back" });
      expect(
        (await rejection(t.update("activity", { activityId: task.id, status: "cancelled" }))).code,
      ).toBe("STATUS_CONFLICT");
      expect(after).not.toHaveBeenCalled();
    });
  });

  describe("webhooks and the outbox", () => {
    it("a vetoed write records no outbox row; a replaced input is what is sent", async () => {
      let veto = false;
      const t = await setup({
        webhooks: true,
        hooks: {
          tag: {
            beforeCreate: ({ input }) => {
              if (veto) throw APIError.from("FORBIDDEN", { code: "VETOED", message: "No" });
              return { ...(input as Args), name: "Rewritten" };
            },
          },
        },
      });
      await t.call("crmCreateWebhook", { url: "https://hooks.example.com/crm", events: ["*"] });
      await t.create("tag", { name: "VIP" });
      veto = true;
      await rejection(t.create("tag", { name: "Second" }));
      const outbox = await t.rows<{ event: string; payload: unknown }>(CRM_MODELS.outbox);
      expect(outbox.map((row) => row.event)).toEqual(["tag.created"]);
      const payload = JSON.parse(decodeOutboxPayload(outbox[0]?.payload));
      expect(payload.tag.name).toBe("Rewritten");
    });

    it("after hooks add no events of their own", async () => {
      const t = await setup({
        webhooks: true,
        hooks: { tag: { afterCreate: () => undefined, afterUpdate: () => undefined } },
      });
      await t.call("crmCreateWebhook", { url: "https://hooks.example.com/crm", events: ["*"] });
      const tag = await t.create("tag", { name: "VIP" });
      await t.update("tag", { tagId: tag.id, name: "VIP 2" });
      const outbox = await t.rows<{ event: string }>(CRM_MODELS.outbox);
      expect(outbox.map((row) => row.event).sort()).toEqual(["tag.created", "tag.updated"]);
    });
  });

  describe("scope", () => {
    it("ctx carries the resolved scope; records are the caller's scope's", async () => {
      const seen: { scope: unknown; record: unknown }[] = [];
      const t = await setup({
        hooks: {
          company: {
            afterCreate: ({ ctx, company }) => {
              seen.push({
                scope: (ctx as { scopeId: string }).scopeId,
                record: (company as Rec).scopeId,
              });
            },
          },
        },
      });
      await t.create("company", { name: "A" }, t.inScope("a"));
      await t.create("company", { name: "B" }, t.inScope("b"));
      expect(seen).toEqual([
        { scope: "a", record: "a" },
        { scope: "b", record: "b" },
      ]);
    });

    it("a record of another scope never reaches a hook", async () => {
      const before = vi.fn();
      const t = await setup({ hooks: { company: { beforeUpdate: before, beforeDelete: before } } });
      const company = await t.create("company", { name: "A" }, t.inScope("a"));
      const other = t.inScope("b");
      expect(
        (await rejection(t.update("company", { companyId: company.id, name: "X" }, other))).code,
      ).toBe("COMPANY_NOT_FOUND");
      expect((await rejection(t.remove("company", { companyId: company.id }, other))).code).toBe(
        "COMPANY_NOT_FOUND",
      );
      expect(before).not.toHaveBeenCalled();
    });

    it("a hook runs after authorization: a denied caller never reaches it", async () => {
      const before = vi.fn();
      const t = await setup({
        authorize: ({ action }) => action !== "tag:create",
        hooks: { tag: { beforeCreate: before } },
      });
      expect((await rejection(t.create("tag", { name: "VIP" }))).status).toBe("FORBIDDEN");
      expect(before).not.toHaveBeenCalled();
    });
  });

  describe("operation hooks", () => {
    /** Hooks that record `{ key, args }` for the given names of one resource. */
    function spy(resource: string, names: string[]) {
      const calls: { key: string; args: Args }[] = [];
      const hooks: Record<string, AnyHook> = {};
      for (const name of names) {
        hooks[name] = (args) => void calls.push({ key: name, args });
      }
      return { calls, hooks: { [resource]: hooks }, keys: () => calls.map((c) => c.key) };
    }
    const veto = () => {
      throw APIError.from("FORBIDDEN", { code: "VETOED", message: "No" });
    };

    it("deal stage moves: beforeMoveStage / afterMoveStage with from, to and previous", async () => {
      const r = spy("deal", ["beforeMoveStage", "afterMoveStage", "beforeUpdate", "afterUpdate"]);
      const won = vi.fn();
      const t = await setup({ hooks: r.hooks, events: { "deal.won": won } });
      const deal = await t.create("deal", { name: "Renewal" });
      await t.call("crmMoveDealStage", { dealId: deal.id, stage: "won" });
      expect(r.keys()).toEqual(["beforeMoveStage", "afterMoveStage"]);
      const [before, after] = r.calls.map((c) => c.args);
      expect(before).toEqual({
        deal: expect.objectContaining({ id: deal.id, stage: "open" }),
        from: "open",
        to: "won",
        ctx: { resource: "deal", operation: "moveStage", scopeId: "a", userId: t.owner.id },
      });
      expect(after).toMatchObject({
        deal: { id: deal.id, stage: "won", status: "won" },
        previous: { id: deal.id, stage: "open" },
        from: "open",
        to: "won",
        ctx: { operation: "moveStage" },
      });
      expect(won).toHaveBeenCalledOnce();
      // A move to the current stage is a no-op: no hooks.
      await t.call("crmMoveDealStage", { dealId: deal.id, stage: "won" });
      expect(r.keys()).toHaveLength(2);
    });

    it("a beforeMoveStage veto keeps the stage and emits nothing", async () => {
      const won = vi.fn();
      const after = vi.fn();
      const t = await setup({
        hooks: { deal: { beforeMoveStage: veto, afterMoveStage: after } },
        events: { "deal.won": won },
      });
      const deal = await t.create("deal", { name: "Renewal" });
      expect(
        (await rejection(t.call("crmMoveDealStage", { dealId: deal.id, stage: "won" }))).code,
      ).toBe("VETOED");
      expect((await t.row("deal", deal.id))?.stage).toBe("open");
      expect(won).not.toHaveBeenCalled();
      expect(after).not.toHaveBeenCalled();
    });

    it("contact ↔ user links: link and unlink hooks", async () => {
      const r = spy("contact", [
        "beforeLinkUser",
        "afterLinkUser",
        "beforeUnlinkUser",
        "afterUnlinkUser",
      ]);
      const t = await setup({ hooks: r.hooks });
      const user = await t.signUp("linked@example.com");
      const contact = await t.create("contact", { firstName: "Ada" });
      await t.call("crmLinkContactUser", { contactId: contact.id, userId: user.id });
      await t.call("crmLinkContactUser", { contactId: contact.id, userId: user.id }); // no-op
      await t.call("crmUnlinkContactUser", { contactId: contact.id });
      await t.call("crmUnlinkContactUser", { contactId: contact.id }); // no-op
      expect(r.keys()).toEqual([
        "beforeLinkUser",
        "afterLinkUser",
        "beforeUnlinkUser",
        "afterUnlinkUser",
      ]);
      expect(r.calls[0]?.args).toMatchObject({
        contact: { id: contact.id, linkedUserId: null },
        userId: user.id,
        ctx: { operation: "linkUser" },
      });
      expect(r.calls[1]?.args).toMatchObject({
        contact: { id: contact.id, linkedUserId: user.id },
        userId: user.id,
      });
      expect(r.calls[3]?.args).toMatchObject({
        contact: { id: contact.id, linkedUserId: null },
        userId: user.id,
        ctx: { operation: "unlinkUser" },
      });
    });

    it("a beforeLinkUser veto leaves the contact unlinked", async () => {
      const t = await setup({ hooks: { contact: { beforeLinkUser: veto } } });
      const user = await t.signUp("linked@example.com");
      const contact = await t.create("contact", { firstName: "Ada" });
      expect(
        (await rejection(t.call("crmLinkContactUser", { contactId: contact.id, userId: user.id })))
          .code,
      ).toBe("VETOED");
      expect((await t.row("contact", contact.id))?.linkedUserId ?? null).toBeNull();
    });

    it("deal ↔ contact links: link and unlink hooks", async () => {
      const r = spy("deal", [
        "beforeLinkContact",
        "afterLinkContact",
        "beforeUnlinkContact",
        "afterUnlinkContact",
      ]);
      const t = await setup({ hooks: r.hooks });
      const deal = await t.create("deal", { name: "Renewal" });
      const contact = await t.create("contact", { firstName: "Ada" });
      const link = await t.call("crmLinkDealContact", {
        dealId: deal.id,
        contactId: contact.id,
        role: "champion",
      });
      await t.call("crmUnlinkDealContact", { dealId: deal.id, contactId: contact.id });
      await t.call("crmUnlinkDealContact", { dealId: deal.id, contactId: contact.id }); // gone
      expect(r.keys()).toEqual([
        "beforeLinkContact",
        "afterLinkContact",
        "beforeUnlinkContact",
        "afterUnlinkContact",
        "beforeUnlinkContact",
      ]);
      expect(r.calls[0]?.args).toMatchObject({
        deal: { id: deal.id },
        contactId: contact.id,
        role: "champion",
        ctx: { operation: "linkContact" },
      });
      expect(r.calls[1]?.args).toMatchObject({
        deal: { id: deal.id },
        contactId: contact.id,
        link: { id: link.id, role: "champion" },
      });
      expect(r.calls[3]?.args).toMatchObject({
        deal: { id: deal.id },
        contactId: contact.id,
        ctx: { operation: "unlinkContact" },
      });
    });

    it("a beforeLinkContact veto writes no link", async () => {
      const t = await setup({ hooks: { deal: { beforeLinkContact: veto } } });
      const deal = await t.create("deal", { name: "Renewal" });
      const contact = await t.create("contact", { firstName: "Ada" });
      expect(
        (await rejection(t.call("crmLinkDealContact", { dealId: deal.id, contactId: contact.id })))
          .code,
      ).toBe("VETOED");
      expect(await t.rows(CRM_MODELS.dealContact)).toEqual([]);
    });

    it("tag assignments: assign and unassign hooks; after hooks only when something changed", async () => {
      const r = spy("tag", ["beforeAssign", "afterAssign", "beforeUnassign", "afterUnassign"]);
      const t = await setup({ hooks: r.hooks });
      const tag = await t.create("tag", { name: "VIP" });
      const contact = await t.create("contact", { firstName: "Ada" });
      const target = { tagId: tag.id, entityType: "contact", entityId: contact.id };
      const assignment = await t.call("crmAssignTag", target);
      await t.call("crmAssignTag", target); // already assigned
      await t.call("crmUnassignTag", target);
      await t.call("crmUnassignTag", target); // already removed
      expect(r.keys()).toEqual([
        "beforeAssign",
        "afterAssign",
        "beforeAssign",
        "beforeUnassign",
        "afterUnassign",
        "beforeUnassign",
      ]);
      expect(r.calls[0]?.args).toMatchObject({
        tag: { id: tag.id, name: "VIP" },
        entityType: "contact",
        entityId: contact.id,
        ctx: { operation: "assign" },
      });
      expect(r.calls[1]?.args).toMatchObject({
        assignment: { id: assignment.id, tagId: tag.id, entityId: contact.id },
      });
      expect(r.calls[4]?.args).toMatchObject({ ctx: { operation: "unassign" } });
    });

    it("a beforeAssign veto writes no assignment", async () => {
      const t = await setup({ hooks: { tag: { beforeAssign: veto } } });
      const tag = await t.create("tag", { name: "VIP" });
      const contact = await t.create("contact", { firstName: "Ada" });
      expect(
        (
          await rejection(
            t.call("crmAssignTag", { tagId: tag.id, entityType: "contact", entityId: contact.id }),
          )
        ).code,
      ).toBe("VETOED");
      expect(await t.rows(CRM_MODELS.contactTag)).toEqual([]);
    });

    it("server-side tracking: beforeTrack / afterTrack run without a session (userId null)", async () => {
      const r = spy("activity", ["beforeTrack", "afterTrack"]);
      const t = await setup({ hooks: r.hooks });
      const contact = await t.create("contact", { firstName: "Ada" });
      const api = t.auth as unknown as { api: { crmTrackActivity: Endpoint } };
      const track = (type: string) =>
        api.api.crmTrackActivity({
          body: { scopeId: "a", contactId: contact.id, type, properties: { seats: 3 } },
        } as never);
      const entry = await track("feature_used");
      expect(r.calls[0]?.args).toEqual({
        input: expect.objectContaining({
          contactId: contact.id,
          type: "feature_used",
          properties: { seats: 3 },
        }),
        ctx: { resource: "activity", operation: "track", scopeId: "a", userId: null },
      });
      expect(r.calls[1]?.args).toMatchObject({
        activity: { id: entry.id, type: "feature_used" },
        ctx: { userId: null },
      });
    });

    it("a beforeTrack veto writes no timeline entry", async () => {
      const t = await setup({ hooks: { activity: { beforeTrack: veto } } });
      const contact = await t.create("contact", { firstName: "Ada" });
      const api = t.auth as unknown as { api: { crmTrackActivity: Endpoint } };
      const before = (await t.rows(CRM_MODELS.activity)).length;
      expect(
        (
          await rejection(
            api.api.crmTrackActivity({
              body: { scopeId: "a", contactId: contact.id, type: "feature_used" },
            } as never),
          )
        ).code,
      ).toBe("VETOED");
      expect(await t.rows(CRM_MODELS.activity)).toHaveLength(before);
    });

    it("operation hooks add no events of their own", async () => {
      const run = async (hooks?: Record<string, Record<string, AnyHook>>) => {
        const t = await setup({ webhooks: true, ...(hooks ? { hooks } : {}) });
        await t.call("crmCreateWebhook", { url: "https://hooks.example.com/crm", events: ["*"] });
        const deal = await t.create("deal", { name: "Renewal" });
        const tag = await t.create("tag", { name: "VIP" });
        await t.call("crmMoveDealStage", { dealId: deal.id, stage: "won" });
        await t.call("crmAssignTag", { tagId: tag.id, entityType: "deal", entityId: deal.id });
        const outbox = await t.rows<{ event: string }>(CRM_MODELS.outbox);
        return outbox.map((row) => row.event).sort();
      };
      const none = () => undefined;
      const withHooks = await run({
        deal: { beforeMoveStage: none, afterMoveStage: none },
        tag: { beforeAssign: none, afterAssign: none },
      });
      expect(withHooks).toEqual(await run());
      expect(withHooks).toContain("deal.won");
      expect(withHooks).toContain("tag.assigned");
    });
  });

  describe("concurrent writes after a before hook (optimistic concurrency)", () => {
    /**
     * A write by "another request" between the hook and the write, as every
     * CRM write leaves it: the version incremented. `updatedAt` is left as
     * it was, as for two writes in the same millisecond.
     */
    const later = (record: unknown) => ({
      version: Number((record as Rec).version ?? 0) + 1,
    });

    it("an update whose record changed after beforeUpdate is 409 RECORD_CONFLICT", async () => {
      const after = vi.fn();
      const updated = vi.fn();
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup({
        hooks: {
          deal: {
            beforeUpdate: async ({ deal }) => {
              await t?.db.update({
                model: CRM_MODELS.deal,
                where: [{ field: "id", value: (deal as Rec).id }],
                update: { name: "Changed elsewhere", ...later(deal) },
              });
            },
            afterUpdate: after,
          },
        },
        events: { "deal.updated": updated },
      });
      const deal = await t.create("deal", { name: "Renewal" });
      expect((await rejection(t.update("deal", { dealId: deal.id, amount: 10 }))).code).toBe(
        "RECORD_CONFLICT",
      );
      const row = await t.row("deal", deal.id);
      expect(row?.name).toBe("Changed elsewhere");
      expect(row?.amount ?? null).toBeNull();
      expect(after).not.toHaveBeenCalled();
      expect(updated).not.toHaveBeenCalled();
    });

    it("an unchanged record is written normally", async () => {
      const t = await setup({ hooks: { deal: { beforeUpdate: async () => undefined } } });
      const deal = await t.create("deal", { name: "Renewal" });
      const updated = await t.update("deal", { dealId: deal.id, name: "Renewal 2" });
      expect(updated.name).toBe("Renewal 2");
      // Twice in a row: the second update sees the first one's version.
      expect((await t.update("deal", { dealId: deal.id, name: "Renewal 3" })).name).toBe(
        "Renewal 3",
      );
    });

    it.each(OPERATIONS)("$resource: update and delete are guarded", async (op) => {
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      const touch = async (record: unknown) => {
        await t?.db.update({
          model: MODEL[op.resource] as string,
          where: [{ field: "id", value: (record as Rec).id }],
          update: later(record),
        });
      };
      t = await setup({
        hooks: {
          [op.resource]: {
            beforeUpdate: (args: Args) => touch(args[op.resource]),
            beforeDelete: (args: Args) => touch(args[op.resource]),
          },
        },
      });
      const created = await t.create(op.resource, op.create);
      expect(
        (await rejection(t.update(op.resource, { [op.idField]: created.id, ...op.update }))).code,
      ).toBe("RECORD_CONFLICT");
      expect((await rejection(t.remove(op.resource, { [op.idField]: created.id }))).code).toBe(
        "RECORD_CONFLICT",
      );
      expect(await t.row(op.resource, created.id)).not.toBeNull();
    });

    it("a delete whose record changed after beforeDelete deletes nothing", async () => {
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup({
        hooks: {
          deal: {
            beforeDelete: async ({ deal }) => {
              await t?.db.update({
                model: CRM_MODELS.deal,
                where: [{ field: "id", value: (deal as Rec).id }],
                update: later(deal),
              });
            },
          },
        },
      });
      const deal = await t.create("deal", { name: "Renewal" });
      await t.create("note", { dealId: deal.id, content: "Keep me" });
      expect((await rejection(t.remove("deal", { dealId: deal.id }))).code).toBe("RECORD_CONFLICT");
      expect(await t.row("deal", deal.id)).not.toBeNull();
      expect(await t.rows(CRM_MODELS.note)).toHaveLength(1);
    });

    it("stage moves: a changed deal is RECORD_CONFLICT, a moved stage stays STAGE_CONFLICT", async () => {
      let mode: "touch" | "move" = "touch";
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup({
        hooks: {
          deal: {
            beforeMoveStage: async ({ deal }) => {
              await t?.db.update({
                model: CRM_MODELS.deal,
                where: [{ field: "id", value: (deal as Rec).id }],
                update:
                  mode === "touch"
                    ? { amount: 5, ...later(deal) }
                    : { stage: "lost", status: "lost", ...later(deal) },
              });
            },
          },
        },
      });
      const deal = await t.create("deal", { name: "Renewal" });
      const move = () => t?.call("crmMoveDealStage", { dealId: deal.id, stage: "won" });
      expect((await rejection(move() as Promise<Rec>)).code).toBe("RECORD_CONFLICT");
      expect((await t.row("deal", deal.id))?.stage).toBe("open");
      mode = "move";
      expect((await rejection(move() as Promise<Rec>)).code).toBe("STAGE_CONFLICT");
      expect((await t.row("deal", deal.id))?.stage).toBe("lost");
    });

    it("links: a contact changed after beforeLinkUser is RECORD_CONFLICT", async () => {
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup({
        hooks: {
          contact: {
            beforeLinkUser: async ({ contact }) => {
              await t?.db.update({
                model: CRM_MODELS.contact,
                where: [{ field: "id", value: (contact as Rec).id }],
                update: { jobTitle: "CTO", ...later(contact) },
              });
            },
          },
        },
      });
      const user = await t.signUp("linked@example.com");
      const contact = await t.create("contact", { firstName: "Ada" });
      expect(
        (await rejection(t.call("crmLinkContactUser", { contactId: contact.id, userId: user.id })))
          .code,
      ).toBe("RECORD_CONFLICT");
      expect((await t.row("contact", contact.id))?.linkedUserId ?? null).toBeNull();
    });

    it("a competing CRM update in the same millisecond is detected (version, not updatedAt)", async () => {
      // Regression (0.1.3 review): the guard compared `updatedAt`, so a write
      // in the same millisecond as the hook's load went unnoticed. The clock
      // is frozen: both writes store the same `updatedAt`.
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-01T12:00:00.000Z") });
      try {
        let competing = true;
        let t: Awaited<ReturnType<typeof setup>> | undefined;
        t = await setup({
          hooks: {
            deal: {
              beforeUpdate: async ({ deal }) => {
                if (!competing) return;
                competing = false; // the competing request's own hook passes
                await t?.update("deal", { dealId: (deal as Rec).id, amount: 5 });
              },
            },
          },
        });
        const deal = await t.create("deal", { name: "Renewal" });
        expect(deal.version).toBe(0);
        const failure = await rejection(t.update("deal", { dealId: deal.id, name: "Mine" }));
        expect(failure).toEqual({ status: "CONFLICT", code: "RECORD_CONFLICT" });
        const row = await t.row("deal", deal.id);
        expect(row).toMatchObject({ name: "Renewal", amount: 5, version: 1 });
        expect(new Date(row?.updatedAt as Date).getTime()).toBe(
          new Date(deal.updatedAt as Date).getTime(),
        );
        // A retry with the current state succeeds.
        expect(await t.update("deal", { dealId: deal.id, name: "Mine" })).toMatchObject({
          name: "Mine",
          amount: 5,
          version: 2,
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("a reference cleared because the referenced record was deleted is detected", async () => {
      // Deleting a company clears `companyId` of its contacts (`set null`);
      // on SQL databases the foreign key may do it without any CRM write, so
      // the guard also compares those reference fields.
      let competing = true;
      let t: Awaited<ReturnType<typeof setup>> | undefined;
      t = await setup({
        hooks: {
          contact: {
            beforeUpdate: async ({ contact }) => {
              if (!competing) return;
              competing = false;
              await t?.remove("company", { companyId: (contact as Rec).companyId as string });
            },
          },
        },
      });
      const company = await t.create("company", { name: "Acme" });
      const contact = await t.create("contact", { firstName: "Ada", companyId: company.id });
      expect(
        (await rejection(t.update("contact", { contactId: contact.id, jobTitle: "CTO" }))).code,
      ).toBe("RECORD_CONFLICT");
      const row = await t.row("contact", contact.id);
      expect(row?.companyId ?? null).toBeNull();
      expect(row?.jobTitle ?? null).toBeNull();
    });

    it("every write of a hooked record increments its version by one", async () => {
      const t = await setup({ hooks: { deal: { beforeUpdate: () => undefined } } });
      const deal = await t.create("deal", { name: "Renewal" });
      expect(deal.version).toBe(0);
      expect((await t.update("deal", { dealId: deal.id, amount: 1 })).version).toBe(1);
      expect((await t.call("crmMoveDealStage", { dealId: deal.id, stage: "won" })).version).toBe(2);
      expect((await t.row("deal", deal.id))?.version).toBe(2);
    });

    it("without before hooks nothing is guarded: after hooks alone change nothing", async () => {
      // A write between load and write is invisible without a before hook:
      // the operation behaves exactly as it does without hooks.
      const t = await setup({ hooks: { deal: { afterUpdate: () => undefined } } });
      const deal = await t.create("deal", { name: "Renewal" });
      await t.db.update({
        model: CRM_MODELS.deal,
        where: [{ field: "id", value: deal.id }],
        update: later(deal),
      });
      expect((await t.update("deal", { dealId: deal.id, name: "Renewal 2" })).name).toBe(
        "Renewal 2",
      );
    });
  });

  describe("multiple hooks and rejections", () => {
    it("an async rejection in the second before hook stops the third; nothing is written", async () => {
      const order: string[] = [];
      const t = await setup({
        hooks: {
          company: {
            beforeCreate: [
              async () => void order.push("first"),
              async () => {
                order.push("second");
                await Promise.reject(APIError.from("CONFLICT", { code: "TAKEN", message: "x" }));
              },
              async () => void order.push("third"),
            ],
          },
        },
      });
      expect((await rejection(t.create("company", { name: "Acme" }))).code).toBe("TAKEN");
      expect(order).toEqual(["first", "second"]);
      expect(await t.rows(CRM_MODELS.company)).toEqual([]);
    });

    it("an after hook that rejects after a delay does not delay or fail later hooks", async () => {
      const order: string[] = [];
      const t = await setup({
        hooks: {
          tag: {
            afterDelete: [
              async () => {
                await new Promise((resolve) => setTimeout(resolve, 10));
                order.push("first");
                throw new Error("late failure");
              },
              () => void order.push("second"),
            ],
          },
        },
      });
      const tag = await t.create("tag", { name: "VIP" });
      expect(await t.remove("tag", { tagId: tag.id })).toEqual({ success: true });
      expect(order).toEqual(["first", "second"]);
    });
  });
});

describe("a concurrent link of the same user (roadmap P-15)", () => {
  /**
   * Deterministic replay of the race: a memory adapter that, at the
   * post-commit "is this the only linked contact" check, first inserts a
   * second contact linked to the same user, as a concurrent request would.
   */
  async function instance(hooks: CrmHooks) {
    const tables: Record<string, Record<string, unknown>[]> = {
      user: [],
      session: [],
      account: [],
      verification: [],
      crmContact: [],
      crmContactTag: [],
    };
    let race = false;
    const database = (options: unknown) => {
      const adapter = (memoryAdapter(tables) as (o: unknown) => DBAdapter)(options);
      return new Proxy(adapter, {
        get(target, key, receiver) {
          if (key !== "findMany") return Reflect.get(target, key, receiver);
          return async (query: { model: string; where?: { field: string; value: unknown }[] }) => {
            const userId = query.where?.find((w) => w.field === "linkedUserId")?.value;
            if (race && query.model === "crmContact" && userId) {
              race = false;
              const own = tables.crmContact?.find((row) => row.linkedUserId === userId);
              tables.crmContact?.push({ ...own, id: "competing-contact" });
            }
            return target.findMany(query as never);
          };
        },
      });
    };
    const auth = betterAuth({
      database: database as never,
      emailAndPassword: { enabled: true },
      plugins: [crm({ authorize: () => true, hooks })],
    });
    const response = await auth.api.signUpEmail({
      body: { email: "race@example.com", password: "password1234", name: "Race" },
      asResponse: true,
    });
    const { user } = (await response.clone().json()) as { user: { id: string } };
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    return {
      auth,
      tables,
      userId: user.id,
      headers: new Headers({ cookie }),
      arm: () => {
        race = true;
      },
    };
  }

  it("a create that loses the race is undone: 409, no after hooks, only the winner remains", async () => {
    const afterCreate = vi.fn();
    const beforeCreate = vi.fn();
    const t = await instance({ contact: { beforeCreate, afterCreate } });
    t.arm();
    const failure = await rejection(
      t.auth.api.crmCreateContact({
        body: { firstName: "Ada", linkedUserId: t.userId },
        headers: t.headers,
      }),
    );
    expect(failure).toEqual({ status: "CONFLICT", code: "USER_ALREADY_LINKED" });
    expect(beforeCreate).toHaveBeenCalledOnce();
    expect(afterCreate).not.toHaveBeenCalled();
    expect(t.tables.crmContact?.map((row) => row.id)).toEqual(["competing-contact"]);
  });

  it("a link that loses the race is undone: 409, no afterLinkUser", async () => {
    const afterLinkUser = vi.fn();
    const t = await instance({ contact: { afterLinkUser } });
    const contact = await t.auth.api.crmCreateContact({
      body: { firstName: "Ada" },
      headers: t.headers,
    });
    t.arm();
    const failure = await rejection(
      t.auth.api.crmLinkContactUser({
        body: { contactId: contact.id, userId: t.userId },
        headers: t.headers,
      }),
    );
    expect(failure).toEqual({ status: "CONFLICT", code: "USER_ALREADY_LINKED" });
    expect(afterLinkUser).not.toHaveBeenCalled();
    const own = t.tables.crmContact?.find((row) => row.id === contact.id);
    expect(own?.linkedUserId ?? null).toBeNull();
  });
});

describe("hook failure logging", () => {
  async function instance(hooks: CrmHooks) {
    const log = vi.fn();
    const auth = betterAuth({
      database: memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
        crmContact: [],
        crmTag: [],
        crmContactTag: [],
      }),
      emailAndPassword: { enabled: true },
      logger: { log },
      plugins: [crm({ tags: true, authorize: () => true, hooks })],
    });
    const response = await auth.api.signUpEmail({
      body: { email: "ops@example.com", password: "password1234", name: "Ops" },
      asResponse: true,
    });
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    return { auth, log, headers: new Headers({ cookie }) };
  }

  it("a failing after hook is logged with its resource and name, never the record", async () => {
    const t = await instance({
      tag: {
        afterCreate: () => {
          throw new Error("after hook broke");
        },
      },
    });
    await t.auth.api.crmCreateTag({ body: { name: "Secret-Tag-Name" }, headers: t.headers });
    expect(t.log).toHaveBeenCalledWith(
      "error",
      '[crm] the "tag.afterCreate" hook threw',
      expect.objectContaining({ message: "after hook broke" }),
    );
    expect(JSON.stringify(t.log.mock.calls)).not.toContain("Secret-Tag-Name");
  });

  it("an invalid replacement logs only the field paths, never the values", async () => {
    const t = await instance({
      tag: { beforeCreate: () => ({ name: "", description: "Sensitive-Value" }) },
    });
    await rejection(t.auth.api.crmCreateTag({ body: { name: "VIP" }, headers: t.headers }));
    const logged = JSON.stringify(t.log.mock.calls);
    expect(logged).toContain('the \\"tag.beforeCreate\\" hook returned invalid input');
    expect(logged).toContain("name");
    expect(logged).not.toContain("Sensitive-Value");
  });

  it("a before-hook error is not logged by the CRM: the caller gets it", async () => {
    const t = await instance({
      tag: {
        beforeCreate: () => {
          throw APIError.from("BAD_REQUEST", { code: "NO_TAGS_TODAY", message: "No" });
        },
      },
    });
    expect(
      (await rejection(t.auth.api.crmCreateTag({ body: { name: "VIP" }, headers: t.headers })))
        .code,
    ).toBe("NO_TAGS_TODAY");
    expect(JSON.stringify(t.log.mock.calls)).not.toContain("hook");
  });
});

describe("hook configuration", () => {
  const invalid: [string, unknown, Record<string, unknown>][] = [
    ["not an object", "nope", { tags: true }],
    ["an unknown resource", { invoice: {} }, { tags: true }],
    ["a resource whose module is off", { deal: {} }, { tags: true }],
    ["an unknown hook name", { tag: { beforeSave: () => undefined } }, { tags: true }],
    ["a non-function hook", { tag: { beforeCreate: "nope" } }, { tags: true }],
    ["a non-function in a list", { tag: { afterCreate: [() => undefined, 1] } }, { tags: true }],
    ["a resource entry that is not an object", { tag: () => undefined }, { tags: true }],
    [
      "an operation hook of another resource",
      { tag: { beforeMoveStage: () => undefined } },
      { tags: true },
    ],
    ["a stage hook on notes", { note: { afterMoveStage: () => undefined } }, { notes: true }],
    [
      "a link hook on companies",
      { company: { beforeLinkUser: () => undefined } },
      { companies: true },
    ],
  ];

  it.each(invalid)("rejects %s", (_label, hooks, options) => {
    expect(() => crm({ ...options, hooks } as never)).toThrow(CrmConfigurationError);
  });

  it("accepts every operation hook on its own resource", () => {
    const none = () => undefined;
    expect(() =>
      crm({
        deals: true,
        tags: true,
        activities: true,
        lifecycle,
        hooks: {
          contact: { beforeLinkUser: none, afterUnlinkUser: none },
          deal: { beforeMoveStage: none, afterLinkContact: none, beforeUnlinkContact: none },
          tag: { beforeAssign: none, afterUnassign: none },
          activity: { beforeTrack: none, afterTrack: none },
        },
      }),
    ).not.toThrow();
  });

  it("names the invalid hook and its resource in the error", () => {
    expect(() =>
      crm({ tags: true, hooks: { tag: { beforeMoveStage: () => undefined } } } as never),
    ).toThrow(/tag.*beforeMoveStage|beforeMoveStage.*tag/);
  });

  it("accepts undefined entries and contacts hooks with only the contacts module", () => {
    expect(() =>
      crm({ hooks: { contact: { beforeCreate: undefined, afterCreate: [] } } }),
    ).not.toThrow();
  });
});
