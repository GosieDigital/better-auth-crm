import { betterAuth } from "better-auth";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";
import { runsTransactions } from "./outbox-mode";

/**
 * Auditor probe for AUD-015-D21 (R36; inverted in R38 after IMP-20): with
 * `outbox: "best-effort"`, an outbox update that fails once the contact row
 * is gone. On an adapter WITHOUT real transactions (Better Auth 1.6 SQLite)
 * the failure lands in the delete step itself (`eraseIn` on the adapter),
 * where the delete cannot roll back; before IMP-20 the after-delete hooks
 * and in-process handlers then never ran. On an adapter WITH transactions
 * the same injection reaches the final pass after commit (the H-1 path).
 * Either way, the hook and the handler now run exactly once, and the
 * recovery does not run them again.
 */

const SECRET = "erika.probe@example.com";
const typed = () => betterAuth({ plugins: [crm({ notes: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("best-effort erasure failure after the delete on %s", (kind) => {
  it("OBSERVED: hooks, handlers and recovery", async () => {
    const atomic = await runsTransactions(kind);
    const seen: string[] = [];
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        notes: true,
        authorize: () => true,
        webhooks: { outbox: "best-effort", transport: async () => ({ status: 200 }) },
        events: { "contact.deleted": () => void seen.push("event") },
        hooks: { contact: { afterDelete: () => void seen.push("hook") } },
      } as never),
    );
    const me = await world.signUp("ops@example.com");
    const api = world.auth.api;
    const headers = me.headers;
    await api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/in", events: ["*"] },
      headers,
    });
    const contact = await api.crmCreateContact({ body: { email: SECRET }, headers });
    const { adapter } = await (
      world.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> }
    ).$context;
    // The first outbox update once the contact row is gone fails. Only the
    // adapter object is patched: a real transaction's own adapter is not.
    const original = adapter.updateMany;
    let fired = false;
    adapter.updateMany = (async (query: { model: string }) => {
      if (!fired && query.model === CRM_MODELS.outbox) {
        const row = await world.db.findOne({
          model: CRM_MODELS.contact,
          where: [{ field: "id", value: contact.id }],
        });
        if (row === null) {
          fired = true;
          throw new Error("injected outbox failure");
        }
      }
      return original.call(adapter, query as never);
    }) as DBAdapter["updateMany"];
    const failed = await rejection(
      api.crmDeleteContact({ body: { contactId: contact.id }, headers }),
    );
    adapter.updateMany = original;
    const gone =
      (await world.db.findOne({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      })) === null;
    const seenAfterDelete = [...seen];
    const piiAfterDelete = (
      await world.db.findMany<{ payload: unknown }>({ model: CRM_MODELS.outbox, limit: 1000 })
    ).some((r) => decodeOutboxPayload(r.payload).includes(SECRET));
    const recovery = await api.crmEraseContact({ body: { contactId: contact.id } });
    const piiAfterRecovery = (
      await world.db.findMany<{ payload: unknown }>({ model: CRM_MODELS.outbox, limit: 1000 })
    ).some((r) => decodeOutboxPayload(r.payload).includes(SECRET));
    const deletedEvents = (
      await world.db.findMany<{ event: string; payload: unknown }>({
        model: CRM_MODELS.outbox,
        where: [{ field: "event", value: "contact.deleted" }],
        limit: 1000,
      })
    ).filter((r) => decodeOutboxPayload(r.payload).includes(contact.id)).length;
    console.log(
      `AUDIT r36 ${kind} atomic=${atomic} fired=${fired} delete=${JSON.stringify(failed)} contactGone=${gone} ` +
        `seenAfterDelete=${JSON.stringify(seenAfterDelete)} piiAfterDelete=${piiAfterDelete} ` +
        `recovery=${JSON.stringify(recovery)} seenAfterRecovery=${JSON.stringify(seen)} ` +
        `piiAfterRecovery=${piiAfterRecovery} storedContactDeleted=${deletedEvents}`,
    );
    expect(fired).toBe(true);
    expect(failed).toEqual({ status: "INTERNAL_SERVER_ERROR", code: "CONTACT_ERASURE_FAILED" });
    expect(gone).toBe(true);
    expect(piiAfterRecovery).toBe(false);
    // D21 (inverted after IMP-20): with or without transactions, the hook
    // and the in-process handler ran once with the failed delete, and the
    // recovery did not run them again.
    expect(seenAfterDelete).toEqual(["hook", "event"]);
    expect(seen).toEqual(["hook", "event"]);
    expect(deletedEvents).toBe(2);
  });
  it("R37 care point: recording contact.deleted fails after the delete (no transactions only)", async (ctx) => {
    if (await runsTransactions(kind)) return ctx.skip(); // a real transaction rolls the delete back
    const seen: string[] = [];
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        notes: true,
        authorize: () => true,
        webhooks: { outbox: "best-effort", transport: async () => ({ status: 200 }) },
        events: { "contact.deleted": () => void seen.push("event") },
        hooks: { contact: { afterDelete: () => void seen.push("hook") } },
      } as never),
    );
    const me = await world.signUp("ops@example.com");
    const api = world.auth.api;
    const headers = me.headers;
    await api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/in", events: ["*"] },
      headers,
    });
    const contact = await api.crmCreateContact({ body: { email: SECRET }, headers });
    const { adapter } = await (
      world.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> }
    ).$context;
    const original = adapter.create;
    let fired = false;
    adapter.create = (async (query: { model: string; data: { event?: string } }) => {
      if (!fired && query.model === CRM_MODELS.outbox && query.data.event === "contact.deleted") {
        fired = true;
        throw new Error("injected record failure");
      }
      return original.call(adapter, query as never);
    }) as DBAdapter["create"];
    const failed = await rejection(
      api.crmDeleteContact({ body: { contactId: contact.id }, headers }),
    );
    adapter.create = original;
    const gone =
      (await world.db.findOne({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: contact.id }],
      })) === null;
    const seenAfterDelete = [...seen];
    const recovery = await api.crmEraseContact({ body: { contactId: contact.id } });
    const outboxRows = await world.db.findMany<{ event: string; payload: unknown }>({
      model: CRM_MODELS.outbox,
      limit: 1000,
    });
    const deletedEvents = outboxRows
      .filter((r) => r.event === "contact.deleted")
      .map((r) => decodeOutboxPayload(r.payload))
      .filter((text) => text.includes(contact.id));
    console.log(
      `AUDIT r38 ${kind} fired=${fired} delete=${JSON.stringify(failed)} contactGone=${gone} ` +
        `seenAfterDelete=${JSON.stringify(seenAfterDelete)} recorded=${recovery.deletedEventRecorded} ` +
        `seenAfterRecovery=${JSON.stringify(seen)} stored=${JSON.stringify(deletedEvents)} ` +
        `pii=${outboxRows.some((r) => decodeOutboxPayload(r.payload).includes(SECRET))}`,
    );
    expect(fired).toBe(true);
    expect(failed).toEqual({ status: "INTERNAL_SERVER_ERROR", code: "CONTACT_ERASURE_FAILED" });
    expect(gone).toBe(true);
    // The hook runs; the handler does not, because the event was never
    // recorded (legal §38.4, documented); the recovery stores the erasure
    // event for webhook receivers and does not notify in process.
    expect(seenAfterDelete).toEqual(["hook"]);
    expect(seen).toEqual(["hook"]);
    expect(recovery.deletedEventRecorded).toBe(true);
    expect(deletedEvents).toHaveLength(1);
    expect(outboxRows.some((r) => decodeOutboxPayload(r.payload).includes(SECRET))).toBe(false);
  });
});
