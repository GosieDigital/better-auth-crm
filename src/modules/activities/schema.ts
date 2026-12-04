import type { DBFieldAttribute } from "better-auth/db";
import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import {
  CRM_MODELS,
  scopeField,
  subjectReferenceFields,
  timestampFields,
  versionField,
} from "../../core/schema";

/**
 * Optional links of an activity record to the enabled subject modules. Unlike
 * timeline entries, deleting a linked contact, company or deal **keeps** the
 * activity and clears the link (`set null`): activities are the CRM's
 * interaction history (ADR 0023).
 */
function activityRecordLinkFields(options: ResolvedCrmOptions): Record<string, DBFieldAttribute> {
  const fields: Record<string, DBFieldAttribute> = {};
  const targets = [
    ["contacts", "contactId", CRM_MODELS.contact],
    ["companies", "companyId", CRM_MODELS.company],
    ["deals", "dealId", CRM_MODELS.deal],
  ] as const;
  for (const [module, field, model] of targets) {
    if (!options.modules[module]) continue;
    fields[field] = {
      type: "string",
      required: false,
      index: true,
      references: { model, field: "id", onDelete: "set null" },
    };
  }
  return fields;
}

export function activitySchema(options: ResolvedCrmOptions): CrmSchema {
  const fields: Record<string, DBFieldAttribute> = {
    ...scopeField(),
    ...subjectReferenceFields(options),
    type: { type: "string", required: true, index: true },
    properties: { type: "json", required: false },
    occurredAt: { type: "date", required: true, defaultValue: () => new Date() },
    actorUserId: {
      type: "string",
      required: false,
      references: { model: "user", field: "id", onDelete: "set null" },
    },
    createdAt: { type: "date", required: true, input: false, defaultValue: () => new Date() },
  };
  // "Activities of X, newest first", for both tables.
  const linkIndexes = [
    ...(options.modules.contacts ? [{ fields: ["contactId", "occurredAt"] as const }] : []),
    ...(options.modules.companies ? [{ fields: ["companyId", "occurredAt"] as const }] : []),
    ...(options.modules.deals ? [{ fields: ["dealId", "occurredAt"] as const }] : []),
  ];
  return {
    // System timeline (`recordActivity`): immutable entries of exactly one
    // subject, removed with it.
    [CRM_MODELS.activity]: {
      fields,
      indexes: linkIndexes,
    },
    // Activity records (`crmCreateActivity` …): calls, meetings, emails and
    // tasks managed by CRM users; kept when a linked record is deleted.
    [CRM_MODELS.activityRecord]: {
      fields: {
        ...scopeField(),
        type: { type: "string", required: true, index: true },
        title: { type: "string", required: true },
        description: { type: "string", required: false },
        // Tasks only: `open` | `completed` | `cancelled`; null for other types.
        status: { type: "string", required: false, index: true },
        dueAt: { type: "date", required: false },
        // Set by the server iff `status` is `completed`.
        completedAt: { type: "date", required: false },
        occurredAt: { type: "date", required: true, defaultValue: () => new Date() },
        ownerUserId: {
          type: "string",
          required: false,
          index: true,
          references: { model: "user", field: "id", onDelete: "set null" },
        },
        ...activityRecordLinkFields(options),
        ...versionField(),
        ...timestampFields(),
      },
      indexes: linkIndexes,
    },
  };
}
