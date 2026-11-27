import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { tagSchema } from "./schema";

/**
 * Tags module (ADR 0024): tags shared by a CRM scope (`crmTag`) and their
 * assignments to contacts, companies, deals and activity records (one join
 * table per type). HTTP endpoints `crmCreateTag` … with `tags: true`. See
 * docs/architecture/tags.md.
 */
export const tagsModule = defineCrmModule({
  id: "tags",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: tagSchema,
});

export type {
  CreateTagInput,
  CrmActivityRecordTag,
  CrmCompanyTag,
  CrmContactTag,
  CrmDealTag,
  CrmTag,
  CrmTagAssignment,
  CrmTaggableType,
  ListRecordTagsInput,
  ListTaggedRecordsInput,
  ListTagsInput,
  TagAssignmentInput,
  UpdateTagInput,
} from "./types";
export { CRM_TAGGABLE_TYPES } from "./types";
