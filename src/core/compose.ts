import { type BetterAuthPluginDBSchema, mergeSchema } from "better-auth/db";
import { CRM_MODULES } from "../modules";
import { CrmConfigurationError } from "./errors";
import type { CrmModuleDefinition } from "./module";
import type { ResolvedCrmOptions } from "./options";

/** Definitions of the modules enabled in `options`, in registry order. */
export function getEnabledModules(options: ResolvedCrmOptions): CrmModuleDefinition[] {
  return Object.values(CRM_MODULES).filter((module) => options.modules[module.id]);
}

/**
 * Validates inter-module rules that only the registry knows about.
 * Plugin dependencies (`requiresPlugins`) are checked later, in `init`,
 * because they depend on the surrounding Better Auth configuration.
 */
export function assertValidModuleSelection(options: ResolvedCrmOptions): void {
  for (const module of getEnabledModules(options)) {
    if (module.status === "planned") {
      throw new CrmConfigurationError(
        `The "${module.id}" module is planned but not available yet. Remove it from the crm() options.`,
      );
    }
    const anyOf = module.requiresAnyOf;
    if (anyOf && !anyOf.some((id) => options.modules[id])) {
      throw new CrmConfigurationError(
        `The "${module.id}" module requires at least one of: ${anyOf.join(", ")}.`,
      );
    }
  }
}

/** Better Auth plugin ids required by the enabled modules. */
export function getRequiredPlugins(options: ResolvedCrmOptions): string[] {
  return [...new Set(getEnabledModules(options).flatMap((m) => m.requiresPlugins ?? []))];
}

/**
 * Builds the Better Auth plugin schema from the enabled modules and applies
 * the user's `schema` overrides with Better Auth's own `mergeSchema`.
 */
export function buildCrmSchema(options: ResolvedCrmOptions): BetterAuthPluginDBSchema {
  const schema: BetterAuthPluginDBSchema = {};
  for (const module of getEnabledModules(options)) {
    if (module.schema) Object.assign(schema, module.schema(options));
  }
  return mergeSchema(schema, options.schema);
}
