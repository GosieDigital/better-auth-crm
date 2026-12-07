import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmWebhookRequest, type CrmWebhookResponse, crm } from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { pruneCrmWebhookEvents } from "../../src/modules/webhooks/maintenance";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Independent audit probes for IMP-07 (50-audit-report.md §R7).
 * Each asserts the behaviour observed at audit time.
 */

const DAY_MS = 86_400_000;
const typed = () => betterAuth({ plugins: [crm({ webhooks: true })] });
type Auth = ReturnType<typeof typed>;

async function setup(kind: Parameters<typeof createCrmWorld>[0]) {
  let up = false;
  const options = {
    authorize: () => true,
    webhooks: {
      outbox: "best-effort",
      retry: { maxAttempts: 1 },
      transport: async (_: CrmWebhookRequest): Promise<CrmWebhookResponse> => ({
        status: up ? 200 : 503,
      }),
    },
  };
  const world = await createCrmWorld<Auth>(kind, crm(options as never));
  const me = await world.signUp("ops@example.com");
  const context = await (world.auth as unknown as { $context: Promise<{ secret: string }> })
    .$context;
  const resolved = resolveCrmOptions(options as never);
  await world.auth.api.crmCreateWebhook({
    body: { url: "https://hooks.example.com/crm", events: ["contact.created"] },
    headers: me.headers,
  });
  const at = (ms: number) => () => new Date(Date.now() + ms);
  const dispatch = (ms: number) =>
    dispatchCrmWebhooks(
      { adapter: world.db, options: resolved, authSecret: context.secret, now: at(ms) },
      {},
    );
  const contact = (email: string) =>
    world.auth.api.crmCreateContact({ body: { email }, headers: me.headers });
  const prune = (input: Parameters<typeof pruneCrmWebhookEvents>[1], ms: number) =>
    pruneCrmWebhookEvents({ adapter: world.db, now: at(ms) }, input);
  const deliveries = async () =>
    (await world.db.findMany<{ status: string }>({ model: CRM_MODELS.webhookDelivery }))
      .map((row) => row.status)
      .sort();
  return {
    world,
    dispatch,
    contact,
    prune,
    deliveries,
    receiverUp: () => {
      up = true;
    },
  };
}

describe.each(getTestKinds())("IMP-07 audit probes on %s", (kind) => {
  // Inverted by DX for IMP-07-F1 (AUD-015-A05): the probe recorded IMP-07's
  // changed order; it now asserts the v0.1.4 order restored (D-19).
  it("includeFailed under limit pressure (fixed by IMP-07-F1): the older dead letter goes first, as in v0.1.4; repeated calls still empty both", async () => {
    const t = await setup(kind);
    await t.contact("old-failure@example.com");
    await t.dispatch(0); // fan-out
    await t.dispatch(0); // one attempt, receiver down -> failed (older)
    t.receiverUp();
    await t.contact("later-success@example.com");
    await t.dispatch(DAY_MS); // fan-out
    await t.dispatch(DAY_MS); // succeeded (newer)
    expect(await t.deliveries()).toEqual(["failed", "succeeded"]);
    // v0.1.4 ordered one query by updatedAt and takes the older failed row
    // first; with `failedOlderThanSeconds` unset, so does 0.1.5.
    await t.prune({ includeFailed: true, limit: 1 }, 40 * DAY_MS);
    expect(await t.deliveries()).toEqual(["succeeded"]);
    await t.prune({ includeFailed: true, limit: 1 }, 40 * DAY_MS);
    await t.prune({ includeFailed: true, limit: 1 }, 40 * DAY_MS);
    expect(await t.deliveries()).toEqual([]);
    expect(await t.world.db.findMany({ model: CRM_MODELS.outbox })).toEqual([]);
  });

  it("a dead-letter age shorter than olderThanSeconds removes the delivery but keeps its event's payload until olderThanSeconds", async () => {
    const t = await setup(kind);
    await t.contact("pii@example.com");
    await t.dispatch(0);
    await t.dispatch(0); // failed
    const options = { failedOlderThanSeconds: 86_400, olderThanSeconds: 30 * 86_400 };
    await t.prune(options, 2 * DAY_MS);
    expect(await t.deliveries()).toEqual([]);
    const kept = await t.world.db.findMany<{ status: string }>({ model: CRM_MODELS.outbox });
    expect(kept.map((row) => row.status)).toEqual(["processed"]);
    await t.prune(options, 31 * DAY_MS);
    expect(await t.world.db.findMany({ model: CRM_MODELS.outbox })).toEqual([]);
  });
});
