/**
 * A CRM contact: the customer-relationship profile of one Better Auth user.
 *
 * Identity data (name, email, image) is **not** duplicated here; it is read
 * from the Better Auth `user` model via `userId`.
 *
 * `lifecycleStage` exists only when `lifecycle.models.contact` is configured;
 * `Stage` is then the union of its stage ids.
 */
export interface CrmContactBase {
  id: string;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CrmContact<Stage extends string = never> = CrmContactBase &
  ([Stage] extends [never] ? unknown : { lifecycleStage: Stage });
