import type { CrmSchema } from "../../core/compat";
import { CRM_MODELS, scopeField, timestampFields, versionField } from "../../core/schema";

/**
 * `crmSegment` (ADR 0033): a named query-model filter over one record type,
 * per scope. The filter is stored as JSON (`{ version: 1, filter }`) and
 * validated on create and update, and again whenever members are read.
 * `createdByUserId` is attribution (`set null` on user deletion).
 */
export function segmentSchema(): CrmSchema {
  return {
    [CRM_MODELS.segment]: {
      fields: {
        ...scopeField(),
        entityType: { type: "string", required: true, index: true },
        name: { type: "string", required: true },
        description: { type: "string", required: false },
        filter: { type: "json", required: true },
        createdByUserId: {
          type: "string",
          required: false,
          references: { model: "user", field: "id", onDelete: "set null" },
        },
        ...versionField(),
        ...timestampFields(),
      },
      indexes: [{ fields: ["scopeId", "entityType"] }],
    },
  };
}
