import { defineCrmModule } from "../../core/module";

/** Segments — **planned**. Enabling the module throws. */
export const segmentsModule = defineCrmModule({
  id: "segments",
  status: "planned",
  requiresAnyOf: ["contacts", "accounts"],
});

export type {
  CrmSegment,
  CrmSegmentCondition,
  CrmSegmentFilter,
  CrmSegmentOperator,
} from "./types";
