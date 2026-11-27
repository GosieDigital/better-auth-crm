import type { CrmSchema } from "../../core/compat";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS, timestampFields } from "../../core/schema";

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
 * Compat: the compound unique index is enforced by the database only on
 * Better Auth ≥ 1.7 (see core/compat.ts); assignment services must check for
 * an existing row before inserting.
 */
export function tagSchema(options: ResolvedCrmOptions): CrmSchema {
  const schema: CrmSchema = {
    [CRM_MODELS.tag]: {
      fields: {
        name: { type: "string", required: true },
        slug: { type: "string", required: true, unique: true },
        color: { type: "string", required: false },
        ...timestampFields(),
      },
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
  if (options.modules.accounts) {
    schema[CRM_MODELS.accountTag] = {
      fields: {
        accountId: {
          type: "string",
          required: true,
          references: { model: CRM_MODELS.account, field: "id", onDelete: "cascade" },
        },
        tagId: tagReference,
        createdAt,
      },
      indexes: [{ fields: ["accountId", "tagId"], unique: true }],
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
