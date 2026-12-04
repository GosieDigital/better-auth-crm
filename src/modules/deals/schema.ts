import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, scopeField, timestampFields, versionField } from "../../core/schema";

/**
 * Deals are standalone records: they do not require a company or contacts.
 * - `scopeId` is the CRM scope; linked companies/contacts must share it.
 * - `pipeline` stores the lifecycle model key, `stage` the stage id.
 * - `companyId` (optional, set null on delete) exists when companies are enabled.
 * - Contacts relate many-to-many through `crmDealContact` (contacts enabled).
 */
export function dealSchema(options: ResolvedCrmOptions): CrmSchema {
  const [defaultPipeline] = options.lifecycle.pipelines;
  const schema: CrmSchema = {
    [CRM_MODELS.deal]: {
      fields: {
        ...scopeField(),
        name: { type: "string", required: true },
        pipeline: {
          type: "string",
          required: true,
          index: true,
          ...(defaultPipeline ? { defaultValue: defaultPipeline } : {}),
        },
        stage: { type: "string", required: true, index: true },
        status: { type: "string", required: true, index: true, defaultValue: "open" },
        amount: { type: "number", required: false },
        currency: { type: "string", required: false },
        expectedCloseDate: { type: "date", required: false },
        closedAt: { type: "date", required: false },
        description: { type: "string", required: false },
        ownerUserId: {
          type: "string",
          required: false,
          index: true,
          references: { model: "user", field: "id", onDelete: "set null" },
        },
        ...(options.modules.companies
          ? {
              companyId: {
                type: "string",
                required: false,
                index: true,
                references: { model: CRM_MODELS.company, field: "id", onDelete: "set null" },
              },
            }
          : {}),
        ...versionField(),
        ...timestampFields(),
      },
      // Board queries: "deals of pipeline X in stage Y".
      indexes: [{ fields: ["pipeline", "stage"] }],
    },
  };
  if (options.modules.contacts) {
    schema[CRM_MODELS.dealContact] = {
      fields: {
        dealId: {
          type: "string",
          required: true,
          index: true,
          references: { model: CRM_MODELS.deal, field: "id", onDelete: "cascade" },
        },
        contactId: {
          type: "string",
          required: true,
          index: true,
          references: { model: CRM_MODELS.contact, field: "id", onDelete: "cascade" },
        },
        role: { type: "string", required: false },
        createdAt: {
          type: "date",
          required: true,
          input: false,
          defaultValue: () => new Date(),
        },
      },
      indexes: [{ fields: ["dealId", "contactId"], unique: true }],
    };
  }
  return schema;
}
