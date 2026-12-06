import { betterAuth } from "better-auth";
import { describe, expect, it, vi } from "vitest";
import { type CrmWebhookEventSelector, crm } from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";
import { supportedOutbox } from "./outbox-mode";

/**
 * A04-S1 (legal §19, AUD-015-A04; R-14): `crmCreateWebhook` and
 * `crmUpdateWebhook` warn when a subscription receives events with a
 * contact's data but neither `contact.deleted` nor `"*"`. The warning holds
 * the webhook id and event names only. Nothing stored or delivered changes.
 */

const URL = "https://receiver-secret-host.example.com/crm-hook";
const DESCRIPTION = "Newsletter sync for Erika Mustermann";
const typed = () =>
  betterAuth({
    plugins: [crm({ companies: true, tags: true, notes: true, activities: true, webhooks: true })],
  });
type Auth = ReturnType<typeof typed>;
type Events = CrmWebhookEventSelector[];

async function setup(
  kind: Parameters<typeof createCrmWorld>[0],
  options: { maxWebhooksPerScope?: number; deny?: string[] } = {},
) {
  const world = await createCrmWorld<Auth>(
    kind,
    crm({
      authorize: ({ action }: { action: string }) => !(options.deny ?? []).includes(action),
      companies: true,
      tags: true,
      notes: true,
      activities: true,
      webhooks: {
        outbox: await supportedOutbox(kind),
        transport: async () => ({ status: 200 }),
        ...(options.maxWebhooksPerScope === undefined
          ? {}
          : { maxWebhooksPerScope: options.maxWebhooksPerScope }),
      },
    } as never),
  );
  const me = await world.signUp("ops@example.com");
  const context = await (
    world.auth as unknown as {
      $context: Promise<{ logger: { warn: (...args: unknown[]) => void } }>;
    }
  ).$context;
  const warn = vi.fn();
  // The plugin reads Better Auth's logger from the context on each request.
  context.logger.warn = warn;
  const api = world.auth.api;
  const create = (events: Events, extra: { enabled?: boolean } = {}) =>
    api.crmCreateWebhook({
      body: { url: URL, description: DESCRIPTION, events, ...extra },
      headers: me.headers,
    });
  const update = (webhookId: string, body: Record<string, unknown>) =>
    api.crmUpdateWebhook({ body: { webhookId, ...body } as never, headers: me.headers });
  /** The A04-S1 warnings logged so far, as single strings. */
  const warnings = () =>
    warn.mock.calls
      .map((call) => call.map(String).join(" "))
      .filter((line) => line.includes('"contact.deleted"'));
  return { world, api, me, warn, warnings, create, update, context };
}

/**
 * Auditor probes for IMP-16 (R30, AUD-015-A04): a re-enable combined with
 * other changes but without `events` warns once, with the stored
 * subscription; a re-enable after the stored events were changed while
 * disabled warns with the stored (current) subscription.
 */
describe.each(getTestKinds())("IMP-16 auditor probes on %s", (kind) => {
  const TEXT = (id: string) =>
    `[crm] webhook ${id} is enabled and receives contact data, but is not subscribed ` +
    'to "contact.deleted": it is not told when a contact is deleted or erased';

  it.each([
    ["url", { url: "https://other.example.com/in" }],
    ["description", { description: "back on" }],
    ["url and description", { url: "https://third.example.com/in", description: "x" }],
  ] as const)("re-enable together with a %s change (no events) warns once", async (_l, extra) => {
    const t = await setup(kind);
    const { webhook } = await t.create(["note.created"], { enabled: false });
    t.warn.mockClear();
    const updated = await t.update(webhook.id, { enabled: true, ...extra });
    expect(updated.enabled).toBe(true);
    expect(updated.events).toEqual(["note.created"]);
    expect(t.warnings()).toEqual([TEXT(webhook.id)]);
  });

  it("events changed while disabled: the re-enable checks the stored subscription", async () => {
    const t = await setup(kind);
    const { webhook } = await t.create(["contact.updated", "contact.deleted"], { enabled: false });
    // While disabled, switch to an unsafe subscription: that update warns (events branch).
    await t.update(webhook.id, { events: ["contact.updated"] });
    t.warn.mockClear();
    await t.update(webhook.id, { enabled: true });
    expect(t.warnings()).toEqual([TEXT(webhook.id)]);
  });
});
