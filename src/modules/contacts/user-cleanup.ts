import type { DBAdapter } from "better-auth/types";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS } from "../../core/schema";

/**
 * Clears every contact reference to a deleted Better Auth user — the
 * identity link (`linkedUserId`) and the operator assignment
 * (`ownerUserId`) — across all scopes. Contacts themselves are kept: deleting
 * an authentication identity never deletes CRM data.
 *
 * SQL adapters that enforce the `set null` foreign keys have already done
 * this; the hook makes the behavior identical on adapters that do not
 * (memory, MongoDB, SQLite without foreign-key enforcement).
 */
export async function clearDeletedUserFromContacts(
  adapter: Pick<DBAdapter, "updateMany">,
  options: ResolvedCrmOptions,
  userId: string,
): Promise<void> {
  if (!options.modules.contacts) return;
  for (const field of ["linkedUserId", "ownerUserId"] as const) {
    await adapter.updateMany({
      model: CRM_MODELS.contact,
      where: [{ field, value: userId }],
      update: { [field]: null },
    });
  }
}
