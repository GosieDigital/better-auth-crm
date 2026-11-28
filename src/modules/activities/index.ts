import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { activitySchema } from "./schema";

/**
 * Activities module. Two tables (ADR 0023):
 * - `crmActivity`: the timeline written by the CRM (`recordActivity`) and by
 *   trusted server code (`crmTrackActivity`);
 * - `crmActivityRecord`: calls, meetings, emails and tasks managed through the
 *   HTTP endpoints (`crmCreateActivity` …). See docs/architecture/activities.md.
 */
export const activitiesModule = defineCrmModule({
  id: "activities",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: activitySchema,
});

export type {
  CreateActivityInput,
  CrmActivity,
  CrmActivityRecord,
  CrmActivityRecordType,
  CrmTaskStatus,
  ListActivitiesInput,
  ListTimelineInput,
  TrackActivityInput,
  UpdateActivityInput,
} from "./types";
export { CRM_ACTIVITY_RECORD_TYPES, CRM_TASK_STATUSES } from "./types";
