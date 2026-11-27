import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";

/** Segments — **planned**. Enabling the module throws. */
export const segmentsModule = defineCrmModule({
  id: "segments",
  status: "planned",
  requiresAnyOf: SUBJECT_MODULES,
});

export type {
  CrmSegment,
  CrmSegmentCondition,
  CrmSegmentFilter,
  CrmSegmentOperator,
} from "./types";
