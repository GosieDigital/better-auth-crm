/**
 * A CRM contact: the customer-relationship profile of one Better Auth user.
 *
 * Identity data (name, email, image) is **not** duplicated here; it is read
 * from the Better Auth `user` model via `userId`.
 */
export interface CrmContact<Stage extends string = string> {
  id: string;
  userId: string;
  lifecycleStage: Stage;
  createdAt: Date;
  updatedAt: Date;
}
