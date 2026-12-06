import type { DBAdapter } from "better-auth/types";
import { crm } from "../../src";
import { createCrmWorld } from "../helpers/world";

/**
 * Auditor probes' gate for the transactional outbox (CI run 47702392188):
 * `crm()` refuses `outbox: "transactional"` (the default) on an adapter
 * that does not run real transactions, such as Better Auth 1.6's SQLite
 * adapter. Probes that are not about transactional semantics use the outbox
 * mode the adapter supports, as `tests/integration/webhooks.test.ts` does;
 * probes that are about it skip there.
 */
const atomic = new Map<string, Promise<boolean>>();

export function runsTransactions(kind: Parameters<typeof createCrmWorld>[0]): Promise<boolean> {
  let known = atomic.get(kind);
  if (!known) {
    known = createCrmWorld(kind, crm({ tags: true })).then(async (world) => {
      const { adapter } = await (
        world.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> }
      ).$context;
      return adapter.transaction(async (trx) => (trx as unknown) !== adapter);
    });
    atomic.set(kind, known);
  }
  return known;
}

/** `"transactional"` where the adapter supports it, else `"best-effort"`. */
export async function supportedOutbox(
  kind: Parameters<typeof createCrmWorld>[0],
): Promise<"transactional" | "best-effort"> {
  return (await runsTransactions(kind)) ? "transactional" : "best-effort";
}
