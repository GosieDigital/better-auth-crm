import type { CrmSchema } from "../../core/compat";
import { jsonArrayTransform } from "../../core/json-array";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  CRM_MODELS,
  scopeField,
  subjectReferenceFields,
  timestampFields,
  versionField,
} from "../../core/schema";

/**
 * Custom attribute tables (ADR 0033).
 *
 * - `crmAttributeDefinition`: one row per attribute, per scope and record
 *   type. `(scopeId, entityType, key)` is unique: checked by the service in
 *   the write transaction, and enforced by a compound unique index on
 *   Better Auth ≥ 1.7 (core/compat.ts).
 * - `crmAttributeValue`: one row per value (`multiEnum`: one per selected
 *   option), in the column of its type. It references its definition and its
 *   record with `cascade`, so deleting either deletes the values on every
 *   adapter (relationship engine, ADR 0021). The compound indexes
 *   `(definitionId, value…)` make every attribute filter an indexed query.
 *
 * `valueString` is declared indexed so MySQL stores it as `varchar(255)`,
 * which compound indexes require; values are limited to 255 characters.
 * `valueNumber` is 64-bit (`bigint`): values are safe integers.
 */
export function customAttributeSchema(options: ResolvedCrmOptions): CrmSchema {
  return {
    [CRM_MODELS.attributeDefinition]: {
      fields: {
        ...scopeField(),
        entityType: { type: "string", required: true, index: true },
        key: { type: "string", required: true, index: true },
        label: { type: "string", required: true },
        type: { type: "string", required: true },
        options: { type: "json", required: false, transform: jsonArrayTransform },
        ...versionField(),
        ...timestampFields(),
      },
      indexes: [{ fields: ["scopeId", "entityType", "key"], unique: true }],
    },
    [CRM_MODELS.attributeValue]: {
      fields: {
        ...scopeField(),
        definitionId: {
          type: "string",
          required: true,
          index: true,
          references: { model: CRM_MODELS.attributeDefinition, field: "id", onDelete: "cascade" },
        },
        ...subjectReferenceFields(options),
        valueString: { type: "string", required: false, index: true },
        valueNumber: { type: "number", bigint: true, required: false },
        valueBoolean: { type: "boolean", required: false },
        valueDate: { type: "date", required: false },
      },
      indexes: [
        { fields: ["definitionId", "valueString"] },
        { fields: ["definitionId", "valueNumber"] },
        { fields: ["definitionId", "valueDate"] },
      ],
    },
  };
}
