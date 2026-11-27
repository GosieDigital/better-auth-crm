import { defineCrmModule } from "../../core/module";
import { noteSchema } from "./schema";

export const notesModule = defineCrmModule({
  id: "notes",
  status: "available",
  requiresAnyOf: ["contacts", "accounts"],
  schema: noteSchema,
});

export type { CrmNote } from "./types";
