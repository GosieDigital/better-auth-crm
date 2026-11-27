import type { BetterAuthClientPlugin } from "better-auth/client";
import { CRM_PLUGIN_ID } from "../core/constants";
import { CRM_ERROR_CODES } from "../core/errors";
import type { DEFAULT_LIFECYCLE_STAGES, LifecycleStages } from "../core/options";
import type { CrmPlugin } from "../plugin";

/**
 * Client-side counterpart of `crm()`.
 *
 * ```ts
 * createAuthClient({ plugins: [crmClient()] });
 * ```
 *
 * Pass the server's lifecycle stages as a type argument to keep them in sync:
 * `crmClient<["lead", "customer"]>()`.
 *
 * The server plugin is referenced **type-only**, so no server code (schema,
 * Zod, access control) is bundled into client applications.
 *
 * Current status: provides typed error codes; HTTP actions appear
 * automatically once server endpoints exist.
 */
export const crmClient = <
  const Stages extends LifecycleStages = typeof DEFAULT_LIFECYCLE_STAGES,
>() => {
  return {
    id: CRM_PLUGIN_ID,
    $InferServerPlugin: {} as CrmPlugin<Stages>,
    $ERROR_CODES: CRM_ERROR_CODES,
  } satisfies BetterAuthClientPlugin;
};

export type { CrmErrorCode } from "../core/errors";
export { CRM_ERROR_CODES } from "../core/errors";
