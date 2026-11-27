import type { DBFieldAttribute } from "better-auth/db";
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
  account: "crmAccount",
  activity: "crmActivity",
  note: "crmNote",
  tag: "crmTag",
  contactTag: "crmContactTag",
  accountTag: "crmAccountTag",
} as const;

export type CrmModelName = (typeof CRM_MODELS)[keyof typeof CRM_MODELS];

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
 * Optional foreign keys to the CRM subject tables (contact and/or account),
 * included only for the subject modules that are enabled.
 *
 * Two nullable FKs are used instead of a polymorphic `subjectType/subjectId`
 * pair so every adapter can enforce referential integrity. "Exactly one is
 * set" is a domain invariant enforced by the validation layer, because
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
  if (options.modules.accounts) {
    fields.accountId = {
      type: "string",
      required: false,
      index: true,
      references: { model: CRM_MODELS.account, field: "id", onDelete: "cascade" },
    };
  }
  return fields;
}
