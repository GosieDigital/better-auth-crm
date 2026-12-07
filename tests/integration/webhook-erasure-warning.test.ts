import { betterAuth } from "better-auth";
import { describe, expect, it, vi } from "vitest";
import { CRM_MODELS, type CrmWebhookEventSelector, crm } from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { outboxFor } from "../helpers/transactions";
import { createCrmWorld, rejection } from "../helpers/world";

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
        // Better Auth 1.6 test databases run no transactions: best-effort there.
        outbox: await outboxFor(kind),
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

describe.each(getTestKinds())("A04-S1 erasure-subscription warning on %s", (kind) => {
  describe("crmCreateWebhook", () => {
    it("warns once with the webhook id and the in-scope event names only", async () => {
      const t = await setup(kind);
      const { webhook, secret } = await t.create([
        "contact.updated",
        "note.created",
        "tag.created",
        "company.updated",
      ]);
      const lines = t.warnings();
      expect(lines).toHaveLength(1);
      const [line] = lines as [string];
      expect(line).toContain(webhook.id);
      expect(line).toContain("contact.updated, note.created");
      // Out-of-scope names are not listed; no URL, description or secret.
      expect(line).not.toContain("tag.created");
      expect(line).not.toContain("company.updated");
      expect(line).not.toContain("receiver-secret-host");
      expect(line).not.toContain("crm-hook");
      expect(line).not.toContain("Erika");
      expect(line).not.toContain(secret);
      // Nothing logged in any other argument either.
      expect(JSON.stringify(t.warn.mock.calls)).not.toContain("receiver-secret-host");
    });

    it.each([
      ["contact.created", "contact.created"],
      ["contact.linked", "contact.linked"],
      ["contact.unlinked", "contact.unlinked"],
      ["note.updated", "note.updated"],
      ["activity.created", "activity.created"],
      ["activity.updated", "activity.updated"],
      ["activity.tracked", "activity.tracked"],
    ] as const)("warns for %s", async (_label, event) => {
      const t = await setup(kind);
      await t.create([event]);
      expect(t.warnings()).toHaveLength(1);
      expect(t.warnings()[0]).toContain(event);
    });

    it.each([
      ["with contact.deleted", ["contact.updated", "note.created", "contact.deleted"]],
      ['with "*"', ["*"]],
      ["contact.deleted alone", ["contact.deleted"]],
      ["out-of-scope events only", ["tag.created", "company.updated", "note.deleted"]],
    ] as const)("does not warn %s", async (_label, events) => {
      const t = await setup(kind);
      await t.create([...events] as Events);
      expect(t.warnings()).toEqual([]);
    });

    it("warns for a webhook created disabled (the subscription is stored as given)", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.updated"], { enabled: false });
      expect(t.warnings()).toHaveLength(1);
      expect(webhook.events).toEqual(["contact.updated"]);
    });

    it("stores and returns the subscription unchanged (no implicit contact.deleted)", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.updated"]);
      expect(webhook.events).toEqual(["contact.updated"]);
      const [row] = await t.world.db.findMany<{ events: unknown }>({ model: CRM_MODELS.webhook });
      expect(JSON.stringify(row?.events)).not.toContain("contact.deleted");
    });

    it("does not warn when the create fails (invalid event, limit reached, denied)", async () => {
      const t = await setup(kind, { maxWebhooksPerScope: 1 });
      await expect(t.create(["contact.updated", "no.such" as never])).rejects.toBeDefined();
      await t.create(["contact.deleted"]);
      await expect(rejection(t.create(["contact.updated"]))).resolves.toMatchObject({
        status: "BAD_REQUEST",
      });
      expect(t.warnings()).toEqual([]);
      const denied = await setup(kind, { deny: ["webhook:create"] });
      await expect(denied.create(["contact.updated"])).rejects.toBeDefined();
      expect(denied.warnings()).toEqual([]);
    });

    it("a throwing logger does not change the outcome", async () => {
      const t = await setup(kind);
      t.context.logger.warn = () => {
        throw new Error("logger down");
      };
      const { webhook } = await t.create(["contact.updated"]);
      expect(webhook.events).toEqual(["contact.updated"]);
      const rows = await t.world.db.findMany({ model: CRM_MODELS.webhook });
      expect(rows).toHaveLength(1);
    });
  });

  describe("crmUpdateWebhook", () => {
    it("warns when the update sets such a subscription", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.deleted", "contact.updated"]);
      expect(t.warnings()).toEqual([]);
      const updated = await t.update(webhook.id, { events: ["contact.updated"] });
      expect(updated.events).toEqual(["contact.updated"]);
      expect(t.warnings()).toHaveLength(1);
      expect(t.warnings()[0]).toContain(webhook.id);
      expect(t.warnings()[0]).not.toContain("receiver-secret-host");
    });

    it("warns when the request restates an unchanged subscription", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.updated"]);
      t.warn.mockClear();
      await t.update(webhook.id, { events: ["contact.updated"] });
      expect(t.warnings()).toHaveLength(1);
    });

    it("does not warn for an update without events that does not re-enable", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.updated"]);
      t.warn.mockClear();
      await t.update(webhook.id, { description: "renamed" });
      await t.update(webhook.id, { url: "https://other.example.com/in" });
      // Already enabled: `enabled: true` changes nothing and does not warn.
      await t.update(webhook.id, { enabled: true });
      // Already enabled, with another change: still not a re-enable.
      await t.update(webhook.id, { enabled: true, description: "renamed twice" });
      await t.update(webhook.id, { enabled: false });
      // Disabled: still disabled, nothing re-enabled.
      await t.update(webhook.id, { enabled: false, description: "again" });
      expect(t.warnings()).toEqual([]);
    });

    it("does not warn when the update adds contact.deleted or switches to out-of-scope events", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.updated"]);
      t.warn.mockClear();
      await t.update(webhook.id, { events: ["contact.updated", "contact.deleted"] });
      await t.update(webhook.id, { events: ["*"] });
      await t.update(webhook.id, { events: ["tag.created"] });
      expect(t.warnings()).toEqual([]);
    });

    it("does not warn when the update fails (unknown or denied webhook, invalid event)", async () => {
      const t = await setup(kind);
      const { webhook } = await t.create(["contact.deleted"]);
      await expect(
        t.update("no-such-webhook", { events: ["contact.updated"] }),
      ).rejects.toBeDefined();
      await expect(
        t.update(webhook.id, { events: ["contact.updated", "no.such"] }),
      ).rejects.toBeDefined();
      expect(t.warnings()).toEqual([]);
      const denied = await setup(kind, { deny: ["webhook:update"] });
      const own = await denied.create(["contact.deleted"]);
      await expect(
        denied.update(own.webhook.id, { events: ["contact.updated"] }),
      ).rejects.toBeDefined();
      expect(denied.warnings()).toEqual([]);
    });
  });

  describe("re-enabling (IMP-16, maintainer Q-04, legal §31.5)", () => {
    const REENABLE_TEXT = (id: string) =>
      `[crm] webhook ${id} is enabled and receives contact data, but is not subscribed ` +
      'to "contact.deleted": it is not told when a contact is deleted or erased';

    async function disabled(t: Awaited<ReturnType<typeof setup>>, events: Events) {
      const created = await t.create(events, { enabled: false });
      t.warn.mockClear();
      return created;
    }

    it("warns once, with the webhook id only, when a disabled webhook with an unsafe stored subscription is re-enabled", async () => {
      const t = await setup(kind);
      const { webhook, secret } = await disabled(t, ["contact.updated", "note.created"]);
      const updated = await t.update(webhook.id, { enabled: true });
      expect(updated.enabled).toBe(true);
      expect(t.warnings()).toEqual([REENABLE_TEXT(webhook.id)]);
      // No URL, description, secret, event payload or personal data.
      const logged = JSON.stringify(t.warn.mock.calls);
      for (const forbidden of ["receiver-secret-host", "crm-hook", "Erika", secret, "@"]) {
        expect(logged).not.toContain(forbidden);
      }
      // Never "will be notified" or a compliance claim.
      expect(logged).not.toMatch(/will be notified|complian/i);
    });

    it("leaves the stored subscription unchanged and does not reject the request", async () => {
      const t = await setup(kind);
      const { webhook } = await disabled(t, ["contact.updated"]);
      const updated = await t.update(webhook.id, { enabled: true });
      expect(updated.events).toEqual(["contact.updated"]);
      const [row] = await t.world.db.findMany<{ events: unknown; enabled: unknown }>({
        model: CRM_MODELS.webhook,
      });
      expect(JSON.stringify(row?.events)).not.toContain("contact.deleted");
      expect(row?.enabled).toBeTruthy();
    });

    it.each([
      ["contact.deleted", ["contact.updated", "contact.deleted"]],
      ['"*"', ["*"]],
      ["out-of-scope events only", ["tag.created", "company.updated"]],
    ] as const)("does not warn when the stored subscription has %s", async (_label, events) => {
      const t = await setup(kind);
      const { webhook } = await disabled(t, [...events] as Events);
      await t.update(webhook.id, { enabled: true });
      expect(t.warnings()).toEqual([]);
    });

    it("warns again on each later re-enable, and not on disable", async () => {
      const t = await setup(kind);
      const { webhook } = await disabled(t, ["activity.tracked"]);
      await t.update(webhook.id, { enabled: true });
      await t.update(webhook.id, { enabled: false });
      await t.update(webhook.id, { enabled: true });
      expect(t.warnings()).toEqual([REENABLE_TEXT(webhook.id), REENABLE_TEXT(webhook.id)]);
    });

    it("re-enabling with events in the same request logs one warning, for the new events", async () => {
      const t = await setup(kind);
      const { webhook } = await disabled(t, ["contact.deleted"]);
      await t.update(webhook.id, { enabled: true, events: ["contact.updated"] });
      const lines = t.warnings();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("(contact.updated)");
      expect(lines[0]).toContain("it is not told when a contact is deleted or erased");
    });

    it("re-enabling with safe events in the same request does not warn", async () => {
      const t = await setup(kind);
      const { webhook } = await disabled(t, ["contact.updated"]);
      await t.update(webhook.id, { enabled: true, events: ["contact.updated", "contact.deleted"] });
      expect(t.warnings()).toEqual([]);
    });

    it("does not warn when the re-enable fails (unknown or denied webhook)", async () => {
      const t = await setup(kind);
      await expect(t.update("no-such-webhook", { enabled: true })).rejects.toBeDefined();
      expect(t.warnings()).toEqual([]);
      const denied = await setup(kind, { deny: ["webhook:update"] });
      const own = await disabled(denied, ["contact.updated"]);
      await expect(denied.update(own.webhook.id, { enabled: true })).rejects.toBeDefined();
      expect(denied.warnings()).toEqual([]);
    });

    it("a throwing logger does not change the outcome of the re-enable", async () => {
      const t = await setup(kind);
      const { webhook } = await disabled(t, ["contact.updated"]);
      t.context.logger.warn = () => {
        throw new Error("logger down");
      };
      const updated = await t.update(webhook.id, { enabled: true });
      expect(updated.enabled).toBe(true);
    });
  });

  it("create and update warnings use the 'deleted or erased' wording (R-32-S1)", async () => {
    const t = await setup(kind);
    const { webhook } = await t.create(["contact.updated"]);
    await t.update(webhook.id, { events: ["note.updated"] });
    const lines = t.warnings();
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toContain(
        'is not subscribed to "contact.deleted": it is not told when a contact is deleted or erased',
      );
      expect(line).not.toMatch(/will be notified|complian/i);
    }
  });
});
