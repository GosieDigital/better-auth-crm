import type { BetterAuthClientPlugin } from "better-auth/client";
import { CRM_PLUGIN_ID } from "../core/constants";
import { CRM_ERROR_CODES } from "../core/errors";
import type { EmptyObject, LifecycleModelsInput } from "../core/lifecycle/types";
import type { CrmPlugin } from "../plugin";

/**
 * Client-side counterpart of `crm()`.
 *
 * ```ts
 * createAuthClient({ plugins: [crmClient()] });
 * ```
 *
 * The server plugin is referenced **type-only**, so no server code is bundled
 * into clients. Current deal endpoints are server-only and therefore (by
 * design) do not appear on the client; HTTP endpoints will appear
 * automatically when added. Pass the server's lifecycle models type to keep
 * future client inputs typed: `crmClient<typeof lifecycleModels>()`.
 */
export const crmClient = <M extends LifecycleModelsInput = EmptyObject>() => {
  return {
    id: CRM_PLUGIN_ID,
    $InferServerPlugin: {} as CrmPlugin<M>,
    $ERROR_CODES: CRM_ERROR_CODES,
  } satisfies BetterAuthClientPlugin;
};

export type { CrmErrorCode } from "../core/errors";
export { CRM_ERROR_CODES } from "../core/errors";
