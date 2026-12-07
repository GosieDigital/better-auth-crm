import { betterAuth } from "better-auth";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { resolveCrmOptions } from "../../src/core/options";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { pruneCrmWebhookEvents } from "../../src/modules/webhooks/maintenance";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";
import { supportedOutbox } from "./outbox-mode";

/**
 * Auditor R46 (D25 follow-up): `crmPruneWebhookEvents({ scopeId })` across
 * scope ids that differ only in case. docs/guides/scope-purge.md §6,
 * retention.md and upgrading.md state that on MySQL with the default
 * collation a per-scope prune also deletes old finished rows of such a
 * scope. OBSERVED per adapter: pinned, not a requirement.
 */

const typed = () => betterAuth({ plugins: [crm({ tags: true, webhooks: true })] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("R46 per-scope prune, case-variant scopes, on %s", (kind) => {
  it("OBSERVED prune({ scopeId: 'tenant-a' }) and the rows of 'Tenant-A'", async () => {
    const options = {
      tags: true,
      scope: {
        resolve: ({ headers }: { headers?: Headers }) => headers?.get("x-scope") ?? "tenant-a",
        isUserInScope: () => true,
      },
      authorize: () => true,
      webhooks: { outbox: await supportedOutbox(kind), transport: async () => ({ status: 200 }) },
    };
    const world = await createCrmWorld<Auth>(kind, crm(options as never));
    const owner = await world.signUp("owner@example.com");
    const inScope = (id: string) => {
      const h = new Headers(owner.headers);
      h.set("x-scope", id);
      return h;
    };
    for (const [id, name] of [
      ["tenant-a", "A"],
      ["Tenant-A", "B"],
    ] as const) {
      await world.auth.api.crmCreateWebhook({
        body: { url: "https://hooks.example.com/crm", events: ["*"] } as never,
        headers: inScope(id),
      });
      await world.auth.api.crmCreateTag({ body: { name }, headers: inScope(id) });
    }
    const context = await (
      world.auth as unknown as { $context: Promise<{ secret: string; adapter: DBAdapter }> }
    ).$context;
    await dispatchCrmWebhooks(
      {
        adapter: world.db,
        options: resolveCrmOptions(options as never),
        authSecret: context.secret,
      },
      {},
    );
    const result = await pruneCrmWebhookEvents(
      { adapter: world.db, now: () => new Date(Date.now() + 31 * 86_400_000) },
      { scopeId: "tenant-a" },
    );
    const left = (
      await world.db.findMany<{ scopeId: string }>({
        model: CRM_MODELS.webhookDelivery,
        limit: 100,
      })
    )
      .map((row) => row.scopeId)
      .sort();
    console.log(
      `AUDIT r46 prune ${kind}: deliveries=${result.deliveries} events=${result.events} deliveries left=${JSON.stringify(left)}`,
    );
    if (kind === "mysql") {
      // The documented behaviour (D25/R-40-M6): the other scope's rows go too.
      expect(result).toMatchObject({ deliveries: 2, events: 2 });
      expect(left).toEqual([]);
    } else {
      expect(result).toMatchObject({ deliveries: 1, events: 1 });
      expect(left).toEqual(["Tenant-A"]);
    }
  });
});
