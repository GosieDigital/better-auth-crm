import { betterAuth } from "better-auth";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_MODELS,
  CRM_WEBHOOK_HEADERS,
  type CrmAuthorize,
  type CrmScopeOptions,
  type CrmWebhookOptions,
  type CrmWebhookRequest,
  type CrmWebhookResponse,
  type CrmWebhookTransport,
  crm,
  verifyCrmWebhookSignature,
} from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { getCrmWebhookStats, pruneCrmWebhookEvents } from "../../src/modules/webhooks/maintenance";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Webhooks: management endpoints, the transactional outbox, the dispatcher
 * (fan-out, signing, retries, leases, concurrency) and scope isolation,
 * through the real endpoints on every configured database and the memory
 * adapter. Requests go to an in-process transport (`Receiver`); the Node
 * transport itself is covered by tests/unit/webhook-transport.test.ts.
 */

const scope: CrmScopeOptions = {
  resolve: ({ headers }) => headers?.get("x-scope") ?? "a",
  isUserInScope: () => true,
};

const typed = () => betterAuth({ plugins: [crm({ tags: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

const URL_A = "https://hooks.example.com/crm";

/** An in-process receiver: records requests, answers with `respond`. */
class Receiver {
  requests: CrmWebhookRequest[] = [];
  respond: (request: CrmWebhookRequest) => Promise<CrmWebhookResponse> | CrmWebhookResponse =
    () => ({
      status: 200,
    });
  transport: CrmWebhookTransport = async (request) => {
    this.requests.push(request);
    return this.respond(request);
  };
  bodies() {
    return this.requests.map((r) => JSON.parse(r.body) as Record<string, unknown>);
  }
}

describe.each(getTestKinds())("webhooks on %s", (kind) => {
  /**
   * Whether this test database runs real transactions. Better Auth 1.6's
   * test instances do not (its `getTestInstance` passes a raw SQLite
   * database or a Kysely instance without `transaction: true`), and `crm()`
   * then refuses the default transactional outbox — the suite runs in
   * `"best-effort"` mode there. Better Auth ≥ 1.7 runs them everywhere.
   */
  let atomic: Promise<boolean> | undefined;
  const runsTransactions = () => {
    atomic ??= createCrmWorld<Auth>(kind, crm({ tags: true })).then(async (world) => {
      const { adapter } = await (
        world.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> }
      ).$context;
      return adapter.transaction(async (trx) => (trx as unknown) !== adapter);
    });
    return atomic;
  };

  async function setup(
    input: {
      authorize?: CrmAuthorize;
      webhooks?: Omit<CrmWebhookOptions, "transport">;
      events?: Record<string, () => void>;
    } = {},
  ) {
    const receiver = new Receiver();
    const webhookOptions: CrmWebhookOptions = {
      ...((await runsTransactions()) ? {} : { outbox: "best-effort" as const }),
      ...input.webhooks,
      transport: receiver.transport,
    };
    const pluginOptions = {
      tags: true,
      scope,
      authorize: input.authorize ?? (() => true),
      webhooks: webhookOptions,
      ...(input.events ? { events: input.events } : {}),
    };
    const world = await createCrmWorld<Auth>(kind, crm(pluginOptions as never));
    const owner = await world.signUp("owner@example.com");
    const api = world.auth.api;
    const headers = owner.headers;
    const inScope = (id: string) => {
      const h = new Headers(headers);
      h.set("x-scope", id);
      return h;
    };
    const context = await (
      world.auth as unknown as { $context: Promise<{ secret: string; adapter: DBAdapter }> }
    ).$context;
    const resolved = resolveCrmOptions(pluginOptions as never);
    /** A dispatcher run with an injectable clock. */
    const dispatch = (
      options: { limit?: number; concurrency?: number; scopeId?: string } = {},
      now?: () => Date,
    ) =>
      dispatchCrmWebhooks(
        {
          adapter: world.db,
          options: resolved,
          authSecret: context.secret,
          ...(now ? { now } : {}),
        },
        options,
      );
    /** Maintenance with an injectable clock. */
    const prune = (options: Parameters<typeof pruneCrmWebhookEvents>[1] = {}, now?: () => Date) =>
      pruneCrmWebhookEvents({ adapter: world.db, ...(now ? { now } : {}) }, options);
    const stats = (scopeId?: string) =>
      getCrmWebhookStats({ adapter: world.db }, scopeId ? { scopeId } : {});
    const createHook = (body: Record<string, unknown> = {}, h = headers) =>
      api.crmCreateWebhook({ body: { url: URL_A, events: ["*"], ...body } as never, headers: h });
    const tag = (name: string, h = headers) => api.crmCreateTag({ body: { name }, headers: h });
    const rows = <T>(model: string) => world.db.findMany<T>({ model, limit: 1000 });
    return {
      ...world,
      api,
      owner,
      headers,
      inScope,
      receiver,
      dispatch,
      prune,
      stats,
      createHook,
      tag,
      rows,
      context,
      resolved,
    };
  }

  describe("management", () => {
    it("creates a webhook and returns its secret exactly once", async () => {
      const t = await setup();
      const created = await t.createHook({ events: ["tag.created"], description: "Sync" });
      expect(created.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
      expect(created.webhook).toMatchObject({
        url: URL_A,
        events: ["tag.created"],
        description: "Sync",
        enabled: true,
        scopeId: "a",
        createdByUserId: t.owner.id,
      });
      expect(created.webhook).not.toHaveProperty("secret");
      expect(created.webhook).not.toHaveProperty("previousSecret");

      const fetched = await t.api.crmGetWebhook({
        query: { webhookId: created.webhook.id },
        headers: t.headers,
      });
      expect(fetched).toEqual(created.webhook);
      expect(JSON.stringify(fetched)).not.toContain(created.secret);
      const list = await t.api.crmListWebhooks({ query: {}, headers: t.headers });
      expect(list.items).toEqual([created.webhook]);
      expect(JSON.stringify(list)).not.toContain("whsec_");
    });

    it("stores the secret encrypted, never in clear text", async () => {
      const t = await setup();
      const { webhook, secret } = await t.createHook();
      const [row] = await t.rows<{ id: string; secret: string }>(CRM_MODELS.webhook);
      expect(row?.id).toBe(webhook.id);
      expect(row?.secret).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(row?.secret).not.toContain(secret);
      expect(row?.secret).not.toContain(secret.slice("whsec_".length));
    });

    it("validates URLs, events and descriptions", async () => {
      const t = await setup();
      for (const url of [
        "http://hooks.example.com/x",
        "https://127.0.0.1/x",
        "https://10.1.2.3/x",
        "https://[::1]/x",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost/x",
        "https://metadata.google.internal/x",
        "https://intranet/x",
        "https://user:pass@hooks.example.com/x",
        "ftp://hooks.example.com/x",
        "not a url",
      ]) {
        expect(await rejection(t.createHook({ url })), url).toEqual({
          status: "BAD_REQUEST",
          code: "INVALID_WEBHOOK_URL",
        });
      }
      for (const events of [
        [],
        ["nope.created"],
        ["*", "tag.created"],
        ["tag.created", "tag.created"],
      ]) {
        expect((await rejection(t.createHook({ events }))).status).toBe("BAD_REQUEST");
      }
      // Valid name, but the deals module is off: the event can never fire.
      expect(await rejection(t.createHook({ events: ["deal.created"] }))).toEqual({
        status: "BAD_REQUEST",
        code: "INVALID_WEBHOOK_EVENT",
      });
      expect((await rejection(t.createHook({ description: "x".repeat(501) }))).status).toBe(
        "BAD_REQUEST",
      );
      expect(await t.rows(CRM_MODELS.webhook)).toEqual([]);
    });

    it("updates, disables and deletes a webhook", async () => {
      const t = await setup();
      const { webhook } = await t.createHook();
      const updated = await t.api.crmUpdateWebhook({
        body: {
          webhookId: webhook.id,
          url: "https://other.example.com/hook",
          events: ["tag.created", "tag.deleted"],
          description: "new",
        },
        headers: t.headers,
      });
      expect(updated).toMatchObject({
        url: "https://other.example.com/hook",
        events: ["tag.created", "tag.deleted"],
        description: "new",
      });
      expect(
        await rejection(
          t.api.crmUpdateWebhook({
            body: { webhookId: webhook.id, url: "https://192.168.0.1/x" },
            headers: t.headers,
          }),
        ),
      ).toEqual({ status: "BAD_REQUEST", code: "INVALID_WEBHOOK_URL" });
      const cleared = await t.api.crmUpdateWebhook({
        body: { webhookId: webhook.id, description: null, enabled: false },
        headers: t.headers,
      });
      expect(cleared).toMatchObject({ description: null, enabled: false });
      const enabledOnly = await t.api.crmListWebhooks({
        query: { enabled: "true" } as never,
        headers: t.headers,
      });
      expect(enabledOnly.items).toEqual([]);

      await expect(
        t.api.crmDeleteWebhook({ body: { webhookId: webhook.id }, headers: t.headers }),
      ).resolves.toEqual({ success: true });
      expect(
        await rejection(
          t.api.crmGetWebhook({ query: { webhookId: webhook.id }, headers: t.headers }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: "WEBHOOK_NOT_FOUND" });
    });

    it("enforces the per-scope webhook limit", async () => {
      const t = await setup({ webhooks: { maxWebhooksPerScope: 2 } });
      await t.createHook();
      await t.createHook();
      expect(await rejection(t.createHook())).toEqual({
        status: "BAD_REQUEST",
        code: "WEBHOOK_LIMIT_REACHED",
      });
      // Another scope has its own budget.
      await expect(t.createHook({}, t.inScope("b"))).resolves.toBeDefined();
    });

    it("rotates the secret and signs with both secrets during the grace period", async () => {
      const t = await setup();
      const { webhook, secret: oldSecret } = await t.createHook();
      const rotated = await t.api.crmRotateWebhookSecret({
        body: { webhookId: webhook.id, gracePeriodSeconds: 3600 },
        headers: t.headers,
      });
      expect(rotated.secret).not.toBe(oldSecret);
      expect(rotated.webhook.secretRotatedAt).toBeTruthy();
      expect(rotated.webhook.previousSecretExpiresAt).toBeTruthy();

      await t.tag("VIP");
      await t.dispatch();
      const [request] = t.receiver.requests;
      if (!request) throw new Error("no request");
      const verify = (secret: string) =>
        verifyCrmWebhookSignature({
          secret,
          body: request.body,
          timestamp: request.headers[CRM_WEBHOOK_HEADERS.timestamp],
          signature: request.headers[CRM_WEBHOOK_HEADERS.signature],
        });
      expect(await verify(rotated.secret)).toBe(true);
      expect(await verify(oldSecret)).toBe(true);
      expect(await verify("whsec_wrong")).toBe(false);

      // Without a grace period, the old secret stops signing at once.
      const again = await t.api.crmRotateWebhookSecret({
        body: { webhookId: webhook.id, gracePeriodSeconds: 0 },
        headers: t.headers,
      });
      expect(again.webhook.previousSecretExpiresAt).toBeNull();
      await t.tag("Partner");
      await t.dispatch();
      const last = t.receiver.requests.at(-1);
      if (!last) throw new Error("no request");
      const lastArgs = {
        body: last.body,
        timestamp: last.headers[CRM_WEBHOOK_HEADERS.timestamp],
        signature: last.headers[CRM_WEBHOOK_HEADERS.signature],
      };
      expect(await verifyCrmWebhookSignature({ secret: again.secret, ...lastArgs })).toBe(true);
      expect(await verifyCrmWebhookSignature({ secret: rotated.secret, ...lastArgs })).toBe(false);
    });

    it("sends a signed test request without storing anything", async () => {
      const t = await setup();
      const { webhook, secret } = await t.createHook({ events: ["tag.created"] });
      const result = await t.api.crmTestWebhook({
        body: { webhookId: webhook.id },
        headers: t.headers,
      });
      expect(result).toMatchObject({ success: true, responseStatus: 200, error: null });
      const [request] = t.receiver.requests;
      expect(request?.headers[CRM_WEBHOOK_HEADERS.event]).toBe("webhook.test");
      expect(request?.headers[CRM_WEBHOOK_HEADERS.delivery]).toMatch(/^test_/);
      expect(
        await verifyCrmWebhookSignature({
          secret,
          body: request?.body ?? "",
          timestamp: request?.headers[CRM_WEBHOOK_HEADERS.timestamp],
          signature: request?.headers[CRM_WEBHOOK_HEADERS.signature],
        }),
      ).toBe(true);
      expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);
      expect(await t.rows(CRM_MODELS.webhookDelivery)).toEqual([]);

      t.receiver.respond = () => ({ status: 500 });
      await expect(
        t.api.crmTestWebhook({ body: { webhookId: webhook.id }, headers: t.headers }),
      ).resolves.toMatchObject({ success: false, responseStatus: 500, error: "HTTP 500" });
    });

    it("has no HTTP route for the dispatcher", async () => {
      const t = await setup();
      const handler = (t.auth as unknown as { handler: (r: Request) => Promise<Response> }).handler;
      for (const path of ["/api/auth/crm/webhook/dispatch", "/api/auth/crm-dispatch-webhooks"]) {
        const response = await handler(
          new Request(`http://localhost${path}`, {
            method: "POST",
            headers: { ...Object.fromEntries(t.headers), "content-type": "application/json" },
            body: "{}",
          }),
        );
        expect(response.status).toBe(404);
      }
    });
  });

  describe("authorization and scopes", () => {
    it("denies every webhook action without an authorize policy", async () => {
      const receiver = new Receiver();
      const world = await createCrmWorld<Auth>(
        kind,
        crm({
          tags: true,
          scope,
          webhooks: {
            transport: receiver.transport,
            ...((await runsTransactions()) ? {} : { outbox: "best-effort" as const }),
          },
        }),
      );
      const { headers } = await world.signUp("u@example.com");
      expect(
        (
          await rejection(
            world.auth.api.crmCreateWebhook({ body: { url: URL_A, events: ["*"] }, headers }),
          )
        ).status,
      ).toBe("FORBIDDEN");
      expect((await rejection(world.auth.api.crmListWebhooks({ query: {}, headers }))).status).toBe(
        "FORBIDDEN",
      );
    });

    it("asks the policy for webhook actions and conceals denied records", async () => {
      const actions: string[] = [];
      let allowRead = true;
      const t = await setup({
        authorize: ({ action }) => {
          actions.push(action);
          if (action === "webhook:read" || action === "webhook:rotate") return allowRead;
          return true;
        },
      });
      const { webhook } = await t.createHook();
      expect(actions).toContain("webhook:create");
      allowRead = false;
      expect(
        await rejection(
          t.api.crmGetWebhook({ query: { webhookId: webhook.id }, headers: t.headers }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: "WEBHOOK_NOT_FOUND" });
      expect(
        await rejection(
          t.api.crmRotateWebhookSecret({ body: { webhookId: webhook.id }, headers: t.headers }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: "WEBHOOK_NOT_FOUND" });
    });

    it("isolates webhooks, events and deliveries by scope", async () => {
      const t = await setup();
      const a = await t.createHook();
      const b = await t.createHook({ url: "https://b.example.com/hook" }, t.inScope("b"));

      // Scope b cannot see, change or test scope a's webhook.
      for (const call of [
        () => t.api.crmGetWebhook({ query: { webhookId: a.webhook.id }, headers: t.inScope("b") }),
        () =>
          t.api.crmUpdateWebhook({
            body: { webhookId: a.webhook.id, enabled: false },
            headers: t.inScope("b"),
          }),
        () =>
          t.api.crmDeleteWebhook({ body: { webhookId: a.webhook.id }, headers: t.inScope("b") }),
        () => t.api.crmTestWebhook({ body: { webhookId: a.webhook.id }, headers: t.inScope("b") }),
        () =>
          t.api.crmRotateWebhookSecret({
            body: { webhookId: a.webhook.id },
            headers: t.inScope("b"),
          }),
        () =>
          t.api.crmListWebhookDeliveries({
            query: { webhookId: a.webhook.id },
            headers: t.inScope("b"),
          }),
      ]) {
        expect(await rejection(call())).toEqual({ status: "NOT_FOUND", code: "WEBHOOK_NOT_FOUND" });
      }
      const listB = await t.api.crmListWebhooks({ query: {}, headers: t.inScope("b") });
      expect(listB.items.map((w) => w.id)).toEqual([b.webhook.id]);

      // An event in scope a goes to scope a's webhook only.
      await t.tag("VIP");
      const result = await t.dispatch();
      expect(result.deliveries.succeeded).toBe(1);
      expect(t.receiver.requests.map((r) => r.url)).toEqual([URL_A]);
      expect(t.receiver.bodies()[0]).toMatchObject({ scopeId: "a" });

      // A scope-restricted run leaves other scopes alone.
      await t.tag("Partner", t.inScope("b"));
      await t.tag("Lead");
      const onlyB = await t.dispatch({ scopeId: "b" });
      expect(onlyB.attempts.map((x) => x.webhookId)).toEqual([b.webhook.id]);
      const rest = await t.dispatch();
      expect(rest.attempts.map((x) => x.webhookId)).toEqual([a.webhook.id]);

      // Deliveries of scope a are not retryable from scope b.
      const [delivery] = (
        await t.api.crmListWebhookDeliveries({
          query: { webhookId: a.webhook.id },
          headers: t.headers,
        })
      ).items;
      expect(
        await rejection(
          t.api.crmRetryWebhookDelivery({
            body: { deliveryId: delivery?.id ?? "" },
            headers: t.inScope("b"),
          }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: "WEBHOOK_DELIVERY_NOT_FOUND" });
    });
  });

  describe("outbox", () => {
    it("records events only for scopes with a subscribed, enabled webhook", async () => {
      const t = await setup();
      await t.tag("Before");
      expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);

      const { webhook } = await t.createHook({ events: ["tag.deleted"] });
      await t.tag("Unsubscribed");
      expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);

      await t.api.crmUpdateWebhook({
        body: { webhookId: webhook.id, events: ["tag.created"] },
        headers: t.headers,
      });
      const created = await t.tag("Subscribed");
      const outbox = await t.rows<{
        event: string;
        scopeId: string;
        eventId: string;
        payload: unknown;
      }>(CRM_MODELS.outbox);
      expect(outbox).toHaveLength(1);
      expect(outbox[0]).toMatchObject({ event: "tag.created", scopeId: "a" });
      expect(outbox[0]?.eventId).toMatch(/^evt_[0-9a-f]{32}$/);
      const payload = JSON.parse(decodeOutboxPayload(outbox[0]?.payload));
      expect(payload).toMatchObject({ tag: { id: created.id, name: "Subscribed" } });
      expect(typeof (payload as { tag: { createdAt: unknown } }).tag.createdAt).toBe("string");

      await t.api.crmUpdateWebhook({
        body: { webhookId: webhook.id, enabled: false },
        headers: t.headers,
      });
      await t.tag("Disabled");
      expect(await t.rows(CRM_MODELS.outbox)).toHaveLength(1);
    });

    it("sends string values verbatim, even ones that look like dates", async () => {
      const t = await setup();
      await t.createHook();
      const description = "2024-01-01T00:00:00Z";
      await t.api.crmCreateTag({ body: { name: "Dated", description }, headers: t.headers });
      await t.dispatch();
      const [request] = t.receiver.requests;
      expect(request?.body).toContain(`"description":"${description}"`);
    });

    it("gives in-process handlers and webhooks the same event id", async () => {
      const handler = vi.fn();
      const t = await setup({ events: { "tag.created": handler } });
      await t.createHook();
      await t.tag("VIP");
      const [, meta] = handler.mock.calls[0] as [unknown, { id: string; version: number }];
      const [row] = await t.rows<{ eventId: string }>(CRM_MODELS.outbox);
      expect(row?.eventId).toBe(meta.id);
      expect(meta.version).toBe(1);
    });

    it("rolls the change back when the outbox write fails", async (test) => {
      // Atomicity needs a database transaction (best-effort mode has none).
      if (!(await runsTransactions())) test.skip();
      const t = await setup();
      await t.createHook();
      // The adapter the endpoints use (the test database handle may be another instance).
      const db = t.context.adapter;
      const original = db.transaction.bind(db);
      const spy = vi.spyOn(db, "transaction").mockImplementation((fn) =>
        original((trx) =>
          fn(
            new Proxy(trx, {
              get(target, key, receiver) {
                if (key === "create") {
                  return (input: { model: string }) => {
                    if (input.model === CRM_MODELS.outbox) throw new Error("outbox down");
                    return target.create(input as never);
                  };
                }
                return Reflect.get(target, key, receiver);
              },
            }),
          ),
        ),
      );
      try {
        await expect(t.tag("Lost")).rejects.toThrow();
      } finally {
        spy.mockRestore();
      }
      expect(await t.rows(CRM_MODELS.tag)).toEqual([]);
      expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);
    });
  });

  describe("dispatch", () => {
    it("logs fan-out failures without payloads or driver messages, and retries them", async () => {
      const t = await setup();
      await t.createHook();
      await t.tag("Sensitive-Name-42");
      const failing = new Proxy(t.db, {
        get(target, key, receiver) {
          if (key === "transaction") {
            return () =>
              Promise.reject(
                Object.assign(new Error('insert failed: value "Sensitive-Name-42"'), {
                  code: "ER_SOMETHING",
                }),
              );
          }
          return Reflect.get(target, key, receiver);
        },
      });
      const warn = vi.fn();
      const result = await dispatchCrmWebhooks(
        {
          adapter: failing,
          options: t.resolved,
          authSecret: t.context.secret,
          logger: { warn, error: warn },
        } as never,
        {},
      );
      expect(result.events).toMatchObject({ claimed: 1, processed: 0 });
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).toContain("ER_SOMETHING");
      expect(logged).not.toContain("Sensitive-Name-42");
      const [row] = await t.rows<{ status: string; lastError: string }>(CRM_MODELS.outbox);
      expect(row?.status).toBe("pending");
      expect(row?.lastError).not.toContain("Sensitive");
      // The next run after the backoff succeeds.
      const later = await t.dispatch({}, () => new Date(Date.now() + 3_600_000));
      expect(later.deliveries.succeeded).toBe(1);
    });

    it("delivers a signed envelope with the documented headers", async () => {
      const t = await setup();
      const { webhook, secret } = await t.createHook();
      const tag = await t.tag("VIP");

      const result = await t.dispatch();
      expect(result.events).toEqual({ claimed: 1, processed: 1, failed: 0 });
      expect(result.deliveries).toMatchObject({ claimed: 1, succeeded: 1, retrying: 0, failed: 0 });
      const [request] = t.receiver.requests;
      if (!request) throw new Error("no request");
      const [row] = await t.rows<{ eventId: string; status: string }>(CRM_MODELS.outbox);
      expect(row?.status).toBe("processed");
      const body = JSON.parse(request.body) as Record<string, unknown>;
      expect(body).toEqual({
        id: row?.eventId,
        type: "tag.created",
        version: 1,
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        scopeId: "a",
        data: { tag: expect.objectContaining({ id: tag.id, name: "VIP" }) },
      });
      expect(request.headers).toMatchObject({
        "content-type": "application/json",
        [CRM_WEBHOOK_HEADERS.event]: "tag.created",
        [CRM_WEBHOOK_HEADERS.eventId]: row?.eventId,
        [CRM_WEBHOOK_HEADERS.timestamp]: expect.stringMatching(/^\d{10}$/),
        [CRM_WEBHOOK_HEADERS.signature]: expect.stringMatching(/^v1=[0-9a-f]{64}$/),
      });
      expect(
        await verifyCrmWebhookSignature({
          secret,
          body: request.body,
          timestamp: request.headers[CRM_WEBHOOK_HEADERS.timestamp],
          signature: request.headers[CRM_WEBHOOK_HEADERS.signature],
        }),
      ).toBe(true);
      const deliveries = await t.api.crmListWebhookDeliveries({
        query: { webhookId: webhook.id },
        headers: t.headers,
      });
      expect(deliveries.items).toEqual([
        expect.objectContaining({
          id: request.headers[CRM_WEBHOOK_HEADERS.delivery],
          eventId: row?.eventId,
          event: "tag.created",
          status: "succeeded",
          attempts: 1,
          responseStatus: 200,
          lastError: null,
          nextAttemptAt: null,
        }),
      ]);
      expect(deliveries.items[0]?.deliveredAt).toBeTruthy();
      expect(deliveries.items[0]).not.toHaveProperty("lockToken");

      // Nothing left to do.
      const idle = await t.dispatch();
      expect(idle.events.claimed + idle.deliveries.claimed).toBe(0);
      expect(t.receiver.requests).toHaveLength(1);
    });

    it("fans one event out to every subscribed webhook of the scope", async () => {
      const t = await setup();
      await t.createHook({ url: "https://one.example.com/x", events: ["tag.created"] });
      await t.createHook({ url: "https://two.example.com/x" });
      await t.createHook({ url: "https://three.example.com/x", events: ["tag.deleted"] });
      await t.tag("VIP");
      const result = await t.dispatch();
      expect(result.deliveries.succeeded).toBe(2);
      expect(t.receiver.requests.map((r) => r.url).sort()).toEqual([
        "https://one.example.com/x",
        "https://two.example.com/x",
      ]);
      const ids = new Set(t.receiver.requests.map((r) => r.headers[CRM_WEBHOOK_HEADERS.eventId]));
      expect(ids.size).toBe(1);
    });

    it("retries with backoff, then marks the delivery failed (dead letter)", async () => {
      const t = await setup({
        webhooks: { retry: { maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 4000 } },
      });
      const { webhook } = await t.createHook();
      t.receiver.respond = () => ({ status: 503 });
      await t.tag("VIP");

      const start = Date.now();
      const first = await t.dispatch();
      expect(first.deliveries.retrying).toBe(1);
      expect(first.attempts[0]).toMatchObject({
        status: "pending",
        attempts: 1,
        responseStatus: 503,
        error: "HTTP 503",
      });
      const [pending] = (
        await t.api.crmListWebhookDeliveries({
          query: { webhookId: webhook.id },
          headers: t.headers,
        })
      ).items;
      const delay = new Date(pending?.nextAttemptAt ?? 0).getTime() - start;
      expect(delay).toBeGreaterThanOrEqual(400);
      expect(delay).toBeLessThanOrEqual(1000 + 2000);

      // Not due yet: nothing is sent.
      expect((await t.dispatch()).deliveries.claimed).toBe(0);

      const later = (ms: number) => () => new Date(Date.now() + ms);
      const second = await t.dispatch({}, later(10_000));
      expect(second.attempts[0]).toMatchObject({ status: "pending", attempts: 2 });
      const third = await t.dispatch({}, later(20_000));
      expect(third.attempts[0]).toMatchObject({ status: "failed", attempts: 3 });
      expect(third.deliveries.failed).toBe(1);
      expect(t.receiver.requests).toHaveLength(3);
      // All attempts carry the same delivery and event id (idempotency keys).
      expect(
        new Set(t.receiver.requests.map((r) => r.headers[CRM_WEBHOOK_HEADERS.delivery])).size,
      ).toBe(1);
      expect((await t.dispatch({}, later(60_000))).deliveries.claimed).toBe(0);

      // Manual retry: back to pending, attempted on the next run.
      const [failed] = (
        await t.api.crmListWebhookDeliveries({
          query: { webhookId: webhook.id, status: "failed" },
          headers: t.headers,
        })
      ).items;
      if (!failed) throw new Error("no failed delivery");
      t.receiver.respond = () => ({ status: 204 });
      const retried = await t.api.crmRetryWebhookDelivery({
        body: { deliveryId: failed.id },
        headers: t.headers,
      });
      expect(retried).toMatchObject({ status: "pending", attempts: 0 });
      expect(
        await rejection(
          t.api.crmRetryWebhookDelivery({ body: { deliveryId: failed.id }, headers: t.headers }),
        ),
      ).toEqual({ status: "CONFLICT", code: "WEBHOOK_DELIVERY_PENDING" });
      const run = await t.dispatch();
      expect(run.attempts[0]).toMatchObject({ status: "succeeded", attempts: 1 });
    });

    it("honors Retry-After and treats redirects and transport errors as failures", async () => {
      const t = await setup({ webhooks: { retry: { maxAttempts: 5, initialDelayMs: 1000 } } });
      await t.createHook();
      t.receiver.respond = () => ({ status: 429, retryAfter: "120" });
      await t.tag("A");
      const start = Date.now();
      await t.dispatch();
      const [row] = await t.rows<{ nextAttemptAt: Date }>(CRM_MODELS.webhookDelivery);
      expect(new Date(row?.nextAttemptAt ?? 0).getTime() - start).toBeGreaterThanOrEqual(119_000);

      t.receiver.respond = () => ({ status: 302 });
      const redirected = await t.dispatch({}, () => new Date(Date.now() + 200_000));
      expect(redirected.attempts[0]?.error).toBe("HTTP 302: redirects are not followed");

      t.receiver.respond = () => {
        throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443 secret-ish detail"), {
          code: "ECONNREFUSED",
        });
      };
      const refused = await t.dispatch({}, () => new Date(Date.now() + 10_000_000));
      expect(refused.attempts[0]?.error).toBe("network error: ECONNREFUSED");
    });

    it("cancels pending deliveries when the webhook is disabled or deleted", async () => {
      const t = await setup();
      const { webhook } = await t.createHook();
      t.receiver.respond = () => ({ status: 500 });
      await t.tag("A");
      await t.dispatch();
      await t.api.crmUpdateWebhook({
        body: { webhookId: webhook.id, enabled: false },
        headers: t.headers,
      });
      const [delivery] = (
        await t.api.crmListWebhookDeliveries({
          query: { webhookId: webhook.id },
          headers: t.headers,
        })
      ).items;
      expect(delivery).toMatchObject({ status: "canceled", lastError: "webhook disabled" });
      expect((await t.dispatch({}, () => new Date(Date.now() + 1e9))).deliveries.claimed).toBe(0);

      await t.api.crmDeleteWebhook({ body: { webhookId: webhook.id }, headers: t.headers });
      expect(await t.rows(CRM_MODELS.webhookDelivery)).toEqual([]);
    });

    it("does not deliver events older than the webhook", async () => {
      const t = await setup();
      await t.createHook({ url: "https://first.example.com/x" });
      await t.tag("A");
      await new Promise((resolve) => setTimeout(resolve, 5));
      await t.createHook({ url: "https://second.example.com/x" });
      await t.dispatch();
      expect(t.receiver.requests.map((r) => r.url)).toEqual(["https://first.example.com/x"]);
    });

    it("delivers each event once across concurrent dispatchers", async () => {
      const t = await setup();
      await t.createHook({ url: "https://one.example.com/x" });
      await t.createHook({ url: "https://two.example.com/x" });
      t.receiver.respond = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { status: 200 };
      };
      for (let i = 0; i < 6; i++) await t.tag(`T${i}`);
      const results = await Promise.all(
        Array.from({ length: 4 }, () => t.dispatch({ limit: 50, concurrency: 3 })),
      );
      // Runs racing on the same rows: the losers' claims fail; a second pass
      // picks up anything the first round only fanned out.
      await t.dispatch();
      const keys = t.receiver.requests.map(
        (r) => `${r.url} ${r.headers[CRM_WEBHOOK_HEADERS.eventId]}`,
      );
      expect(keys).toHaveLength(12);
      expect(new Set(keys).size).toBe(12);
      const deliveries = await t.rows<{ status: string }>(CRM_MODELS.webhookDelivery);
      expect(deliveries).toHaveLength(12);
      expect(deliveries.every((d) => d.status === "succeeded")).toBe(true);
      const succeeded = results.reduce((sum, r) => sum + r.deliveries.succeeded, 0);
      expect(succeeded).toBeLessThanOrEqual(12);
    });

    it("recovers deliveries whose lease expired and ignores the stale outcome", async () => {
      const t = await setup({ webhooks: { leaseMs: 5000, timeoutMs: 1000 } });
      await t.createHook();
      await t.tag("A");
      // A run that "hangs": its first attempt completes only after a second
      // run took the delivery over once the lease expired.
      let release: (() => void) | undefined;
      let calls = 0;
      t.receiver.respond = () => {
        calls += 1;
        if (calls === 1) {
          return new Promise((resolve) => {
            release = () => resolve({ status: 500 });
          });
        }
        return { status: 200 };
      };
      const stuck = t.dispatch();
      await vi.waitFor(() => expect(release).toBeDefined());
      const takeover = await t.dispatch({}, () => new Date(Date.now() + 6000));
      expect(takeover.attempts[0]).toMatchObject({ status: "succeeded", attempts: 2 });
      release?.();
      const stale = await stuck;
      // The hung run lost its lease: its failure is not recorded.
      expect(stale.deliveries.retrying + stale.deliveries.failed).toBe(0);
      const [row] = await t.rows<{ status: string }>(CRM_MODELS.webhookDelivery);
      expect(row?.status).toBe("succeeded");
    });

    it("pages and filters the delivery log", async () => {
      const t = await setup();
      const { webhook } = await t.createHook();
      for (let i = 0; i < 5; i++) await t.tag(`T${i}`);
      t.receiver.respond = (r) => ({
        status: JSON.parse(r.body).data.tag.name === "T2" ? 500 : 200,
      });
      await t.dispatch();
      const page1 = await t.api.crmListWebhookDeliveries({
        query: { webhookId: webhook.id, limit: 3 },
        headers: t.headers,
      });
      expect(page1.items).toHaveLength(3);
      expect(page1.nextCursor).toBeTruthy();
      const page2 = await t.api.crmListWebhookDeliveries({
        query: { webhookId: webhook.id, limit: 3, cursor: page1.nextCursor ?? "" },
        headers: t.headers,
      });
      expect(page2.items).toHaveLength(2);
      const ids = [...page1.items, ...page2.items].map((d) => d.id);
      expect(new Set(ids).size).toBe(5);
      const pending = await t.api.crmListWebhookDeliveries({
        query: { webhookId: webhook.id, status: "pending" },
        headers: t.headers,
      });
      expect(pending.items).toHaveLength(1);
    });
  });

  describe("maintenance and monitoring", () => {
    const inDays = (days: number) => () => new Date(Date.now() + days * 86_400_000);

    it("prunes old succeeded deliveries and their events; keeps recent, pending and failed rows", async () => {
      const t = await setup({ webhooks: { retry: { maxAttempts: 1 } } });
      const { webhook } = await t.createHook();
      t.receiver.respond = (r) => ({
        status: JSON.parse(r.body).data.tag.name === "Broken" ? 500 : 200,
      });
      await t.tag("Delivered");
      await t.tag("Broken");
      await t.dispatch();
      await t.tag("Queued"); // still pending in the outbox

      // Within the retention period: nothing goes.
      expect(await t.prune()).toEqual({ deliveries: 0, events: 0, hasMore: false, cursor: null });

      const old = await t.prune({}, inDays(31));
      expect(old).toEqual({ deliveries: 1, events: 1, hasMore: false, cursor: null });
      const deliveries = await t.rows<{ status: string }>(CRM_MODELS.webhookDelivery);
      expect(deliveries.map((d) => d.status)).toEqual(["failed"]);
      const events = await t.rows<{ status: string }>(CRM_MODELS.outbox);
      expect(events.map((e) => e.status).sort()).toEqual(["pending", "processed"]);

      // The failed delivery can still be retried: its event is still there.
      const [failed] = (
        await t.api.crmListWebhookDeliveries({
          query: { webhookId: webhook.id, status: "failed" },
          headers: t.headers,
        })
      ).items;
      if (!failed) throw new Error("no failed delivery");

      // Opt-in: failed deliveries (and then their events) go too.
      const all = await t.prune({ includeFailed: true }, inDays(31));
      expect(all).toEqual({ deliveries: 1, events: 1, hasMore: false, cursor: null });
      expect((await t.rows<{ status: string }>(CRM_MODELS.outbox)).map((e) => e.status)).toEqual([
        "pending",
      ]);
      expect(
        await rejection(
          t.api.crmRetryWebhookDelivery({ body: { deliveryId: failed.id }, headers: t.headers }),
        ),
      ).toEqual({ status: "NOT_FOUND", code: "WEBHOOK_DELIVERY_NOT_FOUND" });
    });

    it("never prunes pending deliveries, retrying ones or rows under a lease", async () => {
      const t = await setup({ webhooks: { retry: { maxAttempts: 5 } } });
      await t.createHook();
      t.receiver.respond = () => ({ status: 503 });
      await t.tag("A");
      await t.dispatch(); // pending, retry scheduled
      const result = await t.prune({ includeFailed: true, olderThanSeconds: 0 }, inDays(365));
      expect(result).toEqual({ deliveries: 0, events: 0, hasMore: false, cursor: null });
      expect(await t.rows(CRM_MODELS.webhookDelivery)).toHaveLength(1);
      expect(await t.rows(CRM_MODELS.outbox)).toHaveLength(1);
    });

    it("keeps a delivery that a manual retry re-queued after the prune read it", async () => {
      const t = await setup({ webhooks: { retry: { maxAttempts: 1 } } });
      await t.createHook();
      t.receiver.respond = () => ({ status: 500 });
      await t.tag("A");
      await t.dispatch();
      const [failed] = await t.rows<{ id: string }>(CRM_MODELS.webhookDelivery);
      if (!failed) throw new Error("no failed delivery");
      // The retry lands between the prune's read and its delete.
      const racing = new Proxy(t.db, {
        get(target, key, receiver) {
          if (key !== "deleteMany") return Reflect.get(target, key, receiver);
          return async (query: { model: string }) => {
            if (query.model === CRM_MODELS.webhookDelivery) {
              await t.api.crmRetryWebhookDelivery({
                body: { deliveryId: failed.id },
                headers: t.headers,
              });
            }
            return target.deleteMany(query as never);
          };
        },
      });
      const result = await pruneCrmWebhookEvents(
        { adapter: racing, now: inDays(31) },
        { includeFailed: true },
      );
      expect(result).toEqual({ deliveries: 0, events: 0, hasMore: false, cursor: null });
      const [row] = await t.rows<{ status: string }>(CRM_MODELS.webhookDelivery);
      expect(row?.status).toBe("pending");
      expect(await t.rows(CRM_MODELS.outbox)).toHaveLength(1);
    });

    it("prunes in bounded batches and reports whether more remain", async () => {
      const t = await setup();
      await t.createHook();
      for (let i = 0; i < 5; i++) await t.tag(`T${i}`);
      await t.dispatch();
      const first = await t.prune({ limit: 2 }, inDays(31));
      expect(first).toMatchObject({ deliveries: 2, hasMore: true });
      let total = first.deliveries;
      let events = first.events;
      for (let round = 0; round < 10; round++) {
        const next = await t.prune({ limit: 2 }, inDays(31));
        total += next.deliveries;
        events += next.events;
        if (!next.hasMore && next.deliveries === 0 && next.events === 0) break;
      }
      expect(total).toBe(5);
      expect(events).toBe(5);
      expect(await t.rows(CRM_MODELS.webhookDelivery)).toEqual([]);
      expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);
    });

    it("reports no more work when a full batch could delete nothing (no endless prune loop)", async () => {
      // Failed deliveries are kept by default, and so are their events: a
      // full batch of such events must not report hasMore forever.
      const t = await setup({ webhooks: { retry: { maxAttempts: 1 } } });
      await t.createHook();
      t.receiver.respond = () => ({ status: 500 });
      for (let i = 0; i < 3; i++) await t.tag(`T${i}`);
      await t.dispatch();
      const result = await t.prune({ limit: 2 }, inDays(31));
      expect(result).toEqual({ deliveries: 0, events: 0, hasMore: false, cursor: null });

      // The documented loop terminates.
      let calls = 0;
      let more = true;
      while (more && calls < 10) {
        calls++;
        more = (await t.prune({ limit: 2 }, inDays(31))).hasMore;
      }
      expect(calls).toBe(1);
      expect(await t.rows(CRM_MODELS.outbox)).toHaveLength(3);
    });

    /**
     * Seeds a backlog directly: `rows` outbox events of scope "a", all
     * finished 40 days ago (oldest first, one second apart). `kept(i)`
     * events keep a `failed` delivery (kept without `includeFailed`); the
     * others have none and can be deleted.
     */
    async function seedBacklog(
      t: Awaited<ReturnType<typeof setup>>,
      rows: number,
      kept: (i: number) => boolean,
    ) {
      const { webhook } = await t.createHook();
      const start = Date.now() - 40 * 86_400_000;
      const deletable: string[] = [];
      for (let i = 0; i < rows; i++) {
        const at = new Date(start + i * 1000);
        const eventId = `evt_seed_${String(i).padStart(4, "0")}`;
        const event = await t.db.create<Record<string, unknown>, { id: string }>({
          model: CRM_MODELS.outbox,
          data: {
            scopeId: "a",
            eventId,
            event: "tag.created",
            payload: { json: "{}" },
            status: "processed",
            attempts: 1,
            availableAt: at,
            lockToken: null,
            lastError: null,
            createdAt: at,
            updatedAt: at,
          },
        });
        if (!kept(i)) {
          deletable.push(eventId);
          continue;
        }
        await t.db.create({
          model: CRM_MODELS.webhookDelivery,
          data: {
            scopeId: "a",
            webhookId: webhook.id,
            outboxId: event.id,
            eventId,
            event: "tag.created",
            status: "failed",
            attempts: 1,
            responseStatus: 500,
            lastError: "HTTP 500",
            nextAttemptAt: null,
            deliveredAt: null,
            lockToken: null,
            createdAt: at,
            updatedAt: at,
          },
        });
      }
      const remaining = async () =>
        (await t.rows<{ eventId: string }>(CRM_MODELS.outbox)).map((row) => row.eventId).sort();
      return { deletable, remaining };
    }

    it("old events kept for failed deliveries do not hold back newer ones (loop without cursor)", async () => {
      // Regression (0.1.3 review): the oldest `limit` candidates were read
      // on every call; when they were all kept, newer deletable events were
      // never reached.
      const t = await setup();
      const seeded = await seedBacklog(t, 8, (i) => i < 5);
      const results = [];
      let more = true;
      while (more && results.length < 10) {
        const result = await t.prune({ limit: 2 });
        results.push(result);
        more = result.hasMore;
      }
      // Each `true` came with deletions; the loop ended.
      expect(results.map((r) => r.events)).toEqual([2, 1]);
      expect(results.map((r) => r.hasMore)).toEqual([true, false]);
      const kept = (await seeded.remaining()).filter((id) => !seeded.deletable.includes(id));
      expect(await seeded.remaining()).toEqual(kept);
      expect(kept).toHaveLength(5);
      expect(await t.rows(CRM_MODELS.webhookDelivery)).toHaveLength(5);
    });

    it("with cursor, each call examines at most `limit` events and the scan always advances", async () => {
      const t = await setup();
      // Kept and deletable events interleaved.
      const seeded = await seedBacklog(t, 9, (i) => i % 3 !== 2);
      const calls = [];
      let cursor: string | undefined;
      do {
        const result = await t.prune({ limit: 2, ...(cursor ? { cursor } : {}) });
        calls.push(result);
        cursor = result.cursor ?? undefined;
        if (calls.length > 20) throw new Error("the prune loop did not end");
      } while (calls[calls.length - 1]?.hasMore);
      // 9 events, at most 2 examined per call after the first: the scan
      // advanced every time and reached the end.
      expect(calls.at(-1)).toMatchObject({ hasMore: false, cursor: null });
      expect(calls.reduce((sum, r) => sum + r.events, 0)).toBe(3);
      expect(calls.length).toBeLessThanOrEqual(6);
      expect((await seeded.remaining()).some((id) => seeded.deletable.includes(id))).toBe(false);
      // A new pass (no cursor) finds nothing more; repeating it changes nothing.
      for (let i = 0; i < 2; i++) {
        expect(await t.prune({ limit: 2 })).toEqual({
          deliveries: 0,
          events: 0,
          hasMore: false,
          cursor: null,
        });
      }
    });

    it("a large backlog behind more than one page of kept events is pruned in bounded batches", async () => {
      const t = await setup();
      // 250 kept events (more than two scan pages) before 50 deletable ones.
      const seeded = await seedBacklog(t, 300, (i) => i < 250);
      const first = await t.prune({ limit: 30 });
      expect(first).toMatchObject({ events: 30, hasMore: true });
      const second = await t.prune({
        limit: 30,
        ...(first.cursor ? { cursor: first.cursor } : {}),
      });
      expect(second).toMatchObject({ events: 20, hasMore: false, cursor: null });
      expect(await seeded.remaining()).toHaveLength(250);
      // Once the failed deliveries are pruned too, their events go as well.
      let more = true;
      let rounds = 0;
      while (more && rounds++ < 50)
        more = (await t.prune({ includeFailed: true, limit: 100 })).hasMore;
      expect(await seeded.remaining()).toEqual([]);
      expect(await t.rows(CRM_MODELS.webhookDelivery)).toEqual([]);
    });

    it("rejects a malformed cursor", async () => {
      const t = await setup();
      const api = t.api as unknown as Record<string, (input: unknown) => Promise<unknown>>;
      const failure = await rejection(
        api.crmPruneWebhookEvents?.({ body: { cursor: "not-a-cursor" } }) as Promise<unknown>,
      );
      expect(failure).toEqual({ status: "BAD_REQUEST", code: "INVALID_CURSOR" });
    });

    it("prunes and reports one scope only", async () => {
      const t = await setup();
      await t.createHook({}, t.inScope("a"));
      await t.createHook({}, t.inScope("b"));
      await t.tag("A", t.inScope("a"));
      await t.tag("B", t.inScope("b"));
      await t.dispatch();
      expect(await t.prune({ scopeId: "a" }, inDays(31))).toEqual({
        deliveries: 1,
        events: 1,
        hasMore: false,
        cursor: null,
      });
      const left = await t.rows<{ scopeId: string }>(CRM_MODELS.webhookDelivery);
      expect(left.map((d) => d.scopeId)).toEqual(["b"]);
      expect((await t.stats("b")).deliveries.succeeded).toBe(1);
      expect((await t.stats("a")).deliveries.succeeded).toBe(0);
    });

    describe("failedOlderThanSeconds: dead letters get their own maximum age (IMP-07, R-07)", () => {
      const DAY = 86_400;
      type Row = { id: string; status: string; scopeId: string; outboxId?: string };
      /** One succeeded delivery ("Delivered") and one failed one ("Broken"), per scope. */
      const deadLetters = async (scopes: string[] = ["a"]) => {
        const t = await setup({ webhooks: { retry: { maxAttempts: 1 } } });
        t.receiver.respond = (r) => ({
          status: JSON.parse(r.body).data.tag.name.startsWith("Broken") ? 500 : 200,
        });
        for (const id of scopes) {
          await t.createHook({}, t.inScope(id));
          await t.tag(`Delivered ${id}`, t.inScope(id));
          await t.tag(`Broken ${id}`, t.inScope(id));
        }
        await t.dispatch();
        return t;
      };
      const statuses = async (t: Awaited<ReturnType<typeof setup>>, model: string) =>
        (await t.rows<Row>(model)).map((row) => row.status).sort();

      it("unset: today's behaviour (failed rows kept without includeFailed)", async () => {
        const t = await deadLetters();
        expect(await t.prune({}, inDays(400))).toEqual({
          deliveries: 1,
          events: 1,
          hasMore: false,
          cursor: null,
        });
        expect(await statuses(t, CRM_MODELS.webhookDelivery)).toEqual(["failed"]);
        expect(await statuses(t, CRM_MODELS.outbox)).toEqual(["processed"]);
      });

      it("deletes dead letters only once they are older than their own age", async () => {
        const t = await deadLetters();
        const options = { failedOlderThanSeconds: 90 * DAY };
        // Day 31: the finished rows go (30-day default); the dead letter stays.
        expect(await t.prune(options, inDays(31))).toEqual({
          deliveries: 1,
          events: 1,
          hasMore: false,
          cursor: null,
        });
        expect(await statuses(t, CRM_MODELS.webhookDelivery)).toEqual(["failed"]);
        // Day 91: the failed delivery goes, and with it its (processed) event.
        expect(await t.prune(options, inDays(91))).toEqual({
          deliveries: 1,
          events: 1,
          hasMore: false,
          cursor: null,
        });
        expect(await t.rows(CRM_MODELS.webhookDelivery)).toEqual([]);
        expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);
      });

      it("takes precedence over includeFailed for dead letters; finished rows keep olderThanSeconds", async () => {
        const t = await deadLetters();
        const result = await t.prune(
          { includeFailed: true, failedOlderThanSeconds: 90 * DAY, olderThanSeconds: 10 * DAY },
          inDays(31),
        );
        expect(result).toMatchObject({ deliveries: 1, events: 1 });
        expect(await statuses(t, CRM_MODELS.webhookDelivery)).toEqual(["failed"]);
        // A dead-letter age shorter than olderThanSeconds: the failed
        // delivery goes at its age; its event is `processed` and goes at
        // olderThanSeconds, like every finished event.
        const t2 = await deadLetters();
        const options = { failedOlderThanSeconds: 1 * DAY, olderThanSeconds: 30 * DAY };
        expect(await t2.prune(options, inDays(2))).toMatchObject({ deliveries: 1, events: 0 });
        expect(await statuses(t2, CRM_MODELS.webhookDelivery)).toEqual(["succeeded"]);
        expect(await t2.prune(options, inDays(31))).toMatchObject({ deliveries: 1, events: 2 });
        expect(await t2.rows(CRM_MODELS.outbox)).toEqual([]);
      });

      it("treats canceled deliveries and failed outbox events as dead letters", async () => {
        const t = await deadLetters();
        const [failed] = (await t.rows<Row>(CRM_MODELS.webhookDelivery)).filter(
          (row) => row.status === "failed",
        );
        if (!failed) throw new Error("no failed delivery");
        await t.db.update({
          model: CRM_MODELS.webhookDelivery,
          where: [{ field: "id", value: failed.id }],
          update: { status: "canceled" },
        });
        // An event whose fan-out gave up (no delivery at all).
        await t.tag("Never fanned out");
        const [queued] = (await t.rows<Row>(CRM_MODELS.outbox)).filter(
          (row) => row.status === "pending",
        );
        if (!queued) throw new Error("no pending event");
        await t.db.update({
          model: CRM_MODELS.outbox,
          where: [{ field: "id", value: queued.id }],
          update: { status: "failed" },
        });
        expect(await t.prune({ failedOlderThanSeconds: 90 * DAY }, inDays(31))).toMatchObject({
          deliveries: 1,
          events: 1,
        });
        expect(await statuses(t, CRM_MODELS.outbox)).toEqual(["failed", "processed"]);
        expect(await t.prune({ failedOlderThanSeconds: 90 * DAY }, inDays(91))).toMatchObject({
          deliveries: 1,
          events: 2,
        });
        expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);
      });

      it("F-4: keeps an event still referenced by a non-failed delivery, and never deletes pending rows", async () => {
        const t = await setup({ webhooks: { retry: { maxAttempts: 1 } } });
        t.receiver.respond = () => ({ status: 500 });
        await t.createHook();
        await t.createHook({ url: "https://b.example.com/hook" });
        await t.tag("Broken");
        await t.dispatch();
        const deliveries = await t.rows<Row>(CRM_MODELS.webhookDelivery);
        expect(deliveries.map((row) => row.status)).toEqual(["failed", "failed"]);
        // One of the two is re-queued (as by a manual retry).
        await t.db.update({
          model: CRM_MODELS.webhookDelivery,
          where: [{ field: "id", value: (deliveries[1] as Row).id }],
          update: { status: "pending" },
        });
        await t.tag("Queued"); // a pending outbox event
        const result = await t.prune(
          { failedOlderThanSeconds: 0, olderThanSeconds: 0 },
          inDays(3650),
        );
        expect(result).toEqual({ deliveries: 1, events: 0, hasMore: false, cursor: null });
        expect(await statuses(t, CRM_MODELS.webhookDelivery)).toEqual(["pending"]);
        expect(await statuses(t, CRM_MODELS.outbox)).toEqual(["pending", "processed"]);
      });

      it("isolation: with scopeId, another scope's old dead letters are untouched", async () => {
        const t = await deadLetters(["a", "b"]);
        expect(
          await t.prune({ scopeId: "a", failedOlderThanSeconds: 0 }, inDays(31)),
        ).toMatchObject({ deliveries: 2, events: 2 });
        const left = await t.rows<Row>(CRM_MODELS.webhookDelivery);
        expect(left.map((row) => `${row.scopeId}:${row.status}`).sort()).toEqual([
          "b:failed",
          "b:succeeded",
        ]);
        expect((await t.rows<Row>(CRM_MODELS.outbox)).every((row) => row.scopeId === "b")).toBe(
          true,
        );
      });

      it("pages with limit and cursor over both kinds of rows", async () => {
        const t = await deadLetters(["a", "b", "c"]);
        let total = { deliveries: 0, events: 0 };
        let cursor: string | null = null;
        for (let call = 0; call < 20; call += 1) {
          const result = await t.prune(
            { limit: 2, failedOlderThanSeconds: 0, ...(cursor ? { cursor } : {}) },
            inDays(31),
          );
          total = {
            deliveries: total.deliveries + result.deliveries,
            events: total.events + result.events,
          };
          cursor = result.cursor;
          if (!result.hasMore) break;
        }
        expect(total).toEqual({ deliveries: 6, events: 6 });
        expect(await t.rows(CRM_MODELS.outbox)).toEqual([]);
      });

      it("the server-only endpoint validates the age (fixed 400, no row read)", async () => {
        const t = await deadLetters();
        const prune = (
          t.api as unknown as {
            crmPruneWebhookEvents: (input: { body: Record<string, unknown> }) => Promise<unknown>;
          }
        ).crmPruneWebhookEvents;
        for (const value of [-1, 1.5, "90", 315_360_001]) {
          expect((await rejection(prune({ body: { failedOlderThanSeconds: value } }))).status).toBe(
            "BAD_REQUEST",
          );
        }
        expect(await t.rows(CRM_MODELS.webhookDelivery)).toHaveLength(2);
        await expect(prune({ body: { failedOlderThanSeconds: 0 } })).resolves.toMatchObject({
          deliveries: 1,
        });
      });
    });

    it("reports counts, lag, activity and sanitized recent failures", async () => {
      const t = await setup({ webhooks: { retry: { maxAttempts: 2 } } });
      await t.createHook();
      const empty = await t.stats();
      expect(empty).toEqual({
        events: {
          pending: 0,
          processed: 0,
          failed: 0,
          oldestPendingAt: null,
          lastProcessedAt: null,
        },
        deliveries: {
          pending: 0,
          retrying: 0,
          succeeded: 0,
          failed: 0,
          canceled: 0,
          oldestPendingAt: null,
          lastDeliveredAt: null,
          lastAttemptAt: null,
        },
        recentFailures: [],
      });

      await t.tag("Ok");
      await t.tag("Broken");
      const queued = await t.stats();
      expect(queued.events.pending).toBe(2);
      expect(queued.events.oldestPendingAt).toBeInstanceOf(Date);

      t.receiver.respond = (r) =>
        JSON.parse(r.body).data.tag.name === "Broken"
          ? { status: 500, body: "internal stack trace" }
          : { status: 200 };
      await t.dispatch();
      const retrying = await t.stats();
      expect(retrying.events).toMatchObject({ pending: 0, processed: 2, oldestPendingAt: null });
      expect(retrying.events.lastProcessedAt).toBeInstanceOf(Date);
      expect(retrying.deliveries).toMatchObject({ pending: 1, retrying: 1, succeeded: 1 });
      expect(retrying.deliveries.oldestPendingAt).toBeInstanceOf(Date);
      expect(retrying.deliveries.lastDeliveredAt).toBeInstanceOf(Date);
      expect(retrying.deliveries.lastAttemptAt).toBeInstanceOf(Date);

      await t.dispatch({}, inDays(1));
      const failed = await t.stats();
      expect(failed.deliveries).toMatchObject({ pending: 0, retrying: 0, succeeded: 1, failed: 1 });
      expect(failed.recentFailures).toEqual([
        expect.objectContaining({
          event: "tag.created",
          attempts: 2,
          responseStatus: 500,
          lastError: "HTTP 500",
          failedAt: expect.any(Date),
        }),
      ]);
      expect(JSON.stringify(failed)).not.toContain("internal stack trace");
    });

    it("has no HTTP routes for pruning and statistics, and validates their input", async () => {
      const t = await setup();
      const handler = (t.auth as unknown as { handler: (r: Request) => Promise<Response> }).handler;
      for (const path of ["/crm/webhook/prune", "/crm/webhook/stats"]) {
        const response = await handler(
          new Request(`http://localhost:3000/api/auth${path}`, {
            method: "POST",
            headers: t.headers,
          }),
        );
        expect(response.status).toBe(404);
      }
      const api = t.api as unknown as Record<string, (input: unknown) => Promise<unknown>>;
      expect(await api.crmPruneWebhookEvents?.({ body: {} })).toEqual({
        deliveries: 0,
        events: 0,
        hasMore: false,
        cursor: null,
      });
      expect(
        (await rejection(api.crmPruneWebhookEvents?.({ body: { limit: 0 } }) as Promise<unknown>))
          .status,
      ).toBe("BAD_REQUEST");
      expect(
        (
          await rejection(
            api.crmPruneWebhookEvents?.({ body: { olderThanSeconds: -1 } }) as Promise<unknown>,
          )
        ).status,
      ).toBe("BAD_REQUEST");
      expect(await api.crmGetWebhookStats?.({ body: {} })).toMatchObject({
        events: { pending: 0 },
      });
    });
  });
});

describe("webhooks with a non-transactional adapter", () => {
  it("refuses to start in transactional mode, and works in best-effort mode", async () => {
    const { memoryAdapter } = await import("better-auth/adapters/memory");
    const plugin = (outbox?: "best-effort") =>
      crm({ tags: true, webhooks: outbox ? { outbox } : true, authorize: () => true });
    const make = (outbox?: "best-effort") => {
      const p = plugin(outbox);
      const tables: Record<string, unknown[]> = {
        user: [],
        session: [],
        account: [],
        verification: [],
      };
      for (const table of Object.keys(p.schema ?? {})) tables[table] = [];
      const base = memoryAdapter(tables);
      // An adapter without transactions: Better Auth then runs `transaction`
      // callbacks with the adapter itself.
      const database = (options: Parameters<typeof base>[0]) => {
        const adapter = base(options);
        const wrapped = { ...adapter, transaction: (cb: (trx: unknown) => unknown) => cb(wrapped) };
        return wrapped as typeof adapter;
      };
      return betterAuth({ database, emailAndPassword: { enabled: true }, plugins: [p] });
    };
    await expect(make().$context).rejects.toThrow(/runs transactions/);
    await expect(make("best-effort").$context).resolves.toBeDefined();
  });
});
