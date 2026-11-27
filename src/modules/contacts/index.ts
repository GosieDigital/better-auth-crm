import { defineCrmModule } from "../../core/module";
import { contactSchema } from "./schema";

/**
 * Contacts module — **reference module**. New modules should mirror its
 * layout: `types.ts`, `schema.ts`, `validation.ts`, `service.ts`,
 * `endpoints.ts`, `index.ts`. See docs/architecture/module-conventions.md
 * and docs/architecture/contacts.md.
 *
 * Contacts are independent CRM records; they do not require Better Auth
 * users (ADR 0019).
 */
export const contactsModule = defineCrmModule({
  id: "contacts",
  status: "available",
  schema: contactSchema,
});

export { crmContactDisplayName } from "./display";
export type {
  CreateContactInput,
  CrmContact,
  CrmContactBase,
  GetContactInput,
  LinkContactUserInput,
  ListContactsInput,
  UnlinkContactUserInput,
  UpdateContactInput,
} from "./types";
