import type { DBAdapter } from "better-auth/types";
import type { ResolvedCrmOptions } from "./options";
import { CRM_MODELS } from "./schema";

/**
 * Clears every CRM reference to a deleted Better Auth user across all
 * scopes: a contact's identity link (`linkedUserId`) and the operator
 * assignment (`ownerUserId`) of contacts and companies. The records
 * themselves are kept: deleting an authentication identity never deletes
 * CRM data.
 *
 * SQL adapters that enforce the `set null` foreign keys have already done
 * this; the hook makes the behavior identical on adapters that do not
 * (memory, MongoDB, SQLite without foreign-key enforcement).
 */
export async function clearDeletedUserReferences(
  adapter: Pick<DBAdapter, "updateMany">,
  options: ResolvedCrmOptions,
  userId: string,
): Promise<void> {
  const references = [
    ...(options.modules.contacts
      ? [
          { model: CRM_MODELS.contact, field: "linkedUserId" },
          { model: CRM_MODELS.contact, field: "ownerUserId" },
        ]
      : []),
    ...(options.modules.companies ? [{ model: CRM_MODELS.company, field: "ownerUserId" }] : []),
  ];
  for (const { model, field } of references) {
    await adapter.updateMany({
      model,
      where: [{ field, value: userId }],
      update: { [field]: null },
    });
  }
}
