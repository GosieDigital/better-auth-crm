import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { tagSchema } from "./schema";

export const tagsModule = defineCrmModule({
  id: "tags",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: tagSchema,
});

export type { CrmAccountTag, CrmContactTag, CrmDealTag, CrmTag } from "./types";
