import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";
import { supportedOutbox } from "./outbox-mode";

/**
 * Auditor probe for AUD-015-D16 (R31): on a database created fresh by
 * Better Auth 1.7 with 0.1.5, MySQL creates `crmOutbox.scopeId` as
 * `varchar(191)`. A deal write in a scope whose id has 192 characters then
 * fails on MySQL when a webhook records its event (transactional outbox),
 * and succeeds without webhooks; other adapters store it either way. The
 * deal table itself keeps `varchar(255)`.
 */

const typed = () => betterAuth({ plugins: [crm({ deals: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("D16 long scope ids on %s", (kind) => {
  async function setup(length: number, webhooks: boolean) {
    const scopeId = "L".repeat(length);
    const world = await createCrmWorld<Auth>(
      kind,
      crm({
        deals: true,
        lifecycle: { models: { deal: { stages: ["open", "won"] } } },
        authorize: () => true,
        scope: { resolve: () => scopeId },
        ...(webhooks
          ? {
              webhooks: {
                outbox: await supportedOutbox(kind),
                transport: async () => ({ status: 200 }),
              },
            }
          : {}),
      } as never),
    );
    const me = await world.signUp("ops@example.com");
    const api = world.auth.api as unknown as Record<
      "crmCreateWebhook" | "crmCreateDeal",
      (input: unknown) => Promise<{ id: string }>
    >;
    if (webhooks)
      await api.crmCreateWebhook({
        body: { url: "https://hooks.example.com/in", events: ["*"] },
        headers: me.headers,
      });
    const createDeal = () =>
      api.crmCreateDeal({ body: { pipeline: "deal", name: "Probe" }, headers: me.headers });
    return { createDeal };
  }

  it("191 characters with a webhook: the deal and its event are stored", async () => {
    const { createDeal } = await setup(191, true);
    await expect(createDeal()).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("192 characters without webhooks: the deal is stored (crmDeal keeps varchar(255))", async () => {
    const { createDeal } = await setup(192, false);
    await expect(createDeal()).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("192 characters with a webhook: fails on MySQL only", async () => {
    const { createDeal } = await setup(192, true);
    const outcome = await createDeal().then(
      () => "stored",
      (e: unknown) => `failed: ${String((e as Error).message).slice(0, 120)}`,
    );
    console.log(`AUDIT d16 ${kind} 192+webhook: ${outcome}`);
    if (kind === "mysql") expect(outcome).toMatch(/^failed/);
    else expect(outcome).toBe("stored");
  });
});
