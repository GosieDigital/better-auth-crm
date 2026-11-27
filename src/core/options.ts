import type { CrmAuthorize } from "../permissions/authorize";
import { CrmConfigurationError } from "./errors";
import type { CrmEventHandlers } from "./events";
import type { CrmModuleId } from "./module";

/** Default lifecycle stages. Override with `lifecycle.stages`. */
export const DEFAULT_LIFECYCLE_STAGES = ["new", "active", "customer", "churned"] as const;

export type LifecycleStages = readonly [string, ...string[]];

export interface CrmLifecycleOptions<Stages extends LifecycleStages = LifecycleStages> {
  /**
   * Ordered list of lifecycle stages a contact or account can be in.
   * Declare it `as const` (or inline) to get a literal union type.
   *
   * @default ["new", "active", "customer", "churned"]
   */
  stages?: Stages;
  /**
   * Stage assigned to newly created contacts and accounts.
   * Must be one of `stages`.
   *
   * @default the first entry of `stages`
   */
  defaultStage?: Stages[number];
}

/**
 * Table/field renames, following Better Auth's `schema` option convention
 * (`{ [table]: { modelName?, fields?: { [field]: columnName } } }`).
 */
export type CrmSchemaOverrides = {
  [table: string]:
    | {
        modelName?: string;
        fields?: Record<string, string>;
      }
    | undefined;
};

/**
 * Options accepted by `crm()`.
 *
 * Module toggles are booleans for now. Per-module option objects will be
 * introduced (as `boolean | ModuleOptions`) when the module is implemented,
 * which is a non-breaking widening of the type.
 */
export interface CrmOptions<Stages extends LifecycleStages = LifecycleStages> {
  /** Contact profiles linked 1:1 to Better Auth users. @default true */
  contacts?: boolean;
  /**
   * Account profiles linked 1:1 to Better Auth organizations.
   * Requires the Better Auth `organization` plugin. @default false
   */
  accounts?: boolean;
  /** Activity / event timeline. Requires contacts or accounts. @default false */
  activities?: boolean;
  /** Free-form notes. Requires contacts or accounts. @default false */
  notes?: boolean;
  /** Tags and tag assignments. Requires contacts or accounts. @default false */
  tags?: boolean;
  /** **Planned — not yet available.** Enabling it throws. */
  customAttributes?: boolean;
  /** **Planned — not yet available.** Enabling it throws. */
  segments?: boolean;

  lifecycle?: CrmLifecycleOptions<Stages>;
  /** Rename CRM tables / columns. */
  schema?: CrmSchemaOverrides;
  /**
   * Authorization policy for **HTTP** CRM endpoints.
   *
   * Secure by default: when omitted, every HTTP CRM action is denied. Calls
   * made on the server through `auth.api` to server-only endpoints are trusted
   * and do not consult this function.
   */
  authorize?: CrmAuthorize;
  /** Typed lifecycle event handlers (foundation for webhooks/automations). */
  events?: CrmEventHandlers;
}

/** Normalized options used internally by every module. */
export interface ResolvedCrmOptions {
  modules: Readonly<Record<CrmModuleId, boolean>>;
  lifecycle: {
    stages: LifecycleStages;
    defaultStage: string;
  };
  schema: CrmSchemaOverrides | undefined;
  authorize: CrmAuthorize | undefined;
  events: CrmEventHandlers;
}

/**
 * Applies defaults and validates the configuration. Pure and synchronous so it
 * can be unit tested without a Better Auth instance.
 *
 * Dependency rules that need module metadata (requiresAnyOf, planned status)
 * are validated in `src/plugin.ts`, which has access to the module registry.
 */
export function resolveCrmOptions(options: CrmOptions = {}): ResolvedCrmOptions {
  const stages = options.lifecycle?.stages ?? DEFAULT_LIFECYCLE_STAGES;
  if (stages.length === 0) {
    throw new CrmConfigurationError("lifecycle.stages must contain at least one stage.");
  }
  if (new Set(stages).size !== stages.length) {
    throw new CrmConfigurationError("lifecycle.stages must not contain duplicates.");
  }
  const defaultStage = options.lifecycle?.defaultStage ?? stages[0];
  if (!stages.includes(defaultStage)) {
    throw new CrmConfigurationError(
      `lifecycle.defaultStage "${defaultStage}" is not one of lifecycle.stages (${stages.join(", ")}).`,
    );
  }

  return {
    modules: {
      contacts: options.contacts ?? true,
      accounts: options.accounts ?? false,
      activities: options.activities ?? false,
      notes: options.notes ?? false,
      tags: options.tags ?? false,
      customAttributes: options.customAttributes ?? false,
      segments: options.segments ?? false,
    },
    lifecycle: { stages, defaultStage },
    schema: options.schema,
    authorize: options.authorize,
    events: options.events ?? {},
  };
}

/** Literal union of configured lifecycle stages (or the defaults). */
export type InferLifecycleStage<O> = O extends {
  lifecycle: { stages: infer S extends LifecycleStages };
}
  ? S[number]
  : (typeof DEFAULT_LIFECYCLE_STAGES)[number];
