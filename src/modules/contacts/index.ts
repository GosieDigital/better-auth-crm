import { defineCrmModule } from "../../core/module";
import { contactSchema } from "./schema";

/**
 * Contacts module — **reference module**. New modules should mirror its
 * layout: `types.ts`, `schema.ts`, `validation.ts`, `service.ts`,
 * `endpoints.ts`, `index.ts`. See docs/architecture/module-conventions.md
 * and docs/architecture/contacts.md.
 */
export const contactsModule = defineCrmModule({
  id: "contacts",
  status: "available",
  schema: contactSchema,
});

export type {
  CreateContactInput,
  CrmContact,
  CrmContactBase,
  ListContactsInput,
  UpdateContactInput,
} from "./types";
