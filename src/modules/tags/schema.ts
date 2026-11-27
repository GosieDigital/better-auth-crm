import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, scopeField, timestampFields } from "../../core/schema";

const createdAt = {
  type: "date",
  required: true,
  input: false,
  defaultValue: () => new Date(),
} as const;

const tagReference = {
  type: "string",
  required: true,
  index: true,
  references: { model: CRM_MODELS.tag, field: "id", onDelete: "cascade" },
} as const;

/**
 * One join table per subject type (instead of one polymorphic table) so both
 * sides of every assignment are real foreign keys with a compound unique index.
 *
 * Tags belong to a CRM scope; `slug` is unique **per scope** (compound
 * index), never globally, so two workspaces can both have a `vip` tag.
 *
 * Compat: compound unique indexes are enforced by the database only on
 * Better Auth ≥ 1.7 (see core/compat.ts); services must check for an
 * existing row before inserting.
 */
export function tagSchema(options: ResolvedCrmOptions): CrmSchema {
  const schema: CrmSchema = {
    [CRM_MODELS.tag]: {
      fields: {
        ...scopeField(),
        name: { type: "string", required: true },
        slug: { type: "string", required: true, index: true },
        color: { type: "string", required: false },
        ...timestampFields(),
      },
      indexes: [{ fields: ["scopeId", "slug"], unique: true }],
    },
  };
  if (options.modules.contacts) {
    schema[CRM_MODELS.contactTag] = {
      fields: {
        contactId: {
          type: "string",
          required: true,
          references: { model: CRM_MODELS.contact, field: "id", onDelete: "cascade" },
        },
        tagId: tagReference,
        createdAt,
      },
      indexes: [{ fields: ["contactId", "tagId"], unique: true }],
    };
  }
  if (options.modules.companies) {
    schema[CRM_MODELS.companyTag] = {
      fields: {
        companyId: {
          type: "string",
          required: true,
          references: { model: CRM_MODELS.company, field: "id", onDelete: "cascade" },
        },
        tagId: tagReference,
        createdAt,
      },
      indexes: [{ fields: ["companyId", "tagId"], unique: true }],
    };
  }
  if (options.modules.deals) {
    schema[CRM_MODELS.dealTag] = {
      fields: {
        dealId: {
          type: "string",
          required: true,
          references: { model: CRM_MODELS.deal, field: "id", onDelete: "cascade" },
        },
        tagId: tagReference,
        createdAt,
      },
      indexes: [{ fields: ["dealId", "tagId"], unique: true }],
    };
  }
  return schema;
}
