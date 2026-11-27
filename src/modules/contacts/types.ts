/**
 * A CRM contact: the customer-relationship profile of one Better Auth user.
 *
 * Identity data (name, email, image) is **not** duplicated here; it is read
 * from the Better Auth `user` model via `userId`. `userId` is the contact's
 * tenant and never changes after creation.
 *
 * `lifecycleStage` exists only when `lifecycle.models.contact` is configured;
 * `Stage` is then the union of its stage ids.
 */
export interface CrmContactBase {
  id: string;
  userId: string;
  /** Better Auth user responsible for the contact (e.g. an account manager). */
  ownerUserId?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
  description?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CrmContact<Stage extends string = never> = CrmContactBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });

type StageField<Stage extends string, Nullable = never> = [Stage] extends [never]
  ? unknown
  : { lifecycleStage?: Stage | Nullable };

/** Input of `crmCreateContact`. */
export type CreateContactInput<Stage extends string = never> = {
  userId: string;
  ownerUserId?: string;
  jobTitle?: string;
  phone?: string;
  description?: string;
} & StageField<Stage>;

/** Input of `crmUpdateContact`. `null` clears an optional field; omitted fields are unchanged. */
export type UpdateContactInput<Stage extends string = never> = {
  contactId: string;
  ownerUserId?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
  description?: string | null;
} & StageField<Stage>;

/** Query of `crmListContacts`. Dates accept `Date` or ISO 8601 strings. */
export type ListContactsInput<Stage extends string = never> = {
  limit?: number | string;
  cursor?: string;
  ownerUserId?: string;
  createdAfter?: Date | string;
  createdBefore?: Date | string;
} & StageField<Stage>;
