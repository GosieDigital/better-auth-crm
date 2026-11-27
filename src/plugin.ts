import type { BetterAuthPlugin } from "better-auth";
import { assertValidModuleSelection, buildCrmSchema, getRequiredPlugins } from "./core/compose";
import { CRM_PLUGIN_ID, CRM_VERSION } from "./core/constants";
import { CRM_ERROR_CODES, CrmConfigurationError } from "./core/errors";
import {
  type CrmOptions,
  type DEFAULT_LIFECYCLE_STAGES,
  type LifecycleStages,
  resolveCrmOptions,
} from "./core/options";
import type { CrmAccount } from "./modules/accounts/types";
import type { CrmContact } from "./modules/contacts/types";

/**
 * The CRM plugin for Better Auth.
 *
 * ```ts
 * betterAuth({ plugins: [crm({ activities: true, notes: true, tags: true })] });
 * ```
 *
 * Current status: contributes the CRM **schema** (and therefore migrations)
 * for the enabled modules, validates the configuration, and exposes error
 * codes and inferred types. It does **not** register any endpoints yet.
 */
export const crm = <const Stages extends LifecycleStages = typeof DEFAULT_LIFECYCLE_STAGES>(
  options?: CrmOptions<Stages>,
) => {
  const resolved = resolveCrmOptions(options);
  assertValidModuleSelection(resolved);
  const requiredPlugins = getRequiredPlugins(resolved);

  return {
    id: CRM_PLUGIN_ID,
    version: CRM_VERSION,
    init(ctx) {
      for (const pluginId of requiredPlugins) {
        if (!ctx.hasPlugin(pluginId)) {
          throw new CrmConfigurationError(
            `crm(): the enabled modules require the Better Auth "${pluginId}" plugin. ` +
              `Add ${pluginId}() to the plugins array before crm().`,
          );
        }
      }
    },
    schema: buildCrmSchema(resolved),
    endpoints: {},
    $ERROR_CODES: CRM_ERROR_CODES,
    options: options as CrmOptions<Stages> | undefined,
    $Infer: {
      Contact: {} as CrmContact<Stages[number]>,
      Account: {} as CrmAccount<Stages[number]>,
      LifecycleStage: {} as Stages[number],
    },
  } satisfies BetterAuthPlugin;
};

export type CrmPlugin<Stages extends LifecycleStages = typeof DEFAULT_LIFECYCLE_STAGES> =
  ReturnType<typeof crm<Stages>>;
