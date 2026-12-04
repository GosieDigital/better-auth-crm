import type { BetterAuthClientPlugin } from "better-auth/client";
import { CRM_PLUGIN_ID } from "../core/constants";
import { CRM_ERROR_CODES } from "../core/errors";
import type { EmptyObject, LifecycleModelsInput } from "../core/lifecycle/types";
import type { CrmPlugin } from "../plugin";

/**
 * Literal module toggles of the server's `crm()` call that change which
 * endpoints exist, e.g. `{ companies: true }`. Mirrors the server overloads.
 */
export interface CrmClientModules {
  contacts?: boolean;
  companies?: boolean;
  activities?: boolean;
  tags?: boolean;
  notes?: boolean;
  customAttributes?: boolean;
  segments?: boolean;
  webhooks?: boolean;
}

/**
 * Client-side counterpart of `crm()`.
 *
 * ```ts
 * createAuthClient({ plugins: [crmClient()] });
 * ```
 *
 * The server plugin is referenced **type-only**, so no server code is bundled
 * into clients. HTTP endpoints appear as `client.crm.contact.*`,
 * `client.crm.company.*` and `client.crm.deal.*` (deals when the lifecycle
 * models declare a pipeline). Pass the server's lifecycle models type to keep
 * client inputs typed, and the module toggles that add or remove endpoints:
 * `crmClient<typeof lifecycleModels, { companies: true }>()` exposes
 * `authClient.crm.company.*`, `{ activities: true }` exposes
 * `authClient.crm.activity.*`, `{ tags: true }` exposes `authClient.crm.tag.*`
 * `{ notes: true }` exposes `authClient.crm.note.*` and
 * `{ customAttributes: true }` exposes `authClient.crm.attribute.*` and
 * `{ segments: true }` exposes `authClient.crm.segment.*` and
 * `{ webhooks: true }` exposes `authClient.crm.webhook.*`.
 */
export const crmClient = <
  M extends LifecycleModelsInput = EmptyObject,
  T extends CrmClientModules = EmptyObject,
>() => {
  return {
    id: CRM_PLUGIN_ID,
    $InferServerPlugin: {} as CrmPlugin<
      M,
      T["contacts"] extends false ? false : true,
      T["companies"] extends true ? true : false,
      T["activities"] extends true ? true : false,
      T["tags"] extends true ? true : false,
      T["notes"] extends true ? true : false,
      T["customAttributes"] extends true ? true : false,
      T["segments"] extends true ? true : false,
      T["webhooks"] extends true ? true : false
    >,
    $ERROR_CODES: CRM_ERROR_CODES,
  } satisfies BetterAuthClientPlugin;
};

export type { CrmErrorCode } from "../core/errors";
export { CRM_ERROR_CODES } from "../core/errors";
export { crmContactDisplayName } from "../modules/contacts/display";
