import { APIError } from "better-auth/api";
import type { DBAdapter, DBTransactionAdapter, Where } from "better-auth/types";
import {
  authorizeCrmAction,
  authorizeCrmList,
  type CrmAccess,
  crmScopeWhere,
  findCrmRecord,
  findCrmScopedPage,
} from "../../core/access";
import { assertCrmRecordUnchanged, updateCrmRecordIf } from "../../core/compare-and-set";
import { CRM_ERROR_CODES } from "../../core/errors";
import { crmEventWriter } from "../../core/event-writer";
import {
  crmBeforeCreate,
  crmBeforeDelete,
  crmBeforeUpdate,
  crmHookGuard,
  runCrmAfterHooks,
} from "../../core/hooks";
import type { CrmPage } from "../../core/listing";
import type { CrmModuleId } from "../../core/module";
import type { ResolvedCrmOptions } from "../../core/options";
import { applyCrmDeleteActions } from "../../core/relationships";
import { CRM_MODELS } from "../../core/schema";
import { CRM_STORED_DATE_RANGE } from "../../validation/primitives";
import type {
  CrmAttributeDefinition,
  CrmAttributeEntity,
  CrmAttributeType,
  CrmAttributeValue,
} from "./types";
import {
  CRM_ATTRIBUTE_LIMITS,
  createAttributeInputSchema,
  updateAttributeInputSchema,
} from "./validation";

/**
 * Custom attribute business logic (ADR 0033, docs/architecture/custom-attributes.md).
 *
 * Definitions are scope metadata, authorized with `attribute:*` through the
 * shared access layer (scoped, concealed lookups). Values belong to their
 * record: the contact, company and deal services call `prepareAttributeWrite`
 * after authorizing the record write, `writeAttributes` inside the record's
 * write transaction, and `attachAttributes` before returning records. They
 * are never written or read through any other path.
 */

/** The module each attribute-bearing record type belongs to, and its column on values. */
const ENTITIES: Record<CrmAttributeEntity, { module: CrmModuleId; field: string }> = {
  contact: { module: "contacts", field: "contactId" },
  company: { module: "companies", field: "companyId" },
  deal: { module: "deals", field: "dealId" },
};

const ENUM_TYPES: readonly CrmAttributeType[] = ["enum", "multiEnum"];

/** Value rows read per request at most: a page of records, each with every attribute set. */
const MAX_VALUE_ROWS = 100_000;

/** Whether records of `entity` carry attributes under this configuration. */
export function attributesEnabled(
  options: ResolvedCrmOptions,
  entity: CrmAttributeEntity,
): boolean {
  return options.modules.customAttributes && options.modules[ENTITIES[entity].module];
}

function badValue(): APIError {
  return APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_ATTRIBUTE_VALUE);
}

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

function assertOptionsMatchType(type: CrmAttributeType, options: string[] | undefined): void {
  const isEnum = ENUM_TYPES.includes(type);
  if (isEnum !== (options !== undefined)) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.ATTRIBUTE_OPTIONS_INVALID);
  }
}

/** Every definition of `entity` in the access's scope (at most the definition limit). */
export async function loadAttributeDefinitions(
  adapter: Pick<DBAdapter, "findMany">,
  access: CrmAccess,
  entity: CrmAttributeEntity,
): Promise<CrmAttributeDefinition[]> {
  const rows = await adapter.findMany<CrmAttributeDefinition>({
    model: CRM_MODELS.attributeDefinition,
    where: [{ field: "entityType", value: entity }, ...crmScopeWhere(access)],
    // Concurrent creates can overshoot the soft limit slightly; read them all.
    limit: CRM_ATTRIBUTE_LIMITS.maxDefinitions * 2,
  });
  // Defense in depth: only definitions of the access's scope.
  return rows.filter((row) => row.scopeId === access.scopeId).map(normalizeDefinition);
}

/**
 * Creates an attribute definition. Needs `attribute:create`; the record
 * type's module must be enabled (`400 ATTRIBUTES_DISABLED`). The key is
 * unique per scope and record type (`409 DUPLICATE_ATTRIBUTE`, checked in
 * the write transaction and, on Better Auth ≥ 1.7, by a unique index).
 */
export async function createAttribute(
  access: CrmAccess,
  data: {
    entityType: CrmAttributeEntity;
    key: string;
    label: string;
    type: CrmAttributeType;
    options?: string[] | undefined;
  },
): Promise<CrmAttributeDefinition> {
  await authorizeCrmAction(access, { action: "attribute:create" });
  data = await crmBeforeCreate(access, "attribute", data, createAttributeInputSchema);
  if (!attributesEnabled(access.options, data.entityType)) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.ATTRIBUTES_DISABLED);
  }
  assertOptionsMatchType(data.type, data.options);
  const byKey: Where[] = [
    { field: "entityType", value: data.entityType },
    { field: "key", value: data.key },
    ...crmScopeWhere(access),
  ];
  const duplicate = () => APIError.from("CONFLICT", CRM_ERROR_CODES.DUPLICATE_ATTRIBUTE);
  const events = crmEventWriter(access);
  let attribute: CrmAttributeDefinition;
  try {
    attribute = await events.transaction(async (trx) => {
      if (await trx.findOne({ model: CRM_MODELS.attributeDefinition, where: byKey })) {
        throw duplicate();
      }
      const count = await trx.count({
        model: CRM_MODELS.attributeDefinition,
        where: [{ field: "entityType", value: data.entityType }, ...crmScopeWhere(access)],
      });
      if (count >= CRM_ATTRIBUTE_LIMITS.maxDefinitions) {
        throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.ATTRIBUTE_LIMIT_REACHED);
      }
      const row = await trx.create<Record<string, unknown>, CrmAttributeDefinition>({
        model: CRM_MODELS.attributeDefinition,
        data: {
          scopeId: access.scopeId,
          entityType: data.entityType,
          key: data.key,
          label: data.label,
          type: data.type,
          options: data.options ?? null,
        },
      });
      const attribute = normalizeDefinition(row);
      await events.record(trx, "attribute.created", { attribute });
      return attribute;
    });
  } catch (error) {
    // A concurrent create of the same key lost to the unique index (≥ 1.7).
    if (!(error instanceof APIError)) {
      const winner = await access.adapter.findOne({
        model: CRM_MODELS.attributeDefinition,
        where: byKey,
      });
      if (winner) throw duplicate();
    }
    throw error;
  }
  await runCrmAfterHooks(access, "attribute", "afterCreate", { attribute });
  await events.emit();
  return attribute;
}

/** Some adapters return `json` columns as strings. */
function normalizeDefinition(row: CrmAttributeDefinition): CrmAttributeDefinition {
  const options = row.options as unknown;
  return {
    ...row,
    options:
      typeof options === "string" ? (JSON.parse(options) as string[]) : (row.options ?? null),
  };
}

/** By id within the scope. Missing, out-of-scope and denied → `ATTRIBUTE_NOT_FOUND`. */
export async function getAttribute(
  access: CrmAccess,
  data: { attributeId: string },
): Promise<CrmAttributeDefinition> {
  return normalizeDefinition(
    await findCrmRecord(access, {
      type: "attribute",
      id: data.attributeId,
      action: "attribute:read",
    }),
  );
}

/**
 * The scope's attribute definitions, oldest first, optionally of one record
 * type. Needs `attribute:list` (with the policy's list constraint) and
 * `attribute:read` on every returned definition (ADR 0025).
 */
export async function listAttributes(
  access: CrmAccess,
  data: {
    entityType?: CrmAttributeEntity | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<CrmAttributeDefinition>> {
  const grant = await authorizeCrmList(access, "attribute");
  const page = await findCrmScopedPage(access, grant, {
    filters: { entityType: data.entityType },
    sortBy: { field: "createdAt", direction: "asc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  return { ...page, items: page.items.map(normalizeDefinition) };
}

/**
 * Changes a definition's label or options. Needs `attribute:update`.
 * `key`, `entityType` and `type` are immutable. Options apply to `enum` and
 * `multiEnum` only; removing an option that a stored value still uses is
 * `409 ATTRIBUTE_OPTION_IN_USE`.
 */
export async function updateAttribute(
  access: CrmAccess,
  data: { attributeId: string; label?: string | undefined; options?: string[] | undefined },
): Promise<CrmAttributeDefinition> {
  const current = normalizeDefinition(
    await findCrmRecord(access, {
      type: "attribute",
      id: data.attributeId,
      action: "attribute:update",
    }),
  );
  data = await crmBeforeUpdate(
    access,
    "attribute",
    current,
    data,
    "attributeId",
    updateAttributeInputSchema,
  );
  const update: Record<string, unknown> = {};
  if (data.label !== undefined && data.label !== current.label) update.label = data.label;
  let removed: string[] = [];
  if (data.options !== undefined) {
    assertOptionsMatchType(current.type, data.options);
    const next = new Set(data.options);
    removed = (current.options ?? []).filter((option) => !next.has(option));
    const same = removed.length === 0 && data.options.length === (current.options ?? []).length;
    if (!same) update.options = data.options;
  }
  const changes = Object.keys(update);
  if (changes.length === 0) return current;
  const unchangedSince = crmHookGuard(access, "attribute", "beforeUpdate", current);

  const byId: Where[] = [{ field: "id", value: current.id }, ...crmScopeWhere(access)];
  const events = crmEventWriter(access);
  const updated = await events.transaction(async (trx) => {
    if (removed.length > 0) {
      const inUse = await trx.findOne({
        model: CRM_MODELS.attributeValue,
        where: [
          { field: "definitionId", value: current.id },
          { field: "valueString", operator: "in", value: removed },
          ...crmScopeWhere(access),
        ],
      });
      if (inUse) throw APIError.from("CONFLICT", CRM_ERROR_CODES.ATTRIBUTE_OPTION_IN_USE);
    }
    const row = await updateCrmRecordIf<CrmAttributeDefinition>(trx, {
      model: CRM_MODELS.attributeDefinition,
      where: byId,
      update,
      unchangedSince,
      notFound: CRM_ERROR_CODES.ATTRIBUTE_NOT_FOUND,
    });
    const attribute = normalizeDefinition(row);
    await events.record(trx, "attribute.updated", { attribute, changes });
    return attribute;
  });
  await runCrmAfterHooks(access, "attribute", "afterUpdate", {
    attribute: updated,
    previous: current,
    changes,
  });
  await events.emit();
  return updated;
}

/**
 * Deletes a definition and, in the same transaction, every value of it
 * (`cascade`, applied by the relationship engine on every adapter). Records
 * are untouched. Needs `attribute:delete`.
 */
export async function deleteAttribute(
  access: CrmAccess,
  data: { attributeId: string },
): Promise<{ success: true }> {
  const attribute = normalizeDefinition(
    await findCrmRecord(access, {
      type: "attribute",
      id: data.attributeId,
      action: "attribute:delete",
    }),
  );
  await crmBeforeDelete(access, "attribute", attribute);
  const unchangedSince = crmHookGuard(access, "attribute", "beforeDelete", attribute);
  const events = crmEventWriter(access);
  await events.transaction(async (trx: DBTransactionAdapter) => {
    await assertCrmRecordUnchanged(trx, {
      model: CRM_MODELS.attributeDefinition,
      where: [{ field: "id", value: attribute.id }, ...crmScopeWhere(access)],
      unchangedSince,
      notFound: CRM_ERROR_CODES.ATTRIBUTE_NOT_FOUND,
    });
    await applyCrmDeleteActions(trx, access.options, {
      model: CRM_MODELS.attributeDefinition,
      id: attribute.id,
      scopeId: attribute.scopeId,
    });
    await trx.delete({
      model: CRM_MODELS.attributeDefinition,
      where: [{ field: "id", value: attribute.id }, ...crmScopeWhere(access)],
    });
    await events.record(trx, "attribute.deleted", {
      attributeId: attribute.id,
      scopeId: attribute.scopeId,
    });
  });
  await runCrmAfterHooks(access, "attribute", "afterDelete", { attribute });
  await events.emit();
  return { success: true };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

type ValueRow = {
  definitionId: string;
  scopeId: string;
  valueString?: string | null;
  valueNumber?: number | string | bigint | null;
  valueBoolean?: boolean | number | null;
  valueDate?: Date | string | null;
} & Record<string, unknown>;

/** A validated value, in the columns it is stored in; `null` clears. */
type StoredValue =
  | { column: "valueString"; values: string[] }
  | { column: "valueNumber"; values: [number] }
  | { column: "valueBoolean"; values: [boolean] }
  | { column: "valueDate"; values: [Date] };

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Checks one input value against its definition. The only place values are
 * interpreted, so every write path applies the same rules.
 */
export function parseAttributeValue(
  definition: Pick<CrmAttributeDefinition, "type" | "options">,
  raw: unknown,
): StoredValue | null {
  if (raw === null) return null;
  switch (definition.type) {
    case "string":
      if (typeof raw !== "string" || raw.length === 0) throw badValue();
      if (raw.length > CRM_ATTRIBUTE_LIMITS.maxStringLength) throw badValue();
      return { column: "valueString", values: [raw] };
    case "number":
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) throw badValue();
      return { column: "valueNumber", values: [raw] };
    case "boolean":
      if (typeof raw !== "boolean") throw badValue();
      return { column: "valueBoolean", values: [raw] };
    case "date": {
      const date =
        raw instanceof Date
          ? raw
          : typeof raw === "string" && ISO_DATE_TIME.test(raw)
            ? new Date(raw)
            : null;
      if (!date || Number.isNaN(date.getTime())) throw badValue();
      if (date < CRM_STORED_DATE_RANGE.min || date > CRM_STORED_DATE_RANGE.max) throw badValue();
      return { column: "valueDate", values: [date] };
    }
    case "enum":
      if (typeof raw !== "string" || !(definition.options ?? []).includes(raw)) throw badValue();
      return { column: "valueString", values: [raw] };
    case "multiEnum": {
      if (!Array.isArray(raw)) throw badValue();
      if (raw.length === 0) return null; // `[]` clears, like `null`
      const options = definition.options ?? [];
      const values = [...new Set(raw)];
      if (values.length !== raw.length) throw badValue();
      if (!values.every((value) => typeof value === "string" && options.includes(value))) {
        throw badValue();
      }
      // Stored and returned in the definition's option order.
      return { column: "valueString", values: options.filter((o) => values.includes(o)) };
    }
    default:
      throw badValue();
  }
}

/** A stored value row as the API returns it. */
function readValue(definition: CrmAttributeDefinition, row: ValueRow): CrmAttributeValue | null {
  switch (definition.type) {
    case "string":
    case "enum":
    case "multiEnum":
      return row.valueString ?? null;
    case "number":
      // PostgreSQL returns 64-bit integers as strings, MySQL may as bigint.
      return row.valueNumber == null ? null : Number(row.valueNumber);
    case "boolean":
      return row.valueBoolean == null ? null : Boolean(row.valueBoolean);
    case "date":
      return row.valueDate == null ? null : new Date(row.valueDate);
    default:
      return null;
  }
}

/** The attributes of records, keyed by record id. Every record gets an object, possibly empty. */
async function readAttributes(
  adapter: Pick<DBAdapter, "findMany">,
  access: CrmAccess,
  entity: CrmAttributeEntity,
  ids: readonly string[],
): Promise<Map<string, Record<string, CrmAttributeValue>>> {
  const result = new Map(ids.map((id) => [id, {} as Record<string, CrmAttributeValue>]));
  if (ids.length === 0) return result;
  const definitions = await loadAttributeDefinitions(adapter, access, entity);
  if (definitions.length === 0) return result;
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const field = ENTITIES[entity].field;
  const rows = await adapter.findMany<ValueRow>({
    model: CRM_MODELS.attributeValue,
    where: [{ field, operator: "in", value: [...ids] }, ...crmScopeWhere(access)],
    limit: MAX_VALUE_ROWS + 1,
  });
  if (rows.length > MAX_VALUE_ROWS) throw new Error("crm: too many attribute values to read");
  for (const row of rows) {
    const definition = byId.get(row.definitionId);
    const attributes = result.get(row[field] as string);
    // Values of a definition deleted concurrently, or of another scope, are skipped.
    if (!definition || !attributes || row.scopeId !== access.scopeId) continue;
    const value = readValue(definition, row);
    if (value === null) continue;
    if (definition.type === "multiEnum") {
      const list = (attributes[definition.key] as string[] | undefined) ?? [];
      // Duplicate rows can only exist without transaction isolation (Better
      // Auth 1.6 without `transaction: true`); never return an option twice.
      if (!list.includes(value as string)) list.push(value as string);
      attributes[definition.key] = list;
    } else {
      attributes[definition.key] = value;
    }
  }
  for (const definition of definitions) {
    if (definition.type !== "multiEnum") continue;
    const order = definition.options ?? [];
    for (const attributes of result.values()) {
      const list = attributes[definition.key] as string[] | undefined;
      if (list) list.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    }
  }
  return result;
}

/**
 * Records with their `attributes`, when records of `entity` carry attributes
 * under this configuration; otherwise unchanged. One query for the
 * definitions and one for the values of all records.
 */
export async function attachAttributes<R extends { id: string }>(
  access: CrmAccess,
  entity: CrmAttributeEntity,
  records: R[],
  adapter: Pick<DBAdapter, "findMany"> = access.adapter,
): Promise<R[]> {
  if (!attributesEnabled(access.options, entity)) return records;
  const values = await readAttributes(
    adapter,
    access,
    entity,
    records.map((record) => record.id),
  );
  return records.map((record) => ({ ...record, attributes: values.get(record.id) ?? {} }));
}

/** `attachAttributes` for one record. */
export async function attachRecordAttributes<R extends { id: string }>(
  access: CrmAccess,
  entity: CrmAttributeEntity,
  record: R,
  adapter?: Pick<DBAdapter, "findMany">,
): Promise<R> {
  const [withAttributes] = await attachAttributes(access, entity, [record], adapter);
  return withAttributes as R;
}

/** A validated attribute write: per definition, the new value or `null` to clear. */
export interface PreparedAttributeWrite {
  entity: CrmAttributeEntity;
  entries: { definition: CrmAttributeDefinition; value: StoredValue | null }[];
}

/**
 * Validates `attributes` of a create or update against the scope's
 * definitions. Call it after the record action was authorized and before the
 * write transaction. `undefined` or `{}` → `null` (nothing to write).
 * - attributes on a record type without the module → `400 ATTRIBUTES_DISABLED`;
 * - an unknown key → `400 UNKNOWN_ATTRIBUTE`;
 * - a value of the wrong type or option → `400 INVALID_ATTRIBUTE_VALUE`.
 */
export async function prepareAttributeWrite(
  access: CrmAccess,
  entity: CrmAttributeEntity,
  input: Readonly<Record<string, unknown>> | undefined,
): Promise<PreparedAttributeWrite | null> {
  if (input === undefined) return null;
  const keys = Object.keys(input);
  if (keys.length === 0) return null;
  if (!attributesEnabled(access.options, entity)) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.ATTRIBUTES_DISABLED);
  }
  if (keys.length > CRM_ATTRIBUTE_LIMITS.maxAttributesPerWrite) throw badValue();
  const definitions = await loadAttributeDefinitions(access.adapter, access, entity);
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
  const entries: PreparedAttributeWrite["entries"] = [];
  for (const key of keys) {
    const raw = input[key];
    const definition = byKey.get(key);
    if (!definition) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.UNKNOWN_ATTRIBUTE);
    entries.push({ definition, value: parseAttributeValue(definition, raw) });
  }
  return { entity, entries };
}

function sameStored(current: CrmAttributeValue | undefined, next: StoredValue | null): boolean {
  if (next === null) return current === undefined;
  if (current === undefined) return false;
  const values = Array.isArray(current) ? current : [current];
  if (values.length !== next.values.length) return false;
  return values.every((value, i) => {
    const other = next.values[i];
    if (value instanceof Date || other instanceof Date) {
      return new Date(value as Date).getTime() === new Date(other as Date).getTime();
    }
    return value === other;
  });
}

/**
 * The entries of `prepared` that change `current` (the record's attributes
 * as read), and their keys as `attributes.<key>` for events and the timeline.
 * An update whose attributes all equal the stored ones writes nothing.
 */
export function diffAttributeWrite(
  prepared: PreparedAttributeWrite | null,
  current: Readonly<Record<string, CrmAttributeValue>>,
): { write: PreparedAttributeWrite | null; changes: string[] } {
  if (!prepared) return { write: null, changes: [] };
  const entries = prepared.entries.filter(
    (entry) => !sameStored(current[entry.definition.key], entry.value),
  );
  if (entries.length === 0) return { write: null, changes: [] };
  return {
    write: { ...prepared, entries },
    changes: entries.map((entry) => `attributes.${entry.definition.key}`),
  };
}

/**
 * Writes prepared attribute values of one record inside its write
 * transaction. The caller must have updated (or created) the record row in
 * the same transaction first: on PostgreSQL and MySQL that row lock
 * serializes concurrent attribute writes to the record, so the
 * delete-then-insert below cannot leave duplicate values. Each definition is
 * re-read in the transaction: a definition deleted meanwhile is
 * `400 UNKNOWN_ATTRIBUTE` and nothing is written.
 */
export async function writeAttributes(
  trx: Pick<DBTransactionAdapter, "create" | "deleteMany" | "findOne">,
  access: CrmAccess,
  recordId: string,
  prepared: PreparedAttributeWrite | null,
): Promise<void> {
  if (!prepared) return;
  const field = ENTITIES[prepared.entity].field;
  for (const { definition, value } of prepared.entries) {
    const stillDefined = await trx.findOne({
      model: CRM_MODELS.attributeDefinition,
      where: [{ field: "id", value: definition.id }, ...crmScopeWhere(access)],
    });
    if (!stillDefined) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.UNKNOWN_ATTRIBUTE);
    await trx.deleteMany({
      model: CRM_MODELS.attributeValue,
      where: [
        { field: "definitionId", value: definition.id },
        { field, value: recordId },
        ...crmScopeWhere(access),
      ],
    });
    if (value === null) continue;
    for (const stored of value.values) {
      await trx.create({
        model: CRM_MODELS.attributeValue,
        data: {
          scopeId: access.scopeId,
          definitionId: definition.id,
          [field]: recordId,
          [value.column]: stored,
        },
      });
    }
  }
}

/**
 * Concurrent transactions writing the same record on MongoDB fail with a
 * write conflict instead of waiting for the row lock (see `writeAttributes`).
 * The transaction is normally retried (observed with MongoDB 7: both writes
 * succeed, one value remains); a conflict that survives the retries reaches
 * the caller, which turns it into `409 ATTRIBUTE_CONFLICT` (retry).
 */
export function isWriteConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, errorLabels } = error as { code?: unknown; errorLabels?: unknown };
  if (code === 112) return true;
  return Array.isArray(errorLabels) && errorLabels.includes("TransientTransactionError");
}

export function attributeConflict(): APIError {
  return APIError.from("CONFLICT", CRM_ERROR_CODES.ATTRIBUTE_CONFLICT);
}
