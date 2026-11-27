import type { DBAdapter } from "better-auth/types";
import type { ResolvedCrmOptions } from "./options";
import { applyCrmDeleteActions } from "./relationships";

/**
 * Clears every CRM reference to a deleted Better Auth user, across all
 * scopes: every field the CRM schema declares as `references: user` with
 * `set null` — a contact's identity link (`linkedUserId`), operator
 * assignments (`ownerUserId` of contacts, companies and deals), activity
 * actors and note authors. The records themselves are kept: deleting an
 * authentication identity never deletes CRM data (references to `user`
 * cannot `cascade`, see core/relationships.ts).
 *
 * SQL adapters that enforce the foreign keys have already done this; the hook
 * makes the behavior identical on adapters that do not (memory, MongoDB,
 * SQLite without foreign-key enforcement).
 */
export async function clearDeletedUserReferences(
  adapter: Pick<DBAdapter, "deleteMany" | "updateMany">,
  options: ResolvedCrmOptions,
  userId: string,
): Promise<void> {
  await applyCrmDeleteActions(adapter, options, { model: "user", id: userId, scopeId: null });
}
