import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { segmentSchema } from "./schema";

/**
 * Segments (ADR 0033): saved query-model filters over contacts, companies or
 * deals, evaluated whenever their members are read (`crmListSegmentMembers`).
 * Enabled with `segments: true`. See docs/architecture/segments.md.
 */
export const segmentsModule = defineCrmModule({
  id: "segments",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: segmentSchema,
});

export type {
  CreateSegmentInput,
  CrmSegment,
  CrmSegmentEntity,
  ListSegmentMembersInput,
  ListSegmentsInput,
  UpdateSegmentInput,
} from "./types";
