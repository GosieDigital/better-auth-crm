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
 * into clients. HTTP endpoints (contacts) appear as `client.crm.contact.*`;
 * server-only endpoints (deal writes) do not appear on the client, by design.
 * Pass the server's lifecycle models type to keep client inputs typed:
 * `crmClient<typeof lifecycleModels>()`.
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
export { crmContactDisplayName } from "../modules/contacts/display";
