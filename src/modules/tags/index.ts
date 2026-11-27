import { defineCrmModule } from "../../core/module";
import { tagSchema } from "./schema";

export const tagsModule = defineCrmModule({
  id: "tags",
  status: "available",
  requiresAnyOf: ["contacts", "accounts"],
  schema: tagSchema,
});

export type { CrmAccountTag, CrmContactTag, CrmTag } from "./types";
