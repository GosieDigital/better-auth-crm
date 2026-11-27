import { defineCrmModule } from "../../core/module";
import { activitySchema } from "./schema";

export const activitiesModule = defineCrmModule({
  id: "activities",
  status: "available",
  requiresAnyOf: ["contacts", "accounts"],
  schema: activitySchema,
});

export type { CrmActivity } from "./types";
