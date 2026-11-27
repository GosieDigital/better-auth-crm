import type { BetterAuthPluginDBSchema } from "better-auth/db";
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
 */
export function tagSchema(options: ResolvedCrmOptions): BetterAuthPluginDBSchema {
  const schema: BetterAuthPluginDBSchema = {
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
  return schema;
}
