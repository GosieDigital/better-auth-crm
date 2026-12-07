import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import type { CrmContactExport } from "../../src/modules/contacts/export";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Independent audit probes for IMP-06 (50-audit-report.md §R14).
 * Each asserts the behaviour observed at audit time (probe 1: at R17).
 */

// A path-token webhook URL, as Slack/Discord/Zapier-style receivers use.
const PATH_TOKEN = "XyZpathSecretToken123";
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const typed = () =>
  betterAuth({
    plugins: [crm({ deals: true, lifecycle, notes: true, tags: true, webhooks: true })],
  });
type Auth = ReturnType<typeof typed>;
type Kind = Parameters<typeof createCrmWorld>[0];

async function setup(kind: Kind) {
  const options = {
    authorize: () => true,
    deals: true,
    lifecycle,
    notes: true,
    tags: true,
    webhooks: { outbox: "best-effort", transport: async () => ({ status: 200 }) },
  };
  const world = await createCrmWorld<Auth>(kind, crm(options as never));
  const me = await world.signUp("ops@example.com");
  const api = world.auth.api;
  const headers = me.headers;
  const resolved = resolveCrmOptions(options as never);
  const context = await (world.auth as unknown as { $context: Promise<{ secret: string }> })
    .$context;
  const exportData = (body: { contactId: string; maxRecords?: number }) =>
    (
      api as unknown as {
        crmExportContactData: (input: { body: typeof body }) => Promise<CrmContactExport>;
      }
    ).crmExportContactData({ body });
  const dispatch = async () => {
    for (let i = 0; i < 3; i++)
      await dispatchCrmWebhooks(
        { adapter: world.db, options: resolved, authSecret: context.secret },
        {},
      );
  };
  return { world, api, headers, exportData, dispatch };
}

describe.each(getTestKinds())("IMP-06 audit probes on %s", (kind) => {
  it("a token carried in the webhook URL path does not reach the export: origin only (AUD-015-A09, R17)", async () => {
    const t = await setup(kind);
    await t.api.crmCreateWebhook({
      body: { url: `https://hooks.example.com/services/T0/B0/${PATH_TOKEN}`, events: ["*"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({
      body: { email: "probe@example.com" },
      headers: t.headers,
    });
    await t.dispatch();
    const out = await t.exportData({ contactId: contact.id });
    // Inverted for IMP-06-R1 (D-50, R17): the origin, exactly; the token is absent.
    expect(out.webhookEvents[0]?.recipients[0]?.origin).toBe("https://hooks.example.com");
    expect(JSON.stringify(out)).not.toContain(PATH_TOKEN);
  });

  it("join rows pointing into another scope are not exported (deal, tag)", async () => {
    const t = await setup(kind);
    const contact = await t.api.crmCreateContact({
      body: { email: "probe@example.com" },
      headers: t.headers,
    });
    const deal = await t.world.db.create<{ id: string }>({
      model: CRM_MODELS.deal,
      data: {
        scopeId: "other-scope",
        name: "FOREIGN-DEAL",
        pipeline: "default",
        stage: "open",
        status: "open",
        version: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const tag = await t.world.db.create<{ id: string }>({
      model: CRM_MODELS.tag,
      data: {
        scopeId: "other-scope",
        name: "FOREIGN-TAG",
        slug: "foreign-tag",
        version: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    await t.world.db.create({
      model: CRM_MODELS.dealContact,
      data: { dealId: deal.id, contactId: contact.id, createdAt: new Date() },
    });
    await t.world.db.create({
      model: CRM_MODELS.contactTag,
      data: { tagId: tag.id, contactId: contact.id, createdAt: new Date() },
    });
    const out = await t.exportData({ contactId: contact.id });
    expect(out.deals).toEqual([]);
    expect(out.tags).toEqual([]);
    expect(JSON.stringify(out)).not.toMatch(/FOREIGN-(DEAL|TAG)/);
  });

  it("erasedEventCount counts beyond the cap; the section and the export are marked incomplete", async () => {
    const t = await setup(kind);
    await t.api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/x", events: ["*"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({
      body: { email: "probe@example.com" },
      headers: t.headers,
    });
    for (let i = 0; i < 2; i++)
      await t.api.crmUpdateContact({
        body: { contactId: contact.id, firstName: `N${i}` },
        headers: t.headers,
      } as never);
    // Erase the stored copies, keep the contact (as a failed best-effort call leaves them).
    const { redactCrmContactEvents } = await import("../../src/modules/webhooks/erasure");
    const rows = await t.world.db.findMany<{ id: string }>({ model: CRM_MODELS.outbox });
    expect(rows).toHaveLength(3);
    await redactCrmContactEvents(
      t.world.db,
      { scopeId: (contact as unknown as { scopeId: string }).scopeId, contactId: contact.id },
      rows.map((row) => row.id),
    );
    const out = await t.exportData({ contactId: contact.id, maxRecords: 1 });
    expect(out.erasedEventCount).toBe(3);
    expect(out.erasedEvents).toHaveLength(1);
    expect(out.sections.erasedEvents).toEqual({ count: 1, truncated: true });
    expect(out.complete).toBe(false);
  });
});
