import { version } from "../../package.json" with { type: "json" };

/** Plugin id registered with Better Auth. Also used by `crmClient()`. */
export const CRM_PLUGIN_ID = "crm";

/** Every HTTP endpoint of this plugin lives under this path prefix. */
export const CRM_BASE_PATH = "/crm";

/** Package version, reported to Better Auth via the plugin `version` field. */
export const CRM_VERSION: string = version;
