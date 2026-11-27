import type { DBAdapter, Where } from "better-auth/types";
import type { CrmSchema } from "./compat";
import { buildCrmSchema } from "./compose";
import { CrmConfigurationError } from "./errors";
import type { ResolvedCrmOptions } from "./options";

/**
 * CRM relationships — derived from the plugin schema, which is their single
 * source of truth (ADR 0021).
 *
 * Every relationship is an explicit, typed foreign key declared with
 * `references` in a module schema:
 * - **0..1 references** are nullable fields on the owning record
 *   (`crmContact.companyId`, `crmDeal.companyId`, `ownerUserId`, …);
 * - **many-to-many** relationships are dedicated join tables
 *   (`crmDealContact`, `crmContactTag`, …), each with a compound unique index;
 * - **subject references** are the nullable `contactId` / `companyId` /
 *   `dealId` fields of timeline entries and notes (`cascade`) and of activity
 *   records (`set null`: activities outlive what they were linked to).
 *
 * There is no generic polymorphic relation table. This module reads the
 * declared references and applies their `onDelete` actions portably, so
 * deleting a record behaves the same whether or not the database enforces
 * foreign keys (the memory and MongoDB adapters do not).
 */

/** The referential actions the CRM schema may declare. */
export type CrmDeleteAction = "cascade" | "set null";

/** One declared reference: `model.field` → `target.id`. */
export interface CrmReference {
  /** Logical model holding the reference, e.g. `crmContact`. */
  model: string;
  /** Logical field name, e.g. `companyId`. */
  field: string;
  /** Logical model referenced, e.g. `crmCompany` or Better Auth's `user`. */
  target: string;
  onDelete: CrmDeleteAction;
  /** The referencing model has a `scopeId` (join tables do not). */
  scoped: boolean;
}

const cache = new WeakMap<ResolvedCrmOptions, readonly CrmReference[]>();

/**
 * Every reference declared by the enabled modules, validated:
 * - only `cascade` and `set null` are allowed;
 * - a `set null` field must be optional — explicitly `required: false`,
 *   because Better Auth treats an omitted `required` as required (NOT NULL);
 * - references must target `id` (the actions match on the deleted record's id);
 * - outside the CRM, only Better Auth's `user` may be referenced: it is the
 *   only external model whose deletion runs the actions (the
 *   `user.delete.after` hook), so any other external reference could never be
 *   cleaned up;
 * - a model removed by `cascade` must not itself be referenced (cascades are
 *   one level deep, so applying the actions of one record is complete);
 * - references to models outside the CRM (Better Auth's `user`) must be
 *   `set null`: deleting an authentication identity never deletes CRM data.
 * Throws `CrmConfigurationError` otherwise — a schema-authoring error.
 */
export function crmReferences(options: ResolvedCrmOptions): readonly CrmReference[] {
  const cached = cache.get(options);
  if (cached) return cached;
  const references = deriveCrmReferences(buildCrmSchema(options));
  cache.set(options, references);
  return references;
}

/** Pure part of `crmReferences`: reads and validates the references of a schema. */
export function deriveCrmReferences(schema: CrmSchema): CrmReference[] {
  const references: CrmReference[] = [];
  for (const [model, table] of Object.entries(schema)) {
    for (const [field, attribute] of Object.entries(table.fields)) {
      const ref = attribute.references;
      if (!ref) continue;
      const onDelete = ref.onDelete;
      if (onDelete !== "cascade" && onDelete !== "set null") {
        throw new CrmConfigurationError(
          `${model}.${field}: unsupported onDelete "${String(onDelete)}" (use "cascade" or "set null").`,
        );
      }
      if (onDelete === "set null" && attribute.required !== false) {
        throw new CrmConfigurationError(
          `${model}.${field}: "set null" requires an optional field (declare required: false).`,
        );
      }
      if (ref.field !== "id") {
        throw new CrmConfigurationError(
          `${model}.${field}: references must target "id" (got "${ref.field}").`,
        );
      }
      references.push({
        model,
        field,
        target: ref.model,
        onDelete,
        scoped: "scopeId" in table.fields,
      });
    }
  }
  const referenced = new Set(references.map((reference) => reference.target));
  for (const reference of references) {
    if (!(reference.target in schema) && reference.target !== "user") {
      throw new CrmConfigurationError(
        `${reference.model}.${reference.field}: references to ${reference.target} are not supported; only CRM models and Better Auth's "user" can be referenced.`,
      );
    }
    if (reference.onDelete === "cascade" && !(reference.target in schema)) {
      throw new CrmConfigurationError(
        `${reference.model}.${reference.field}: references to ${reference.target} must be "set null", never "cascade".`,
      );
    }
    if (reference.onDelete === "cascade" && referenced.has(reference.model)) {
      throw new CrmConfigurationError(
        `${reference.model} is removed by cascade from ${reference.target} but is itself referenced; nested cascades are not supported.`,
      );
    }
  }
  return references;
}

/** References pointing at `target` (a CRM model, or Better Auth's `user`). */
export function crmReferencesTo(options: ResolvedCrmOptions, target: string): CrmReference[] {
  return crmReferences(options).filter((reference) => reference.target === target);
}

/**
 * Applies the declared `onDelete` actions for one deleted record: deletes the
 * rows that `cascade` from it and clears the fields that `set null`. Call it
 * in the same transaction as the delete, **before** deleting the record.
 *
 * `scopeId`: for a CRM record, its scope — scoped referencing tables are only
 * written within it (references from another scope cannot be created through
 * the API; on SQL databases the foreign keys handle them anyway). Pass
 * `null` for a record that has no scope (a Better Auth user), to apply the
 * actions across all scopes.
 */
export async function applyCrmDeleteActions(
  adapter: Pick<DBAdapter, "deleteMany" | "updateMany">,
  options: ResolvedCrmOptions,
  target: { model: string; id: string; scopeId: string | null },
): Promise<void> {
  for (const reference of crmReferencesTo(options, target.model)) {
    const where: Where[] = [{ field: reference.field, value: target.id }];
    if (reference.scoped && target.scopeId !== null) {
      where.push({ field: "scopeId", value: target.scopeId, operator: "eq", connector: "AND" });
    }
    if (reference.onDelete === "cascade") {
      await adapter.deleteMany({ model: reference.model, where });
    } else {
      await adapter.updateMany({
        model: reference.model,
        where,
        update: { [reference.field]: null },
      });
    }
  }
}
