import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { activitySchema } from "./schema";

export const activitiesModule = defineCrmModule({
  id: "activities",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: activitySchema,
});

export type { CrmActivity } from "./types";
