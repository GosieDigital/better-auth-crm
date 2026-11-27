import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { noteSchema } from "./schema";

export const notesModule = defineCrmModule({
  id: "notes",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: noteSchema,
});

export type { CrmNote } from "./types";
