/**
 * @gosiedigital/better-auth-crm — server entry.
 *
 * Client code must import from `@gosiedigital/better-auth-crm/client` instead.
 */

export { CRM_LIST_CONSTRAINT_MAX_ROWS } from "./core/access";
export { CRM_ACTIVITY_TYPES, RESERVED_ACTIVITY_PREFIX } from "./core/activity-log";
export { CRM_BASE_PATH, CRM_PLUGIN_ID } from "./core/constants";
export type { CrmErrorCode, CrmRawError } from "./core/errors";
export { CRM_ERROR_CODES, CrmConfigurationError } from "./core/errors";
export {
  checkTransition,
  compareStages,
  getAllowedTransitions,
  getStage,
  resolveLifecycleModel,
} from "./core/lifecycle";
export {
  CRM_LIST_CONSTRAINT_FIELDS,
  CRM_LIST_CONSTRAINT_MAX_VALUES,
} from "./core/list-constraint";
export { CRM_QUERY_LIMITS, CRM_QUERY_OPERATORS } from "./core/query/types";
export { CRM_MODELS } from "./core/schema";
export { CRM_DEFAULT_SCOPE_ID, crmOrganizationScope } from "./core/scope";
export { CRM_ACTIVITY_RECORD_TYPES, CRM_TASK_STATUSES } from "./modules/activities/types";
export { CRM_TRACK_PROPERTIES_LIMITS } from "./modules/activities/validation";
export { crmContactDisplayName } from "./modules/contacts/display";
export { CRM_ATTRIBUTE_ENTITIES, CRM_ATTRIBUTE_TYPES } from "./modules/custom-attributes/types";
export {
  CRM_ATTRIBUTE_KEY_PATTERN,
  CRM_ATTRIBUTE_LIMITS,
} from "./modules/custom-attributes/validation";
export { CRM_DEAL_AMOUNT_MAX } from "./modules/deals/validation";
export { NOTE_MAX_LENGTH } from "./modules/notes/validation";
export { CRM_SEGMENT_ENTITIES } from "./modules/segments/types";
export { CRM_SEGMENT_LIMITS } from "./modules/segments/validation";
export { CRM_TAGGABLE_TYPES } from "./modules/tags/types";
export { crmTagSlug, normalizeCrmTagName } from "./modules/tags/validation";
export { crmAccessControl, crmStatements } from "./permissions/statements";
export { crm } from "./plugin";
export type * from "./types";
