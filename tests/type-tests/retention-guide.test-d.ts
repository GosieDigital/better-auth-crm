import { betterAuth } from "better-auth";
import { describe, expectTypeOf, it } from "vitest";
import { crm } from "../../src";

// Compiled copy of the example in docs/guides/retention.md (checked by
// tests/unit/docs-examples.test.ts).
const auth = betterAuth({ plugins: [crm({ webhooks: true })] });

const DAY = 86_400;

export async function pruneWebhookEvents() {
  let hasMore = true;
  while (hasMore) {
    const result = await auth.api.crmPruneWebhookEvents({
      body: {
        // Delivered events and their deliveries: 30 days.
        olderThanSeconds: 30 * DAY,
        // Dead letters (failed or canceled) and their payloads: 90 days.
        failedOlderThanSeconds: 90 * DAY,
      },
    });
    hasMore = result.hasMore;
  }
}

describe("retention guide example", () => {
  it("compiles", () => {
    expectTypeOf(pruneWebhookEvents).returns.resolves.toBeVoid();
  });
});
