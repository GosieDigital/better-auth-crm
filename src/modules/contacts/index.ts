import { defineCrmModule } from "../../core/module";
import { contactSchema } from "./schema";

/**
 * Contacts module — **reference module**. New modules should mirror its
 * layout: `types.ts`, `schema.ts`, `validation.ts`, `index.ts`, and later
 * `endpoints.ts` / `service.ts`. See docs/architecture/module-conventions.md.
 */
export const contactsModule = defineCrmModule({
  id: "contacts",
  status: "available",
  schema: contactSchema,
});

export type { CrmContact } from "./types";
