import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { noteSchema } from "./schema";

/**
 * Notes module (ADR 0030): free-form notes on contacts, companies and deals
 * (`crmNote`), removed with the record they belong to. HTTP endpoints
 * `crmCreateNote` … with `notes: true`. See docs/architecture/notes.md.
 */
export const notesModule = defineCrmModule({
  id: "notes",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: noteSchema,
});

export type { CreateNoteInput, CrmNote, ListNotesInput, UpdateNoteInput } from "./types";
