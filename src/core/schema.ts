import type { DBFieldAttribute } from "better-auth/db";
import type { ResolvedLifecycleModel } from "./lifecycle/configuration";
import type { ResolvedCrmOptions } from "./options";

/**
 * Logical model names of every CRM-owned table.
 *
 * All names are prefixed with `crm` because Better Auth already owns an
 * `account` model (linked OAuth / credential accounts). The prefix avoids that
 * collision and keeps CRM tables grouped in any database.
 */
export const CRM_MODELS = {
  contact: "crmContact",
  company: "crmCompany",
  activity: "crmActivity",
  activityRecord: "crmActivityRecord",
  note: "crmNote",
  tag: "crmTag",
  contactTag: "crmContactTag",
  companyTag: "crmCompanyTag",
  deal: "crmDeal",
  dealContact: "crmDealContact",
  dealTag: "crmDealTag",
  activityRecordTag: "crmActivityRecordTag",
  attributeDefinition: "crmAttributeDefinition",
  attributeValue: "crmAttributeValue",
  segment: "crmSegment",
  webhook: "crmWebhook",
  webhookDelivery: "crmWebhookDelivery",
  outbox: "crmOutbox",
} as const;

export type CrmModelName = (typeof CRM_MODELS)[keyof typeof CRM_MODELS];

/**
 * The optimistic-concurrency counter of CRM records (ADR 0037,
 * core/compare-and-set.ts): `0` when created, incremented by every CRM
 * write of the record. Nullable, so that adding the column to an existing
 * table works on every supported Better Auth version (1.6 adds new columns
 * without their default): rows created before 0.1.4 hold `NULL` until their
 * first write on 1.6 (and lack the field on MongoDB); 1.7 migrations fill
 * them with `0`. Not an input; never set by callers.
 */
export const CRM_VERSION_FIELD = "version";

export function versionField() {
  return {
    [CRM_VERSION_FIELD]: { type: "number", required: false, input: false, defaultValue: 0 },
  } as const satisfies Record<string, DBFieldAttribute>;
}

/** Models with a `version` field: the records lifecycle hooks can see. */
const VERSIONED_MODELS: ReadonlySet<string> = new Set([
  CRM_MODELS.contact,
  CRM_MODELS.company,
  CRM_MODELS.deal,
  CRM_MODELS.activityRecord,
  CRM_MODELS.note,
  CRM_MODELS.tag,
  CRM_MODELS.attributeDefinition,
  CRM_MODELS.segment,
]);

export function isCrmVersionedModel(model: string): boolean {
  return VERSIONED_MODELS.has(model);
}

/** `createdAt` / `updatedAt`, matching Better Auth's own conventions. */
export function timestampFields() {
  return {
    createdAt: {
      type: "date",
      required: true,
      input: false,
      defaultValue: () => new Date(),
    },
    updatedAt: {
      type: "date",
      required: true,
      input: false,
      defaultValue: () => new Date(),
      onUpdate: () => new Date(),
    },
  } as const satisfies Record<string, DBFieldAttribute>;
}

/**
 * `scopeId`: the CRM scope a record belongs to (see core/scope.ts). Required,
 * indexed, set once by the service from the server-resolved scope and never
 * part of an update. It is an opaque application-defined value — **not** a
 * foreign key — so a scope can be a workspace, a tenant or an organization
 * without the CRM owning a tenant table.
 */
export function scopeField() {
  return {
    scopeId: { type: "string", required: true, index: true },
  } as const satisfies Record<string, DBFieldAttribute>;
}

/**
 * Optional foreign keys to the CRM subject tables (contact, company, deal),
 * included only for the subject modules that are enabled.
 *
 * Two nullable FKs are used instead of a polymorphic `subjectType/subjectId`
 * pair so every adapter can enforce referential integrity. "Exactly one is
 * set" is a domain invariant enforced by the service layer, because
 * Better Auth's schema abstraction has no portable CHECK constraint.
 */
export function subjectReferenceFields(options: ResolvedCrmOptions) {
  const fields: Record<string, DBFieldAttribute> = {};
  if (options.modules.contacts) {
    fields.contactId = {
      type: "string",
      required: false,
      index: true,
      references: { model: CRM_MODELS.contact, field: "id", onDelete: "cascade" },
    };
  }
  if (options.modules.companies) {
    fields.companyId = {
      type: "string",
      required: false,
      index: true,
      references: { model: CRM_MODELS.company, field: "id", onDelete: "cascade" },
    };
  }
  if (options.modules.deals) {
    fields.dealId = {
      type: "string",
      required: false,
      index: true,
      references: { model: CRM_MODELS.deal, field: "id", onDelete: "cascade" },
    };
  }
  return fields;
}

/** Subject modules: activities, notes and tags can attach to any of these. */
export const SUBJECT_MODULES = ["contacts", "companies", "deals"] as const;

/**
 * `lifecycleStage` column for an entity governed by a lifecycle model, or no
 * column at all when the model is not configured. The column stores only the
 * stage id; the definition stays in configuration.
 */
export function lifecycleStageField(model: ResolvedLifecycleModel | undefined): {
  lifecycleStage?: DBFieldAttribute;
} {
  if (!model) return {};
  return {
    lifecycleStage: {
      type: "string",
      required: true,
      index: true,
      defaultValue: model.defaultStage,
    },
  };
}
