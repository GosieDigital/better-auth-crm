/**
 * Public type surface. Implementation files define types next to the code
 * that owns them; this barrel is the only place consumers should import
 * types from (via the package root).
 */
export type { CrmEventHandlers, CrmEventMap, CrmEventName } from "../core/events";
export type { CrmModuleId, CrmModuleStatus } from "../core/module";
export type {
  CrmLifecycleOptions,
  CrmOptions,
  CrmSchemaOverrides,
  InferLifecycleStage,
  LifecycleStages,
} from "../core/options";
export type { CrmModelName } from "../core/schema";
export type { CrmAccount } from "../modules/accounts/types";
export type { CrmActivity } from "../modules/activities/types";
export type { CrmContact } from "../modules/contacts/types";
export type {
  CrmAttributeDefinition,
  CrmAttributeEntity,
  CrmAttributeType,
} from "../modules/custom-attributes/types";
export type { CrmNote } from "../modules/notes/types";
export type {
  CrmSegment,
  CrmSegmentCondition,
  CrmSegmentFilter,
  CrmSegmentOperator,
} from "../modules/segments/types";
export type { CrmAccountTag, CrmContactTag, CrmTag } from "../modules/tags/types";
export type {
  CrmAuthorize,
  CrmAuthorizeContext,
  CrmSubjectRef,
} from "../permissions/authorize";
export type { CrmAction, CrmResource, CrmStatements } from "../permissions/statements";
export type { CrmPlugin } from "../plugin";
