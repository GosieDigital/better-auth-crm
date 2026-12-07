import { betterAuth } from "better-auth";
import type { DBAdapter, DBTransactionAdapter, Where } from "better-auth/types";
import { describe, expect, it } from "vitest";
import {
  CRM_MODELS,
  type CrmAuthorize,
  type CrmWebhookRequest,
  type CrmWebhookResponse,
  crm,
} from "../../src";
import { crmErasureMarker } from "../../src/core/erasure";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { crmContactEventErasure } from "../../src/modules/webhooks/erasure";
import { pruneCrmWebhookEvents } from "../../src/modules/webhooks/maintenance";
import {
  decodeOutboxPayload,
  encodeOutboxPayload,
  releaseCrmOutboxHold,
} from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * R-01 (IMP-02; legal register §16.2, §16.6; 30 §3.3–§3.6; AUD-015-P01,
 * P08, D03, A01; M-3): `crmDeleteContact` erases the contact's stored
 * webhook events. Every adapter kind of the matrix, in both outbox modes
 * where the adapter runs real transactions (Better Auth's test databases
 * and the memory adapter do not: the transactional mode is then skipped,
 * which the test output shows).
 *
 * Concurrent dispatcher interleavings are made deterministic by passing the
 * dispatcher an adapter whose reads run the erasure at a chosen point (as
 * in contact-link-outbox.test.ts). No timers.
 */

const LEASE_MS = 30_000;
const PII = {
  firstName: "Erika",
  lastName: "Mustermann",
  email: "erika@example.com",
  phone: "+49 30 1234567",
};
/** A custom attribute value of the contact (audit §R4.2 P01 (1)). */
const NICKNAME = "Riki-7f3a";
const PII_VALUES = [...Object.values(PII), NICKNAME];
const OK_URL = "https://ok.example.com/crm";
const DOWN_URL = "https://down.example.com/crm";

const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const typed = () =>
  betterAuth({
    plugins: [
      crm({
        activities: true,
        notes: true,
        tags: true,
        deals: true,
        customAttributes: true,
        lifecycle,
        webhooks: true,
      }),
    ],
  });
type Auth = ReturnType<typeof typed>;

type Mode = "transactional" | "best-effort";

interface OutboxRow {
  id: string;
  scopeId: string;
  eventId: string;
  event: string;
  payload: unknown;
  status: string;
  lockToken?: string | null;
  lastError?: string | null;
}
interface DeliveryRow {
  id: string;
  outboxId: string;
  webhookId: string;
  status: string;
  lockToken?: string | null;
  lastError?: string | null;
}

const text = (row: OutboxRow) => decodeOutboxPayload(row.payload);
const hasPii = (body: string) => PII_VALUES.some((value) => body.includes(value));

async function isAtomic(kind: Parameters<typeof createCrmWorld>[0]): Promise<boolean> {
  const probe = await createCrmWorld<Auth>(kind, crm({ authorize: () => true }));
  return probe.db.transaction(async (trx) => (trx as unknown) !== probe.db);
}

async function setup(
  kind: Parameters<typeof createCrmWorld>[0],
  mode: Mode,
  authorize: CrmAuthorize = () => true,
  extra: Record<string, unknown> = {},
) {
  const requests: CrmWebhookRequest[] = [];
  const respond = { ok: (): CrmWebhookResponse => ({ status: 200 }) };
  const options = {
    activities: true,
    notes: true,
    tags: true,
    deals: true,
    customAttributes: true,
    lifecycle,
    authorize,
    ...extra,
    webhooks: {
      outbox: mode,
      leaseMs: LEASE_MS,
      retry: { maxAttempts: 5 },
      transport: async (request: CrmWebhookRequest): Promise<CrmWebhookResponse> => {
        requests.push(request);
        return request.url === OK_URL ? respond.ok() : { status: 500 };
      },
    },
  };
  const world = await createCrmWorld<Auth>(kind, crm(options as never));
  const me = await world.signUp("ops@example.com");
  const context = await (
    world.auth as unknown as { $context: Promise<{ secret: string; adapter: DBAdapter }> }
  ).$context;
  const resolved = resolveCrmOptions(options as never);
  const api = world.auth.api;
  const headers = me.headers;
  const dispatch = (at?: Date, adapter: DBAdapter = world.db) =>
    dispatchCrmWebhooks(
      {
        adapter,
        options: resolved,
        authSecret: context.secret,
        ...(at ? { now: () => at } : {}),
      },
      {},
    );
  const later = (ms: number) => new Date(Date.now() + ms);
  const outbox = () => world.db.findMany<OutboxRow>({ model: CRM_MODELS.outbox });
  const deliveries = () => world.db.findMany<DeliveryRow>({ model: CRM_MODELS.webhookDelivery });
  const hooks = async () => {
    const ok = await api.crmCreateWebhook({ body: { url: OK_URL, events: ["*"] }, headers });
    const down = await api.crmCreateWebhook({ body: { url: DOWN_URL, events: ["*"] }, headers });
    return { ok: ok.webhook, down: down.webhook };
  };
  await api.crmCreateAttribute({
    body: { entityType: "contact", key: "nickname", label: "Nickname", type: "string" },
    headers,
  });
  const createContact = () =>
    api.crmCreateContact({ body: { ...PII, attributes: { nickname: NICKNAME } }, headers });
  const deleteContact = (contactId: string) =>
    api.crmDeleteContact({ body: { contactId }, headers });
  /** Writes an outbox row directly, as a concurrent writer would. */
  const writeEvent = (
    data: Partial<OutboxRow> & { event: string; payload: unknown; scopeId?: string },
  ) =>
    world.db.create<Record<string, unknown>, OutboxRow>({
      model: CRM_MODELS.outbox,
      data: {
        scopeId: data.scopeId ?? "default",
        eventId: `evt_${Math.random().toString(36).slice(2)}`,
        event: data.event,
        payload: encodeOutboxPayload(data.payload),
        status: data.status ?? "pending",
        attempts: 0,
        availableAt: new Date(Date.now() - 1000),
        lockToken: null,
        lastError: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  const writeDelivery = (row: OutboxRow, webhookId: string) =>
    world.db.create<Record<string, unknown>, DeliveryRow>({
      model: CRM_MODELS.webhookDelivery,
      data: {
        scopeId: row.scopeId,
        webhookId,
        outboxId: row.id,
        eventId: row.eventId,
        event: row.event,
        status: "pending",
        attempts: 0,
        responseStatus: null,
        lastError: null,
        nextAttemptAt: new Date(Date.now() - 1000),
        deliveredAt: null,
        lockToken: null,
      },
    });
  return {
    world,
    /** The adapter the endpoints use (patch it to inject failures). */
    endpointAdapter: context.adapter,
    api,
    me,
    headers,
    requests,
    respond,
    dispatch,
    later,
    outbox,
    deliveries,
    hooks,
    createContact,
    deleteContact,
    writeEvent,
    writeDelivery,
  };
}

/**
 * An adapter for the dispatcher that runs `action` once, right after the
 * first `findOne` matching `when` returned (or before, with `before`).
 */
function interceptFindOne(
  db: DBAdapter,
  when: (query: { model: string; where?: Where[] }) => boolean,
  action: () => Promise<unknown>,
  order: "before" | "after" = "after",
): DBAdapter {
  let armed = true;
  const spy = Object.create(db) as DBAdapter;
  spy.findOne = (async (query: { model: string; where?: Where[] }) => {
    const hit = armed && when(query);
    if (hit) armed = false;
    if (hit && order === "before") await action();
    const result = await db.findOne(query as never);
    if (hit && order === "after") await action();
    return result;
  }) as DBAdapter["findOne"];
  return spy;
}

/**
 * Makes the next `updateMany` of the outbox (on the adapter and on the
 * transaction adapters it hands out) fail with a driver-like error whose
 * message quotes stored values, optionally only once `when()` holds.
 * `inTransaction` is true for a call made inside `adapter.transaction()`,
 * also where the adapter runs no transactions and hands out itself (Better
 * Auth 1.6 test instances): `when` can then still tell the in-transaction
 * steps from the best-effort final pass, which runs after the callback.
 */
function injectOutboxUpdateFailure(
  adapter: DBAdapter,
  when: (inTransaction: boolean) => Promise<boolean> = async () => true,
) {
  const originalUpdateMany = adapter.updateMany;
  const originalTransaction = adapter.transaction;
  const state = { fired: false, restore: () => {} };
  /** Open `adapter.transaction()` callbacks (requests in a test run one at a time). */
  let depth = 0;
  const wrap = <A extends Pick<DBAdapter, "updateMany">>(
    target: A,
    base: A["updateMany"],
    inTransaction: () => boolean,
  ) => {
    target.updateMany = (async (query: { model: string }) => {
      if (!state.fired && query.model === CRM_MODELS.outbox && (await when(inTransaction()))) {
        state.fired = true;
        const error = new Error(`duplicate value "${PII.email}" for payload ${PII.phone}`);
        (error as { code?: string }).code = "ER_TEST";
        throw error;
      }
      return base.call(target, query as never);
    }) as A["updateMany"];
  };
  wrap(adapter, originalUpdateMany.bind(adapter), () => depth > 0);
  adapter.transaction = (async (fn: (trx: DBTransactionAdapter) => Promise<unknown>) =>
    originalTransaction.call(adapter, async (trx) => {
      if ((trx as unknown) !== adapter) wrap(trx, trx.updateMany.bind(trx), () => true);
      depth++;
      try {
        return await fn(trx);
      } finally {
        depth--;
      }
    })) as DBAdapter["transaction"];
  state.restore = () => {
    adapter.updateMany = originalUpdateMany;
    adapter.transaction = originalTransaction;
  };
  return state;
}

const IN_SCOPE = new Set([
  "contact.created",
  "contact.updated",
  "contact.linked",
  "contact.unlinked",
  "note.created",
  "note.updated",
  "activity.created",
  "activity.updated",
  "activity.tracked",
]);

describe.each(getTestKinds())("R-01 contact erasure on %s", (kind) => {
  let atomic: boolean | undefined;
  const runnable = async (mode: Mode) => {
    atomic ??= await isAtomic(kind);
    return mode === "best-effort" || atomic;
  };
  const modes: Mode[] = ["transactional", "best-effort"];

  describe.each(modes)("%s outbox", (mode) => {
    it("T-ERASE-OUTBOX: redacts every in-scope event, cancels pending deliveries, keeps the rest", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      const { ok, down } = await t.hooks();
      const { api, headers } = t;

      // Every in-scope event type, plus out-of-scope events about the contact.
      const contact = await t.createContact();
      await api.crmUpdateContact({
        body: { contactId: contact.id, phone: "+49 30 7654321" },
        headers,
      });
      await api.crmLinkContactUser({ body: { contactId: contact.id, userId: t.me.id }, headers });
      await api.crmUnlinkContactUser({ body: { contactId: contact.id }, headers });
      const note = await api.crmCreateNote({
        body: { contactId: contact.id, content: "Erika prefers calls after 6pm" },
        headers,
      });
      await api.crmUpdateNote({
        body: { noteId: note.id, content: "Erika Mustermann prefers calls" },
        headers,
      });
      const activity = await api.crmCreateActivity({
        body: { type: "call", title: "Call with Erika Mustermann", contactId: contact.id },
        headers,
      });
      await api.crmUpdateActivity({
        body: { activityId: activity.id, title: "Call with Erika (erika@example.com)" },
        headers,
      });
      await api.crmTrackActivity({
        body: {
          contactId: contact.id,
          type: "feature_used",
          properties: { email: PII.email },
        },
      });
      const tag = await api.crmCreateTag({ body: { name: "VIP" }, headers });
      await api.crmAssignTag({
        body: { tagId: tag.id, entityType: "contact", entityId: contact.id },
        headers,
      });
      const deal = await api.crmCreateDeal({
        body: { pipeline: "deal", name: "Rollout" },
        headers,
      });
      await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: contact.id }, headers });

      // Another contact of the same scope (isolation).
      const other = await api.crmCreateContact({
        body: { firstName: "Max", email: "max@example.com" },
        headers,
      });
      await api.crmCreateNote({ body: { contactId: other.id, content: "Max's note" }, headers });

      // Same contact id and e-mail in another scope (isolation).
      const foreign = await t.writeEvent({
        scopeId: "other-scope",
        event: "contact.created",
        payload: { contact: { id: contact.id, ...PII } },
        status: "processed",
      });

      // Fan out and attempt: "ok" succeeds, "down" is retrying.
      await t.dispatch();
      // One more event, still queued (pending outbox row) at deletion time …
      await api.crmUpdateContact({ body: { contactId: contact.id, lastName: "Muster" }, headers });
      // … and one held (P-15): pending, future, locked by its writer.
      const queued = (await t.outbox()).filter((row) => row.status === "pending");
      expect(queued).toHaveLength(1);
      const held = await api.crmUpdateContact({
        body: { contactId: contact.id, firstName: "Erika M." },
        headers,
      });
      expect(held).toBeTruthy();
      const heldRow = (await t.outbox()).find(
        (row) => row.status === "pending" && row.id !== queued[0]?.id,
      ) as OutboxRow;
      await t.world.db.update({
        model: CRM_MODELS.outbox,
        where: [{ field: "id", value: heldRow.id }],
        update: { lockToken: "held-token", availableAt: t.later(LEASE_MS) },
      });
      // A delivery leased by a running attempt, and a dead-lettered one.
      const downDeliveries = (await t.deliveries()).filter((d) => d.webhookId === down.id);
      const [leased, deadLettered] = downDeliveries;
      await t.world.db.update({
        model: CRM_MODELS.webhookDelivery,
        where: [{ field: "id", value: (leased as DeliveryRow).id }],
        update: { lockToken: "lease-token", nextAttemptAt: t.later(LEASE_MS) },
      });
      await t.world.db.update({
        model: CRM_MODELS.webhookDelivery,
        where: [{ field: "id", value: (deadLettered as DeliveryRow).id }],
        update: { status: "failed", nextAttemptAt: null },
      });

      const before = new Map((await t.outbox()).map((row) => [row.id, row]));
      const deliveriesBefore = new Map((await t.deliveries()).map((row) => [row.id, row]));
      const subjectOf = (row: OutboxRow) => {
        const body = text(row);
        return body.includes(contact.id) ? contact.id : body.includes(other.id) ? other.id : null;
      };
      const ours = [...before.values()].filter(
        (row) =>
          row.scopeId === "default" && IN_SCOPE.has(row.event) && subjectOf(row) === contact.id,
      );
      expect(new Set(ours.map((row) => row.event))).toEqual(IN_SCOPE);

      // The custom attribute value travels in the contact payloads.
      expect([...before.values()].some((row) => text(row).includes(NICKNAME))).toBe(true);

      t.requests.length = 0;
      await t.deleteContact(contact.id);

      const after = new Map((await t.outbox()).map((row) => [row.id, row]));
      const marker = JSON.stringify(crmErasureMarker(contact.id));
      for (const row of ours) {
        const now = after.get(row.id) as OutboxRow;
        expect(text(now), row.event).toBe(marker);
        if (before.get(row.id)?.status === "pending") {
          expect(now).toMatchObject({ status: "processed", lastError: "subject erased" });
          expect(now.lockToken).not.toBe(before.get(row.id)?.lockToken);
        }
      }
      // No stored payload of the scope holds the contact's PII any more.
      for (const row of after.values()) {
        if (row.scopeId === "default") expect(hasPii(text(row)), row.event).toBe(false);
      }
      // Out-of-scope events, the other contact's events and the other
      // scope's row are unchanged.
      for (const [id, row] of before) {
        if (ours.some((mine) => mine.id === id)) continue;
        expect(text(after.get(id) as OutboxRow), row.event).toBe(text(row));
      }
      expect(text(after.get(foreign.id) as OutboxRow)).toBe(text(foreign));
      expect(after.has(foreign.id)).toBe(true);
      // contact.deleted was recorded with the delete (R-14 / F-1).
      const deletedEvent = [...after.values()].find((row) => row.event === "contact.deleted");
      expect(JSON.parse(text(deletedEvent as OutboxRow))).toEqual({
        contactId: contact.id,
        scopeId: "default",
      });

      // Deliveries of in-scope rows: pending ones canceled, the rest kept.
      const ourIds = new Set(ours.map((row) => row.id));
      for (const row of await t.deliveries()) {
        const was = deliveriesBefore.get(row.id) as DeliveryRow;
        if (ourIds.has(row.outboxId) && was.status === "pending") {
          expect(row).toMatchObject({ status: "canceled", lastError: "subject erased" });
          expect(row.lockToken).not.toBe(was.lockToken);
        } else {
          expect(row.status).toBe(was.status);
        }
      }

      // The held events' writer can no longer release them.
      await releaseCrmOutboxHold(t.world.db, {
        eventIds: [heldRow.eventId],
        token: "held-token",
        availableAt: new Date(0),
      });
      expect((await t.outbox()).find((row) => row.id === heldRow.id)).toMatchObject({
        status: "processed",
      });

      // Later dispatcher runs send nothing about the contact, but
      // contact.deleted reaches the receiver.
      for (const at of [undefined, t.later(LEASE_MS * 2), t.later(LEASE_MS * 100)]) {
        await t.dispatch(at);
      }
      expect(t.requests.filter((request) => hasPii(request.body))).toEqual([]);
      expect(
        t.requests.some(
          (request) =>
            request.url === OK_URL &&
            (JSON.parse(request.body) as { type: string }).type === "contact.deleted",
        ),
      ).toBe(true);

      // Retry: a redacted event is refused (409); an out-of-scope one is not.
      const all = await t.deliveries();
      const succeededOurs = all.find(
        (row) => ourIds.has(row.outboxId) && row.webhookId === ok.id && row.status === "succeeded",
      ) as DeliveryRow;
      expect(
        await rejection(
          api.crmRetryWebhookDelivery({ body: { deliveryId: succeededOurs.id }, headers }),
        ),
      ).toEqual({ status: "CONFLICT", code: "WEBHOOK_EVENT_ERASED" });
      const canceledOurs = all.find(
        (row) => ourIds.has(row.outboxId) && row.status === "canceled",
      ) as DeliveryRow;
      expect(
        await rejection(
          api.crmRetryWebhookDelivery({ body: { deliveryId: canceledOurs.id }, headers }),
        ),
      ).toEqual({ status: "CONFLICT", code: "WEBHOOK_EVENT_ERASED" });
      const tagRow = [...after.values()].find((row) => row.event === "tag.assigned") as OutboxRow;
      const tagDelivery = all.find(
        (row) => row.outboxId === tagRow.id && row.status !== "pending",
      ) as DeliveryRow;
      await expect(
        api.crmRetryWebhookDelivery({ body: { deliveryId: tagDelivery.id }, headers }),
      ).resolves.toMatchObject({ status: "pending" });
    });

    it("is idempotent: repeating the erasure changes nothing and does not fail", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.hooks();
      const contact = await t.createContact();
      await t.dispatch();
      await t.deleteContact(contact.id);
      const snapshot = async () =>
        JSON.stringify(
          [...(await t.outbox())].map((row) => [row.id, text(row), row.status]).sort(),
        ) + JSON.stringify([...(await t.deliveries())].map((row) => [row.id, row.status]).sort());
      const first = await snapshot();
      const again = crmContactEventErasure(
        t.world.db,
        { scopeId: "default", contactId: contact.id },
        { leaseMs: LEASE_MS },
      );
      await again.discover();
      await again.redactDiscovered();
      await t.world.db.transaction((trx) => again.eraseIn(trx as DBTransactionAdapter as never));
      await again.finalPass();
      expect(await snapshot()).toBe(first);
      // The public call answers 404 for a contact that no longer exists.
      expect(await rejection(t.deleteContact(contact.id))).toEqual({
        status: "NOT_FOUND",
        code: "CONTACT_NOT_FOUND",
      });
    });

    it("erases nothing when the delete is not authorized", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode, ({ action }) => action !== "contact:delete");
      await t.hooks();
      const contact = await t.createContact();
      const before = (await t.outbox()).map(text);
      const denied = await rejection(t.deleteContact(contact.id));
      // Denied deletes answer like a missing contact (deny-as-not-found).
      expect(denied).toEqual({ status: "NOT_FOUND", code: "CONTACT_NOT_FOUND" });
      expect((await t.outbox()).map(text)).toEqual(before);
      expect(before.some(hasPii)).toBe(true);
    });

    it("concurrency: erasure between the attempt's claim and its payload read sends nothing", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.api.crmCreateWebhook({
        body: { url: OK_URL, events: ["contact.created"] },
        headers: t.headers,
      });
      const contact = await t.createContact();
      const spy = interceptFindOne(
        t.world.db,
        (query) => query.model === CRM_MODELS.outbox,
        () => t.deleteContact(contact.id),
        "before",
      );
      await t.dispatch(undefined, spy);
      expect(t.requests).toEqual([]);
      const [delivery] = await t.deliveries();
      expect(delivery).toMatchObject({ status: "canceled", lastError: "subject erased" });
      await t.dispatch(t.later(LEASE_MS * 2));
      expect(t.requests).toEqual([]);
    });

    it("AQ-02: erasure after the final pre-send check: the outcome is discarded and never retried", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.api.crmCreateWebhook({
        body: { url: OK_URL, events: ["contact.created"] },
        headers: t.headers,
      });
      const contact = await t.createContact();
      // The final check's lease read is the delivery read by `id`.
      const spy = interceptFindOne(
        t.world.db,
        (query) =>
          query.model === CRM_MODELS.webhookDelivery &&
          (query.where ?? []).some((clause) => clause.field === "id"),
        () => t.deleteContact(contact.id),
        "after",
      );
      const run = await t.dispatch(undefined, spy);
      // The request had passed its check: it is "on the wire" (accepted
      // residual, legal §16.2 point 5) …
      expect(t.requests).toHaveLength(1);
      // … but its outcome is not recorded, and it is never sent again.
      expect(run.attempts).toEqual([]);
      const [delivery] = await t.deliveries();
      expect(delivery).toMatchObject({ status: "canceled", lastError: "subject erased" });
      await t.dispatch(t.later(LEASE_MS * 2));
      await t.dispatch(t.later(LEASE_MS * 100));
      expect(t.requests).toHaveLength(1);
    });

    it("M-3 (b): erasure while a fan-out holds its lease: the fan-out is undone and nothing is sent", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.api.crmCreateWebhook({
        body: { url: OK_URL, events: ["contact.created"] },
        headers: t.headers,
      });
      const contact = await t.createContact();
      // The fan-out has claimed the row (its lease) and checked the subject;
      // the erasure commits right before the fan-out's transaction starts.
      let armed = true;
      const spy = Object.create(t.world.db) as DBAdapter;
      spy.transaction = (async (fn: (trx: DBTransactionAdapter) => Promise<unknown>) => {
        if (armed) {
          armed = false;
          const [claimed] = await t.outbox();
          expect(claimed?.lockToken).toBeTruthy();
          await t.deleteContact(contact.id);
        }
        return t.world.db.transaction(fn as never);
      }) as DBAdapter["transaction"];
      const run = await t.dispatch(undefined, spy);
      expect(run.events).toMatchObject({ claimed: 1, processed: 0, failed: 0 });
      await t.dispatch(t.later(LEASE_MS * 2));
      await t.dispatch(t.later(LEASE_MS * 100));
      expect(t.requests).toEqual([]);
      // Rolled back (transactions) or canceled at attempt time (no transactions).
      for (const delivery of await t.deliveries()) expect(delivery.status).toBe("canceled");
      const [row] = (await t.outbox()).filter((r) => r.event === "contact.created");
      expect(row).toMatchObject({ status: "processed", lastError: "subject erased" });
      expect(hasPii(text(row as OutboxRow))).toBe(false);
    });

    it("AUD-015-A01: an event committed and fanned out inside the erasure window is never sent", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      const { ok } = await t.hooks();
      const contact = await t.createContact();
      await t.dispatch();
      await t.deleteContact(contact.id);
      t.requests.length = 0;
      // The state a missed row leaves: written after the in-transaction
      // re-scan, fanned out before the erasure committed (not redacted,
      // already processed, a pending delivery).
      const missed = await t.writeEvent({
        event: "note.created",
        payload: { note: { id: "n_missed", contactId: contact.id, content: "Erika, again" } },
        status: "processed",
      });
      await t.writeDelivery(missed, ok.id);
      await t.dispatch();
      await t.dispatch(t.later(LEASE_MS * 2));
      // Only contact.deleted is sent; nothing of the missed event.
      expect(t.requests.filter((request) => hasPii(request.body))).toEqual([]);
      expect(t.requests.filter((request) => request.body.includes(missed.eventId))).toEqual([]);
      const row = (await t.outbox()).find((r) => r.id === missed.id) as OutboxRow;
      expect(text(row)).toBe(JSON.stringify(crmErasureMarker(contact.id)));
      for (const delivery of (await t.deliveries()).filter((d) => d.outboxId === missed.id)) {
        expect(delivery).toMatchObject({ status: "canceled", lastError: "subject erased" });
      }
    });

    it("M-3 (a): an event written for the contact after the final pass is never sent and is redacted", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.hooks();
      const contact = await t.createContact();
      await t.deleteContact(contact.id);
      await t.dispatch();
      t.requests.length = 0;
      const late = await t.writeEvent({
        event: "activity.tracked",
        payload: { activity: { id: "a_late", contactId: contact.id, properties: PII } },
      });
      const run = await t.dispatch();
      expect(t.requests).toEqual([]);
      expect(run.events.processed).toBe(0);
      expect((await t.deliveries()).filter((d) => d.outboxId === late.id)).toEqual([]);
      const row = (await t.outbox()).find((r) => r.id === late.id) as OutboxRow;
      expect(row).toMatchObject({ status: "processed", lastError: "subject erased" });
      expect(hasPii(text(row))).toBe(false);
    });

    it("lifecycle (audit §R4.3 item 6): create, erase, retry 409, dispatch nothing, prune, erase again", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.api.crmCreateWebhook({
        body: { url: DOWN_URL, events: ["contact.created"] },
        headers: t.headers,
      });
      // 1. create → event pending
      const contact = await t.createContact();
      const [created] = await t.outbox();
      expect(created).toMatchObject({ event: "contact.created", status: "pending" });
      expect(hasPii(text(created as OutboxRow))).toBe(true);
      await t.dispatch(); // receiver down: the delivery is retrying
      const [retrying] = await t.deliveries();
      expect(retrying).toMatchObject({ status: "pending" });
      // 2. erase → marker plus canceled deliveries
      await t.deleteContact(contact.id);
      const [erased] = await t.outbox();
      expect(text(erased as OutboxRow)).toBe(JSON.stringify(crmErasureMarker(contact.id)));
      const [canceled] = await t.deliveries();
      expect(canceled).toMatchObject({ status: "canceled", lastError: "subject erased" });
      // 3. retry → 409, with no payload content in the error
      const error = await t.api
        .crmRetryWebhookDelivery({
          body: { deliveryId: (canceled as DeliveryRow).id },
          headers: t.headers,
        })
        .then(
          () => {
            throw new Error("expected a rejection");
          },
          (e: unknown) => e,
        );
      expect(error).toMatchObject({ status: "CONFLICT", body: { code: "WEBHOOK_EVENT_ERASED" } });
      expect(hasPii(JSON.stringify(error)) || hasPii(String(error))).toBe(false);
      // 4. dispatch → no request
      const sent = t.requests.length;
      await t.dispatch(t.later(LEASE_MS * 2));
      await t.dispatch(t.later(LEASE_MS * 100));
      expect(t.requests).toHaveLength(sent);
      // 5. prune → row gone
      await pruneCrmWebhookEvents(
        { adapter: t.world.db },
        { olderThanSeconds: 0, includeFailed: true },
      );
      expect((await t.outbox()).find((row) => row.id === (erased as OutboxRow).id)).toBeUndefined();
      expect(await t.deliveries()).toEqual([]);
      // 6. a second erase succeeds and changes nothing. (The public
      //    crmDeleteContact answers 404 for a deleted contact.)
      const again = crmContactEventErasure(
        t.world.db,
        { scopeId: "default", contactId: contact.id },
        { leaseMs: LEASE_MS },
      );
      await again.discover();
      await again.redactDiscovered();
      await again.finalPass();
      expect(await rejection(t.deleteContact(contact.id))).toEqual({
        status: "NOT_FOUND",
        code: "CONTACT_NOT_FOUND",
      });
    });

    it("failure injection: a database error during the erasure is a fixed 500 without PII, and a repeat completes", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.hooks();
      const contact = await t.createContact();
      await t.dispatch();
      // The next outbox update fails with a driver-like error quoting a value.
      const failing = injectOutboxUpdateFailure(t.endpointAdapter);
      const error = await t.deleteContact(contact.id).then(
        () => {
          throw new Error("expected a rejection");
        },
        (e: unknown) => e,
      );
      failing.restore();
      expect(failing.fired).toBe(true);
      expect(error).toMatchObject({
        status: "INTERNAL_SERVER_ERROR",
        body: { code: "CONTACT_ERASURE_FAILED" },
      });
      expect(hasPii(JSON.stringify(error)) || hasPii(String(error))).toBe(false);
      // Never reported as done: the contact still exists (transactional:
      // rolled back; best-effort: the failure came before the delete).
      const still = await t.world.db.findOne({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      });
      expect(still).not.toBeNull();
      // Repeating the call completes the erasure.
      const sentBefore = t.requests.length;
      await t.deleteContact(contact.id);
      for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
      await t.dispatch(t.later(LEASE_MS * 2));
      await t.dispatch(t.later(LEASE_MS * 100));
      expect(t.requests.slice(sentBefore).filter((request) => hasPii(request.body))).toEqual([]);
    });

    // Best-effort mode only: there the final pass runs after the commit.
    if (mode === "best-effort")
      it("failure injection after the contact is deleted (best-effort final pass): fixed 500, nothing sent later", async () => {
        const t = await setup(kind, mode);
        await t.hooks();
        const contact = await t.createContact();
        await t.dispatch();
        const sentBefore = t.requests.length;
        // Fail the first outbox update made after the contact row is gone.
        const failing = injectOutboxUpdateFailure(t.endpointAdapter, async () => {
          const row = await t.world.db.findOne({
            model: CRM_MODELS.contact,
            where: [{ field: "id", value: contact.id }],
          });
          return row === null;
        });
        const result = await rejection(t.deleteContact(contact.id));
        failing.restore();
        expect(failing.fired).toBe(true);
        expect(result).toEqual({ status: "INTERNAL_SERVER_ERROR", code: "CONTACT_ERASURE_FAILED" });
        // The rows discovered before the delete were already redacted; the
        // dispatcher never sends the contact's data.
        for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
        await t.dispatch(t.later(LEASE_MS * 2));
        await t.dispatch(t.later(LEASE_MS * 100));
        expect(t.requests.slice(sentBefore).filter((request) => hasPii(request.body))).toEqual([]);
      });

    describe("crmEraseContact (server-only; legal §17.6 recovery path)", () => {
      const erase = (t: Awaited<ReturnType<typeof setup>>, body: Record<string, unknown>) =>
        (
          t.api as unknown as {
            crmEraseContact: (input: { body: Record<string, unknown> }) => Promise<{
              success: true;
              contactDeleted: boolean;
              eventsErased: number;
              deletedEventRecorded: boolean;
            }>;
          }
        ).crmEraseContact({ body });
      const deletedEvents = async (t: Awaited<ReturnType<typeof setup>>, contactId: string) =>
        (await t.outbox()).filter(
          (row) =>
            row.event === "contact.deleted" &&
            row.scopeId === "default" &&
            (JSON.parse(text(row)) as { contactId?: string }).contactId === contactId,
        );

      /** The scope's outbox rows holding the erasure marker for the id. */
      const markers = async (t: Awaited<ReturnType<typeof setup>>, contactId: string) =>
        (await t.outbox()).filter(
          (row) =>
            row.scopeId === "default" && text(row) === JSON.stringify(crmErasureMarker(contactId)),
        ).length;

      it("(c) completes an erasure after a failed delete, and is idempotent (f)", async (ctx) => {
        if (!(await runnable(mode))) return ctx.skip();
        const t = await setup(kind, mode);
        await t.hooks();
        const contact = await t.createContact();
        await t.api.crmCreateNote({
          body: { contactId: contact.id, content: "Erika prefers calls" },
          headers: t.headers,
        });
        // The delete fails at its first outbox update (both modes).
        const failing = injectOutboxUpdateFailure(t.endpointAdapter);
        expect(await rejection(t.deleteContact(contact.id))).toEqual({
          status: "INTERNAL_SERVER_ERROR",
          code: "CONTACT_ERASURE_FAILED",
        });
        failing.restore();
        // Recovery through the documented call.
        const first = await erase(t, { contactId: contact.id });
        for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
        expect(await deletedEvents(t, contact.id)).toHaveLength(1);
        // §18.5: the result reports what was found.
        expect(first).toEqual({
          success: true,
          contactDeleted: true,
          eventsErased: await markers(t, contact.id),
          deletedEventRecorded: true,
          activityRecordsDeleted: 0,
          activityRecordsRedacted: 0,
          activityRecords: "erase",
        });
        expect(first.eventsErased).toBeGreaterThanOrEqual(2);
        // (f) idempotent: again on the now-deleted id, nothing changes.
        const before = JSON.stringify(
          (await t.outbox()).map((row) => [row.id, text(row), row.status]),
        );
        await expect(erase(t, { contactId: contact.id })).resolves.toEqual({
          success: true,
          contactDeleted: false,
          eventsErased: first.eventsErased,
          deletedEventRecorded: false,
          activityRecordsDeleted: 0,
          activityRecordsRedacted: 0,
          activityRecords: "erase",
        });
        expect(
          JSON.stringify((await t.outbox()).map((row) => [row.id, text(row), row.status])),
        ).toBe(before);
        expect(await deletedEvents(t, contact.id)).toHaveLength(1);
        t.requests.length = 0;
        await t.dispatch(t.later(LEASE_MS * 2));
        expect(t.requests.filter((request) => hasPii(request.body))).toEqual([]);
      });

      if (mode === "best-effort") {
        it("(c) completes an erasure whose final pass failed after the contact delete", async () => {
          const t = await setup(kind, mode);
          await t.hooks();
          const contact = await t.createContact();
          // A row the pre-delete pass cannot see: written for the contact
          // while the delete runs, like a concurrent writer (M-3 (a)).
          let late: OutboxRow | undefined;
          // Fires at the first outbox update after the commit (the final pass).
          const failing = injectOutboxUpdateFailure(t.endpointAdapter, async (inTransaction) => {
            if (inTransaction) return false;
            const row = await t.world.db.findOne({
              model: CRM_MODELS.contact,
              where: [{ field: "id", value: contact.id }],
            });
            if (row !== null) return false;
            late ??= await t.writeEvent({
              event: "note.created",
              payload: { note: { id: "n_late", contactId: contact.id, content: PII.email } },
              status: "processed",
            });
            return true;
          });
          expect(await rejection(t.deleteContact(contact.id))).toEqual({
            status: "INTERNAL_SERVER_ERROR",
            code: "CONTACT_ERASURE_FAILED",
          });
          failing.restore();
          expect(late).toBeDefined();
          expect(hasPii(text((await t.outbox()).find((r) => r.id === late?.id) as OutboxRow))).toBe(
            true,
          );
          expect(await rejection(t.deleteContact(contact.id))).toEqual({
            status: "NOT_FOUND",
            code: "CONTACT_NOT_FOUND",
          });
          const result = await erase(t, { contactId: contact.id });
          for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
          // The failed delete recorded one without `reason`; the recovery
          // adds the erasure event (D-105, R-31-S1).
          expect(await deletedEvents(t, contact.id)).toHaveLength(2);
          expect(result).toEqual({
            success: true,
            contactDeleted: false,
            eventsErased: await markers(t, contact.id),
            deletedEventRecorded: true,
            activityRecordsDeleted: 0,
            activityRecordsRedacted: 0,
            activityRecords: "erase",
          });
        });

        it("H-1 (legal §18.3): a failed final pass still runs afterDelete hooks and in-process handlers, once", async () => {
          const seen: string[] = [];
          const t = await setup(kind, mode, () => true, {
            events: {
              "contact.deleted": (payload: { contactId: string }) =>
                void seen.push(`event:${payload.contactId}`),
            },
            hooks: {
              contact: {
                afterDelete: ({ contact }: { contact: { id: string } }) =>
                  void seen.push(`hook:${contact.id}`),
              },
            },
          });
          await t.hooks();
          const contact = await t.createContact();
          const failing = injectOutboxUpdateFailure(t.endpointAdapter, async (inTransaction) => {
            if (inTransaction) return false;
            const row = await t.world.db.findOne({
              model: CRM_MODELS.contact,
              where: [{ field: "id", value: contact.id }],
            });
            return row === null;
          });
          expect(await rejection(t.deleteContact(contact.id))).toEqual({
            status: "INTERNAL_SERVER_ERROR",
            code: "CONTACT_ERASURE_FAILED",
          });
          failing.restore();
          expect(seen).toEqual([`hook:${contact.id}`, `event:${contact.id}`]);
          // The recovery completes the erasure without a second in-process
          // notification. It stores the erasure event for webhook receivers
          // next to the delete's event without `reason` (D-105, R-31-S1).
          await erase(t, { contactId: contact.id });
          expect(seen).toEqual([`hook:${contact.id}`, `event:${contact.id}`]);
          expect(await deletedEvents(t, contact.id)).toHaveLength(2);
        });

        it("H-1: a throwing afterDelete hook does not hide the incomplete erasure", async () => {
          const seen: string[] = [];
          const t = await setup(kind, mode, () => true, {
            events: { "contact.deleted": () => void seen.push("event") },
            hooks: {
              contact: {
                afterDelete: () => {
                  throw new Error(`hook failed for ${PII.email}`);
                },
              },
            },
          });
          await t.hooks();
          const contact = await t.createContact();
          const failing = injectOutboxUpdateFailure(t.endpointAdapter, async (inTransaction) => {
            if (inTransaction) return false;
            const row = await t.world.db.findOne({
              model: CRM_MODELS.contact,
              where: [{ field: "id", value: contact.id }],
            });
            return row === null;
          });
          expect(await rejection(t.deleteContact(contact.id))).toEqual({
            status: "INTERNAL_SERVER_ERROR",
            code: "CONTACT_ERASURE_FAILED",
          });
          failing.restore();
          expect(seen).toEqual(["event"]);
        });
      }

      it("(e) legacy residue: redacts a contact deleted before 0.1.5 and records contact.deleted", async (ctx) => {
        if (!(await runnable(mode))) return ctx.skip();
        const t = await setup(kind, mode);
        const { ok } = await t.hooks();
        const legacyId = "legacy_contact_1";
        const created = await t.writeEvent({
          event: "contact.created",
          payload: { contact: { id: legacyId, ...PII } },
          status: "processed",
        });
        const delivered = await t.writeDelivery(created, ok.id);
        await t.world.db.update({
          model: CRM_MODELS.webhookDelivery,
          where: [{ field: "id", value: delivered.id }],
          update: { status: "succeeded", deliveredAt: new Date() },
        });
        await t.writeEvent({
          event: "activity.tracked",
          payload: { activity: { id: "a_old", contactId: legacyId, properties: PII } },
          status: "failed",
        });
        expect(await deletedEvents(t, legacyId)).toEqual([]);
        await expect(erase(t, { contactId: legacyId })).resolves.toEqual({
          success: true,
          contactDeleted: false,
          eventsErased: 2,
          deletedEventRecorded: true,
          activityRecordsDeleted: 0,
          activityRecordsRedacted: 0,
          activityRecords: "erase",
        });
        for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
        expect(await deletedEvents(t, legacyId)).toHaveLength(1);
        t.requests.length = 0;
        await t.dispatch();
        expect(t.requests.filter((request) => hasPii(request.body))).toEqual([]);
        expect(
          t.requests.some(
            (request) =>
              request.url === OK_URL &&
              (JSON.parse(request.body) as { type: string; data: { contactId: string } }).data
                .contactId === legacyId,
          ),
        ).toBe(true);
      });

      it("(d) scope isolation without a contact row: another scope's rows are untouched", async (ctx) => {
        if (!(await runnable(mode))) return ctx.skip();
        const t = await setup(kind, mode);
        await t.hooks();
        const id = "legacy_contact_2";
        const ours = await t.writeEvent({
          event: "contact.created",
          payload: { contact: { id, ...PII } },
          status: "processed",
        });
        const theirs = await t.writeEvent({
          scopeId: "other-scope",
          event: "contact.created",
          payload: { contact: { id, ...PII } },
          status: "processed",
        });
        await erase(t, { contactId: id });
        const rows = await t.outbox();
        expect(hasPii(text(rows.find((r) => r.id === ours.id) as OutboxRow))).toBe(false);
        expect(text(rows.find((r) => r.id === theirs.id) as OutboxRow)).toBe(text(theirs));
        // No contact.deleted was recorded in the other scope.
        expect(rows.filter((r) => r.scopeId === "other-scope")).toHaveLength(1);
        // Scope comes from trusted input only: an invalid scope is refused
        // before anything is read or written.
        const before = JSON.stringify(rows.map((r) => [r.id, text(r)]));
        expect(await rejection(erase(t, { contactId: id, scopeId: "other-scope" }))).toEqual({
          status: "BAD_REQUEST",
          code: "INVALID_SCOPE",
        });
        expect(JSON.stringify((await t.outbox()).map((r) => [r.id, text(r)]))).toBe(before);
      });

      it("(f) a failure during the recovery is a fixed 500 without PII, and a repeat completes", async (ctx) => {
        if (!(await runnable(mode))) return ctx.skip();
        const t = await setup(kind, mode);
        await t.hooks();
        const id = "legacy_contact_3";
        await t.writeEvent({
          event: "contact.updated",
          payload: { contact: { id, ...PII }, changes: ["email"] },
          status: "processed",
        });
        const failing = injectOutboxUpdateFailure(t.endpointAdapter);
        const error = await erase(t, { contactId: id }).then(
          () => {
            throw new Error("expected a rejection");
          },
          (e: unknown) => e,
        );
        failing.restore();
        expect(error).toMatchObject({
          status: "INTERNAL_SERVER_ERROR",
          body: { code: "CONTACT_ERASURE_FAILED" },
        });
        expect(hasPii(JSON.stringify(error)) || hasPii(String(error))).toBe(false);
        await erase(t, { contactId: id });
        for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
      });

      describe("F1 (AUD-015-A03): deletedEventRecorded is true only when contact.deleted was stored", () => {
        const subscriptions = {
          none: undefined,
          disabled: { events: ["contact.deleted"], enabled: false },
          "contact.deleted": { events: ["contact.deleted"] },
          "*": { events: ["*"] },
          "other events only": { events: ["contact.created"] },
        } as const;
        for (const [name, hook] of Object.entries(subscriptions)) {
          const stores = name === "contact.deleted" || name === "*";
          it(`subscription ${name}: live delete and recovery report ${stores}`, async (ctx) => {
            if (!(await runnable(mode))) return ctx.skip();
            const seen: string[] = [];
            const t = await setup(kind, mode, () => true, {
              events: {
                "contact.deleted": (payload: { contactId: string }) =>
                  void seen.push(payload.contactId),
              },
            });
            if (hook) {
              const created = await t.api.crmCreateWebhook({
                body: { url: OK_URL, events: [...hook.events] },
                headers: t.headers,
              });
              if ("enabled" in hook) {
                await t.api.crmUpdateWebhook({
                  body: { webhookId: created.webhook.id, enabled: false },
                  headers: t.headers,
                });
              }
            }
            const contact = await t.createContact();
            // Live delete through crmEraseContact.
            const live = await erase(t, { contactId: contact.id });
            expect(live).toMatchObject({ contactDeleted: true, deletedEventRecorded: stores });
            expect(await deletedEvents(t, contact.id)).toHaveLength(stores ? 1 : 0);
            // Recovery on the same id: the event exists (stored) or cannot be stored.
            const again = await erase(t, { contactId: contact.id });
            expect(again).toMatchObject({ contactDeleted: false, deletedEventRecorded: false });
            expect(await deletedEvents(t, contact.id)).toHaveLength(stores ? 1 : 0);
            // Recovery on an id never seen: stored only where subscribed.
            const unknown = await erase(t, { contactId: "never_existed" });
            expect(unknown).toMatchObject({ contactDeleted: false, deletedEventRecorded: stores });
            expect(await deletedEvents(t, "never_existed")).toHaveLength(stores ? 1 : 0);
            // In-process handlers: once, by the delete; never by a recovery.
            await erase(t, { contactId: contact.id });
            await erase(t, { contactId: "never_existed" });
            expect(seen).toEqual([contact.id]);
          });
        }
      });

      it("§18.5: an id that matches nothing succeeds and says so", async (ctx) => {
        if (!(await runnable(mode))) return ctx.skip();
        const t = await setup(kind, mode);
        await t.hooks();
        const contact = await t.createContact();
        const before = (await t.outbox()).length;
        await expect(erase(t, { contactId: "no_such_contact" })).resolves.toEqual({
          success: true,
          contactDeleted: false,
          eventsErased: 0,
          deletedEventRecorded: true,
          activityRecordsDeleted: 0,
          activityRecordsRedacted: 0,
          activityRecords: "erase",
        });
        // Only the ids-only contact.deleted was added; the real contact is untouched.
        const rows = await t.outbox();
        expect(rows).toHaveLength(before + 1);
        expect(await deletedEvents(t, "no_such_contact")).toHaveLength(1);
        expect(rows.filter((row) => hasPii(text(row))).length).toBeGreaterThan(0);
        expect(
          await t.world.db.findOne({
            model: CRM_MODELS.contact,
            where: [{ field: "id", value: contact.id }],
          }),
        ).not.toBeNull();
      });

      it("is server-only and does not consult the authorize policy", async (ctx) => {
        if (!(await runnable(mode))) return ctx.skip();
        const policy = { deny: false };
        const t = await setup(kind, mode, () => !policy.deny);
        const contact = await t.world.db.create<Record<string, unknown>, { id: string }>({
          model: CRM_MODELS.contact,
          data: { scopeId: "default", ...PII, version: 0 },
        });
        const body = JSON.stringify({ contactId: contact.id });
        for (const path of [
          "contact/erase",
          "contact/eraseContact",
          "erase",
          "contact/delete-data",
        ]) {
          const response = await (
            t.world.auth as unknown as { handler: (request: Request) => Promise<Response> }
          ).handler(
            new Request(`http://localhost:3000/api/auth/crm/${path}`, {
              method: "POST",
              headers: new Headers([...t.headers, ["content-type", "application/json"]]),
              body,
            }),
          );
          expect(response.status, path).toBe(404);
        }
        // Positive control: the same handler and prefix reach a real route.
        const control = await (
          t.world.auth as unknown as { handler: (request: Request) => Promise<Response> }
        ).handler(
          new Request(
            `http://localhost:3000/api/auth/crm/contact/get?contactId=${encodeURIComponent(contact.id)}`,
            { method: "GET", headers: t.headers },
          ),
        );
        expect(control.status).toBe(200);
        expect(
          await t.world.db.findOne({
            model: CRM_MODELS.contact,
            where: [{ field: "id", value: contact.id }],
          }),
        ).not.toBeNull();
        // Trusted server code: the policy, now denying everything, is not asked.
        policy.deny = true;
        await expect(erase(t, { contactId: contact.id })).resolves.toEqual({
          success: true,
          contactDeleted: true,
          eventsErased: 0,
          // No webhook in this scope: nothing is stored (AUD-015-A03).
          deletedEventRecorded: false,
          activityRecordsDeleted: 0,
          activityRecordsRedacted: 0,
          activityRecords: "erase",
        });
        expect(
          await t.world.db.findOne({
            model: CRM_MODELS.contact,
            where: [{ field: "id", value: contact.id }],
          }),
        ).toBeNull();
      });
    });

    it("events about a live contact are still delivered (no false positives)", async (ctx) => {
      if (!(await runnable(mode))) return ctx.skip();
      const t = await setup(kind, mode);
      await t.api.crmCreateWebhook({ body: { url: OK_URL, events: ["*"] }, headers: t.headers });
      const contact = await t.createContact();
      await t.api.crmCreateNote({
        body: { contactId: contact.id, content: "Hello" },
        headers: t.headers,
      });
      const run = await t.dispatch();
      expect(run.deliveries.succeeded).toBe(2);
      expect(t.requests.every((request) => request.url === OK_URL)).toBe(true);
      expect(t.requests.some((request) => request.body.includes(PII.email))).toBe(true);
    });
  });
});

/**
 * R-38-M1 / IMP-20 (Legal §38, §38.4): best-effort outbox on an adapter that
 * runs no transactions. The adapter's `transaction()` is replaced with
 * Better Auth's as-is behaviour (the callback runs with the adapter itself),
 * so this runs on every Better Auth version. A step after the contact row
 * is deleted fails: the delete is final, so the call still runs the
 * afterDelete hooks and in-process handlers once, then fails with the fixed
 * 500 (R-38-M4); a repeated crmEraseContact completes the CRM's erasure and
 * runs neither again.
 */
describe.each(getTestKinds())("R-38-M1 no-transaction adapter, best-effort, on %s", (kind) => {
  async function noTransactions(afterDelete?: (id: string) => void) {
    const seen: string[] = [];
    const t = await setup(kind, "best-effort", () => true, {
      events: {
        "contact.deleted": (payload: { contactId: string }) =>
          void seen.push(`event:${payload.contactId}`),
      },
      hooks: {
        contact: {
          afterDelete: ({ contact }: { contact: { id: string } }) => {
            seen.push(`hook:${contact.id}`);
            afterDelete?.(contact.id);
          },
        },
      },
    });
    const adapter = t.endpointAdapter;
    // No transactions: the callback runs with the adapter itself.
    adapter.transaction = (async (fn: (trx: DBTransactionAdapter) => Promise<unknown>) =>
      fn(adapter as unknown as DBTransactionAdapter)) as DBAdapter["transaction"];
    expect(await adapter.transaction(async (trx) => (trx as unknown) === adapter)).toBe(true);
    await t.hooks();
    const contact = await t.createContact();
    const contactRow = () =>
      t.world.db.findOne({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      });
    const deletedPayloads = async () =>
      (await t.outbox())
        .filter((row) => row.event === "contact.deleted")
        .map((row) => JSON.parse(text(row)) as Record<string, unknown>);
    const recover = () =>
      (
        t.api as unknown as {
          crmEraseContact: (input: {
            body: { contactId: string };
          }) => Promise<{ success: boolean; contactDeleted: boolean }>;
        }
      ).crmEraseContact({ body: { contactId: contact.id } });
    /** Fails the first outbox update inside the callback once the row is gone. */
    const failErasureStep = () => {
      const state = { firedInTransaction: undefined as boolean | undefined };
      const failing = injectOutboxUpdateFailure(adapter, async (inTransaction) => {
        if (!inTransaction || (await contactRow()) !== null) return false;
        state.firedInTransaction = inTransaction;
        return true;
      });
      return { state, restore: failing.restore };
    };
    return { t, adapter, seen, contact, contactRow, deletedPayloads, recover, failErasureStep };
  }

  it("control: without a failure the delete succeeds and runs the hook and the handler once", async () => {
    const { t, seen, contact, contactRow, deletedPayloads } = await noTransactions();
    await t.deleteContact(contact.id);
    expect(await contactRow()).toBeNull();
    expect(seen).toEqual([`hook:${contact.id}`, `event:${contact.id}`]);
    expect(await deletedPayloads()).toEqual([{ contactId: contact.id, scopeId: "default" }]);
    for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
  });

  it("the outbox-erasure step fails after the contact row is deleted: 500, and the hook and handler run once", async () => {
    const { t, seen, contact, contactRow, deletedPayloads, recover, failErasureStep } =
      await noTransactions();
    const failing = failErasureStep();
    const failure = await rejection(t.deleteContact(contact.id));
    failing.restore();

    expect(failing.state.firedInTransaction).toBe(true);
    // Never success (R-38-M4).
    expect(failure).toEqual({ status: "INTERNAL_SERVER_ERROR", code: "CONTACT_ERASURE_FAILED" });
    expect(await contactRow()).toBeNull();
    expect(seen).toEqual([`hook:${contact.id}`, `event:${contact.id}`]);
    // The webhook outbox holds contact.deleted (without reason).
    expect(await deletedPayloads()).toEqual([{ contactId: contact.id, scopeId: "default" }]);

    // A repeated crmEraseContact completes the CRM's erasure …
    expect(await recover()).toMatchObject({ success: true, contactDeleted: false });
    // … and never runs the hook or the handler again. It stores a second
    // contact.deleted, with reason "erasure" (D-105).
    expect(seen).toEqual([`hook:${contact.id}`, `event:${contact.id}`]);
    // The outbox read has no order (AUD-015-D22): compare as a set.
    const stored = await deletedPayloads();
    expect(stored).toHaveLength(2);
    expect(stored).toEqual(
      expect.arrayContaining([
        { contactId: contact.id, scopeId: "default" },
        { contactId: contact.id, scopeId: "default", reason: "erasure" },
      ]),
    );
    for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
  });

  it("recording contact.deleted fails after the contact row is deleted: 500, the hook runs, the handler does not", async () => {
    const { t, adapter, seen, contact, contactRow, deletedPayloads, recover } =
      await noTransactions();
    const create = adapter.create;
    let fired = false;
    adapter.create = (async (query: { model: string; data: Record<string, unknown> }) => {
      if (
        !fired &&
        query.model === CRM_MODELS.outbox &&
        query.data.event === "contact.deleted" &&
        (await contactRow()) === null
      ) {
        fired = true;
        const error = new Error(`duplicate value "${PII.email}" for payload ${PII.phone}`);
        (error as { code?: string }).code = "ER_TEST";
        throw error;
      }
      return create.call(adapter, query as never);
    }) as DBAdapter["create"];
    const failure = await rejection(t.deleteContact(contact.id));
    adapter.create = create;

    expect(fired).toBe(true);
    // Never success (R-38-M4); the driver's message is not returned.
    expect(failure).toEqual({ status: "INTERNAL_SERVER_ERROR", code: "CONTACT_ERASURE_FAILED" });
    expect(await contactRow()).toBeNull();
    // The event was never recorded, so no handler receives it (legal §38.4).
    expect(seen).toEqual([`hook:${contact.id}`]);
    expect(await deletedPayloads()).toEqual([]);

    // A repeated crmEraseContact completes the CRM's erasure and stores
    // contact.deleted with reason "erasure"; it runs neither again.
    expect(await recover()).toMatchObject({ success: true, contactDeleted: false });
    expect(seen).toEqual([`hook:${contact.id}`]);
    expect(await deletedPayloads()).toEqual([
      { contactId: contact.id, scopeId: "default", reason: "erasure" },
    ]);
    for (const row of await t.outbox()) expect(hasPii(text(row)), row.event).toBe(false);
  });

  it("an afterDelete hook that throws after the failure does not stop the 500 or the handler", async () => {
    const { t, seen, contact, contactRow, failErasureStep } = await noTransactions(() => {
      throw new Error(`hook failed for ${PII.email}`);
    });
    const failing = failErasureStep();
    const failure = await rejection(t.deleteContact(contact.id));
    failing.restore();
    expect(failure).toEqual({ status: "INTERNAL_SERVER_ERROR", code: "CONTACT_ERASURE_FAILED" });
    expect(await contactRow()).toBeNull();
    expect(seen).toEqual([`hook:${contact.id}`, `event:${contact.id}`]);
  });
});
