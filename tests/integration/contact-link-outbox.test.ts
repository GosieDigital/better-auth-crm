import { betterAuth } from "better-auth";
import type { DBAdapter, Where } from "better-auth/types";
import { describe, expect, it } from "vitest";
import {
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmWebhookOptions,
  type CrmWebhookRequest,
  type CrmWebhookTransport,
  crm,
} from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Roadmap P-15 and the outbox (0.1.3 review): "one linked contact per user
 * per scope" is settled after commit, and a request that lost the race undoes
 * its write in a second transaction. Before 0.1.4 its `contact.created` /
 * `contact.linked` events were committed as due with the write, so a
 * dispatcher run between the commit and the undo delivered them for a contact
 * or link that the undo then removed.
 *
 * Deterministic interleaving: the context adapter's `findMany` is wrapped.
 * The post-commit check is the one read of contacts by `linkedUserId` outside
 * the write transaction, so exactly there the wrapper does what a concurrent
 * request and a concurrent dispatcher would do: it links the same user to a
 * second contact, then runs a full dispatcher pass, and only then lets the
 * request continue to its undo. No timers.
 */

const LEASE_MS = 30_000;

/** An in-process receiver: records the requests and accepts them. */
function receiver() {
  const requests: CrmWebhookRequest[] = [];
  const transport: CrmWebhookTransport = async (request) => {
    requests.push(request);
    return { status: 200 };
  };
  const types = () => requests.map((r) => (JSON.parse(r.body) as { type: string }).type);
  return { requests, transport, types };
}

const typed = () => betterAuth({ plugins: [crm({ webhooks: true })] });
type Auth = ReturnType<typeof typed>;

type FindMany = DBAdapter["findMany"];

describe.each(getTestKinds())("P-15: events of an undone contact write on %s", (kind) => {
  async function setup() {
    const rx = receiver();
    const base = crm({ authorize: () => true });
    // Better Auth 1.6 test databases run no transactions: best-effort outbox there.
    const probe = await createCrmWorld<Auth>(kind, base);
    const { adapter: probeAdapter } = await (
      probe.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> }
    ).$context;
    const atomic = await probeAdapter.transaction(async (trx) => (trx as unknown) !== probeAdapter);
    const webhooks: CrmWebhookOptions = {
      ...(atomic ? {} : { outbox: "best-effort" as const }),
      leaseMs: LEASE_MS,
      transport: rx.transport,
    };
    const options = { authorize: () => true, webhooks };
    const world = await createCrmWorld<Auth>(kind, crm(options as never));
    const me = await world.signUp("ops@example.com");
    const context = await (
      world.auth as unknown as { $context: Promise<{ secret: string; adapter: DBAdapter }> }
    ).$context;
    const resolved = resolveCrmOptions(options as never);
    const dispatch = (at?: Date) =>
      dispatchCrmWebhooks(
        {
          adapter: world.db,
          options: resolved,
          authSecret: context.secret,
          ...(at ? { now: () => at } : {}),
        },
        {},
      );
    await world.auth.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/crm", events: ["*"] },
      headers: me.headers,
    });

    // The race, armed for the next post-commit check.
    const adapter = context.adapter as DBAdapter & { findMany: FindMany };
    const findMany = adapter.findMany.bind(adapter) as FindMany;
    let race: (() => Promise<void>) | undefined;
    adapter.findMany = (async (query: { model: string; where?: Where[] }) => {
      const byLinkedUser = query.where?.some((w) => w.field === "linkedUserId");
      if (race && query.model === CRM_MODELS.contact && byLinkedUser) {
        const run = race;
        race = undefined;
        await run();
      }
      return findMany(query as never);
    }) as FindMany;

    const dispatched: Awaited<ReturnType<typeof dispatch>>[] = [];
    /** A concurrent request links the same user, and a dispatcher runs. */
    const armCompetingLink = () => {
      race = async () => {
        await world.db.create({
          model: CRM_MODELS.contact,
          data: {
            scopeId: "default",
            firstName: "Competing",
            linkedUserId: me.id,
            version: 0,
          },
        });
        dispatched.push(await dispatch());
      };
    };
    /** The post-commit check fails (e.g. the process dies before it). */
    const armCrash = () => {
      race = async () => {
        throw new Error("simulated crash after commit");
      };
    };
    const outbox = () =>
      world.db.findMany<{ event: string; status: string }>({ model: CRM_MODELS.outbox });
    const deliveries = () => world.db.findMany({ model: CRM_MODELS.webhookDelivery });
    const later = (ms: number) => new Date(Date.now() + ms);
    return {
      ...world,
      me,
      rx,
      dispatch,
      dispatched,
      armCompetingLink,
      armCrash,
      outbox,
      deliveries,
      later,
    };
  }

  it("a create with linkedUserId that loses the race delivers nothing, then or later", async () => {
    const t = await setup();
    t.armCompetingLink();
    const failure = await rejection(
      t.auth.api.crmCreateContact({
        body: { firstName: "Ada", linkedUserId: t.me.id },
        headers: t.me.headers,
      }),
    );
    expect(failure).toEqual({
      status: "CONFLICT",
      code: CRM_ERROR_CODES.USER_ALREADY_LINKED.code,
    });
    // The dispatcher ran between the commit and the undo: it found nothing due.
    expect(t.dispatched).toHaveLength(1);
    expect(t.dispatched[0]?.events.claimed).toBe(0);
    expect(t.rx.requests).toEqual([]);
    // The undo removed the held events with the contact.
    expect(await t.outbox()).toEqual([]);
    expect(await t.deliveries()).toEqual([]);
    // Nothing becomes due later either.
    await t.dispatch(t.later(10 * LEASE_MS));
    expect(t.rx.requests).toEqual([]);
  });

  it("a link that loses the race delivers nothing, then or later", async () => {
    const t = await setup();
    const contact = await t.auth.api.crmCreateContact({
      body: { firstName: "Ada" },
      headers: t.me.headers,
    });
    await t.dispatch(); // delivers contact.created
    expect(t.rx.types()).toEqual(["contact.created"]);
    t.armCompetingLink();
    const failure = await rejection(
      t.auth.api.crmLinkContactUser({
        body: { contactId: contact.id, userId: t.me.id },
        headers: t.me.headers,
      }),
    );
    expect(failure.code).toBe(CRM_ERROR_CODES.USER_ALREADY_LINKED.code);
    expect(t.dispatched[0]?.events.claimed).toBe(0);
    await t.dispatch(t.later(10 * LEASE_MS));
    expect(t.rx.types()).toEqual(["contact.created"]);
    expect((await t.outbox()).map((row) => row.event)).toEqual(["contact.created"]);
  });

  it("a write that wins is released at once: the next dispatcher run delivers its events", async () => {
    const t = await setup();
    const contact = await t.auth.api.crmCreateContact({
      body: { firstName: "Ada", linkedUserId: t.me.id },
      headers: t.me.headers,
    });
    const run = await t.dispatch();
    expect(run.events.processed).toBe(2);
    expect(t.rx.types().sort()).toEqual(["contact.created", "contact.linked"]);

    const other = await t.auth.api.crmCreateContact({
      body: { firstName: "Bob" },
      headers: t.me.headers,
    });
    await t.auth.api.crmUnlinkContactUser({
      body: { contactId: contact.id },
      headers: t.me.headers,
    });
    await t.auth.api.crmLinkContactUser({
      body: { contactId: other.id, userId: t.me.id },
      headers: t.me.headers,
    });
    await t.dispatch();
    expect(t.rx.types()).toContain("contact.linked");
    expect(t.rx.types().filter((type) => type === "contact.linked")).toHaveLength(2);
  });

  it("a request that dies before releasing its events still delivers them once the hold expires (at least once)", async () => {
    const t = await setup();
    t.armCrash();
    await expect(
      t.auth.api.crmCreateContact({
        body: { firstName: "Ada", linkedUserId: t.me.id },
        headers: t.me.headers,
      }),
    ).rejects.toThrow("simulated crash after commit");
    // The write committed; its events are held, not lost.
    expect(await t.outbox()).toHaveLength(2);
    expect((await t.dispatch()).events.claimed).toBe(0);
    expect(t.rx.requests).toEqual([]);
    await t.dispatch(t.later(LEASE_MS + 1_000));
    expect(t.rx.types().sort()).toEqual(["contact.created", "contact.linked"]);
  });
});
