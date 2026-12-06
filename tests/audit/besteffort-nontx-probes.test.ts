import { betterAuth } from "better-auth";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { decodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";
import { runsTransactions } from "./outbox-mode";

/**
 * Auditor probe (R36, Orchestrator item 2 after CI run 47702392188): with
 * `outbox: "best-effort"`, an outbox update that fails once the contact row
 * is gone. On an adapter WITHOUT real transactions (Better Auth 1.6 SQLite),
 * the in-"transaction" step `eraseIn` runs on the adapter itself, the delete
 * cannot roll back, and the error leaves `deleteContactErasing` before the
 * after-delete hooks and in-process handlers run. On an adapter WITH
 * transactions the same injection only reaches the final pass after commit
 * (the H-1 path), where hooks and handlers run. OBSERVED per adapter.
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
    // The difference DX reported: without transactions, neither the hook nor
    // the in-process handler ever runs; with them, both run once (H-1).
    expect(seen).toEqual(atomic ? ["hook", "event"] : []);
  });
});
