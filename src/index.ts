/**
 * better-auth-crm — server entry.
 *
 * Client code must import from `better-auth-crm/client` instead.
 */
export { CRM_BASE_PATH, CRM_PLUGIN_ID } from "./core/constants";
export type { CrmErrorCode, CrmRawError } from "./core/errors";
export { CRM_ERROR_CODES, CrmConfigurationError } from "./core/errors";
export { DEFAULT_LIFECYCLE_STAGES } from "./core/options";
export { CRM_MODELS } from "./core/schema";
export { crmAccessControl, crmStatements } from "./permissions/statements";
export { crm } from "./plugin";
export type * from "./types";
