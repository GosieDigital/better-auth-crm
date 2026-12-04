import type { CrmAttributesInput, CrmAttributesOf } from "../custom-attributes/types";
/**
 * A CRM contact: a person the CRM tracks — a lead, customer, partner or any
 * other external person. A contact is **not** a Better Auth user: it needs
 * no account, credentials, session or organization membership.
 *
 * - `scopeId`: the CRM scope the contact belongs to; set at creation from the
 *   server-resolved scope and never changed.
 * - `ownerUserId`: the CRM operator (a Better Auth user) the contact is
 *   assigned to. Assignment, not identity.
 * - `linkedUserId`: optional link to the Better Auth user this person *is*,
 *   if they have one. Managed by the link/unlink endpoints.
 *
 * `lifecycleStage` exists only when `lifecycle.models.contact` is configured;
 * `Stage` is then the union of its stage ids.
 */
export interface CrmContactBase {
  id: string;
  scopeId: string;
  firstName?: string | null;
  lastName?: string | null;
  /** Lower-cased. Not unique: duplicates are allowed (merging is a future feature). */
  email?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  description?: string | null;
  /** CRM operator (Better Auth user) responsible for the contact. */
  ownerUserId?: string | null;
  /** Better Auth user this contact is linked to, if any. */
  linkedUserId?: string | null;
  /** CRM company the contact belongs to (0..1). Present when companies are enabled. */
  companyId?: string | null;
  /** Custom attribute values (ADR 0033). Present when `customAttributes` is enabled. */
  attributes?: CrmAttributesOf<"contact">;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

export type CrmContact<Stage extends string = never> = CrmContactBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });

type StageField<Stage extends string, Nullable = never> = [Stage] extends [never]
  ? unknown
  : { lifecycleStage?: Stage | Nullable };

/**
 * Input of `crmCreateContact`. At least one of `firstName`, `lastName` or
 * `email` is required (checked at runtime). `ownerUserId` additionally
 * requires `contact:assign`, `linkedUserId` requires `contact:link`, and
 * `companyId` must be a company of the same scope the caller may read.
 */
export type CreateContactInput<Stage extends string = never> = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  jobTitle?: string;
  description?: string;
  ownerUserId?: string;
  linkedUserId?: string;
  companyId?: string;
  /** Custom attribute values (`customAttributes: true`); `null` leaves one unset. */
  attributes?: CrmAttributesInput<"contact">;
} & StageField<Stage>;

/**
 * Input of `crmUpdateContact`. `null` clears an optional field; omitted
 * fields are unchanged. `scopeId` and `linkedUserId` cannot be changed here.
 */
export type UpdateContactInput<Stage extends string = never> = {
  contactId: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  description?: string | null;
  ownerUserId?: string | null;
  /** Move to another company of the same scope, or `null` to detach. */
  companyId?: string | null;
  /** Custom attribute values to set; `null` clears one. Keys not given are unchanged. */
  attributes?: CrmAttributesInput<"contact">;
} & StageField<Stage>;

/** Query of `crmGetContact`: by CRM id or by the linked Better Auth user. */
export type GetContactInput = { contactId: string } | { linkedUserId: string };

/** Body of `crmLinkContactUser`. */
export interface LinkContactUserInput {
  contactId: string;
  userId: string;
}

/** Body of `crmUnlinkContactUser`. */
export interface UnlinkContactUserInput {
  contactId: string;
}

/** Query of `crmListContacts`. Dates accept `Date` or ISO 8601 strings. */
export type ListContactsInput<Stage extends string = never> = {
  limit?: number | string;
  cursor?: string;
  ownerUserId?: string;
  linkedUserId?: string;
  email?: string;
  /** Contacts of one company. */
  companyId?: string;
  createdAfter?: Date | string;
  createdBefore?: Date | string;
} & StageField<Stage>;
