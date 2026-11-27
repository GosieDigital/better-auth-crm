import type { BetterAuthPluginDBSchema } from "better-auth/db";
import type { ResolvedCrmOptions } from "./options";

/**
 * Identifiers of all CRM modules, enabled or not.
 *
 * Adding a module means: add its id here, add a toggle to `CrmOptions`,
 * and register its definition in `src/modules/index.ts`.
 */
export const CRM_MODULE_IDS = [
  "contacts",
  "accounts",
  "activities",
  "notes",
  "tags",
  "customAttributes",
  "segments",
] as const;

export type CrmModuleId = (typeof CRM_MODULE_IDS)[number];

/**
 * - `available`: the module can be enabled.
 * - `planned`: the module is part of the architecture but not usable yet;
 *   enabling it is a configuration error.
 */
export type CrmModuleStatus = "available" | "planned";

/**
 * The internal contract every CRM module implements.
 *
 * A module is a plain object; there is no class hierarchy and no runtime
 * registration side effect. `crm()` reads the static list in
 * `src/modules/index.ts` and composes the enabled modules.
 */
export interface CrmModuleDefinition {
  id: CrmModuleId;
  status: CrmModuleStatus;
  /** At least one of these modules must also be enabled. */
  requiresAnyOf?: readonly CrmModuleId[];
  /** Better Auth plugin ids that must be registered alongside `crm()`. */
  requiresPlugins?: readonly string[];
  /**
   * Better Auth schema contributed by this module. A function of the resolved
   * options because relations depend on which other modules are enabled
   * (for example `crmContactTag` only exists when contacts are enabled).
   */
  schema?: (options: ResolvedCrmOptions) => BetterAuthPluginDBSchema;
}

export function defineCrmModule<const M extends CrmModuleDefinition>(module: M): M {
  return module;
}
