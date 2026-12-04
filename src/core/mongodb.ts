import type { DBAdapter } from "better-auth/types";
import type { CrmLogger } from "./access";
import { buildCrmSchema } from "./compose";
import type { ResolvedCrmOptions } from "./options";

/** `adapter.id` of Better Auth's MongoDB adapter (1.6 and 1.7). */
export const MONGODB_ADAPTER_ID = "mongodb-adapter";

/** An id that matches no document, whatever id format the adapter uses. */
const NO_SUCH_ID = "000000000000000000000000";

/**
 * Lets Better Auth's MongoDB adapter build the CRM's table-level indexes
 * **outside any transaction**, once, when the plugin initializes.
 *
 * The adapter (≥ 1.7) creates a model's compound indexes lazily, on the
 * first `create` / `update` / `updateMany` of that model, and awaits it.
 * Inside a CRM write transaction that index build runs outside the
 * transaction's session but needs a lock the open transaction holds, so it
 * waits until MongoDB aborts the transaction (`transactionLifetimeLimitSeconds`,
 * 60 s by default): on a fresh database, the first transactional write to
 * each CRM collection stalled for about a minute (reproduced with MongoDB 7).
 *
 * One `updateMany` per CRM model that matches no document triggers the same
 * index setup without a transaction, so every later write finds the indexes
 * in place. It writes nothing. Failures (e.g. a database user without
 * `createIndex`) are logged; the plugin still starts, as the adapter itself
 * does when it cannot create an index.
 */
export async function warmUpMongoIndexes(
  adapter: Pick<DBAdapter, "updateMany">,
  options: ResolvedCrmOptions,
  logger: CrmLogger | undefined,
): Promise<void> {
  for (const [model, table] of Object.entries(buildCrmSchema(options))) {
    if (!table.indexes?.length) continue;
    const field = Object.keys(table.fields).find((name) => name !== "id");
    if (!field) continue;
    try {
      await adapter.updateMany({
        model,
        where: [{ field: "id", value: NO_SUCH_ID }],
        update: { [field]: null },
      });
    } catch (error) {
      logger?.warn(`[crm] could not prepare the MongoDB indexes of ${model}`, error);
    }
  }
}
