import type { CrmAuthorize } from "../permissions/authorize";
import { CrmConfigurationError } from "./errors";
import type { CrmEventHandlers } from "./events";
import { type ResolvedLifecycle, resolveLifecycle } from "./lifecycle/configuration";
import type { LifecycleModelsInput, ValidateLifecycleModels } from "./lifecycle/types";
import type { CrmModuleId } from "./module";
import { type CrmScopeOptions, type ResolvedCrmScope, resolveScopeOptions } from "./scope";

export interface CrmLifecycleOptions<M = LifecycleModelsInput> {
  /**
   * Lifecycle models keyed by name. No lifecycle is built in: configure only
   * the models your business uses.
   *
   * ```ts
   * models: {
   *   contact: { stages: ["lead", "customer", "churned"] },
   *   deal: {
   *     stages: ["discovery", "proposal", { id: "won", outcome: "won" }, { id: "lost", outcome: "lost" }],
   *     transitions: { discovery: ["proposal", "lost"], proposal: ["won", "lost"] },
   *   },
   * }
   * ```
   */
  models?: M & ValidateLifecycleModels<NoInfer<M>>;
  /**
   * Record every stage change as a `crm.lifecycle.stage_changed` activity.
   * Requires the activities module; ignored otherwise.
   *
   * @default true
   */
  recordTransitions?: boolean;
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
 * Options accepted by `crm()`. `M` is inferred from `lifecycle.models`.
 *
 * Module toggles are booleans for now. Per-module option objects will be
 * introduced (as `boolean | ModuleOptions`) when needed — a non-breaking
 * widening.
 */
export interface CrmOptions<M = LifecycleModelsInput> {
  /**
   * Contacts: people the CRM tracks. Independent of Better Auth users; a
   * contact may optionally be linked to one. @default true
   */
  contacts?: boolean;
  /**
   * Companies (businesses / customer organizations) with HTTP CRUD endpoints;
   * contacts can then belong to a company. Pass a literal `true` so the
   * company endpoints appear in `auth.api`'s type.
   * Independent of Better Auth organizations. @default false
   */
  companies?: boolean;
  /** Deals. Requires at least one deal pipeline in `lifecycle.models`. @default false */
  deals?: boolean;
  /**
   * Activities: the activity timeline and the activity records API (calls,
   * meetings, emails, tasks). Requires contacts, companies or deals.
   * @default false
   */
  activities?: boolean;
  /** Notes. Requires contacts, companies or deals. @default false */
  notes?: boolean;
  /** Tags. Requires contacts, companies or deals. @default false */
  tags?: boolean;
  /** **Planned — not yet available.** Enabling it throws. */
  customAttributes?: boolean;
  /** **Planned — not yet available.** Enabling it throws. */
  segments?: boolean;

  lifecycle?: CrmLifecycleOptions<M>;
  /**
   * How the CRM scope (the isolation boundary every record belongs to) is
   * resolved for a request. Omit it for a single CRM per application
   * (every record is in scope `"default"`). Use `crmOrganizationScope()` to
   * scope by the active Better Auth organization, or provide your own
   * resolver. See docs/architecture/multi-tenancy.md.
   */
  scope?: CrmScopeOptions;
  /** Rename CRM tables / columns. */
  schema?: CrmSchemaOverrides;
  /**
   * Authorization policy for **HTTP** CRM endpoints. Secure by default: when
   * omitted every HTTP CRM action is denied. Server-only endpoints (called via
   * `auth.api` from trusted code) do not consult it.
   */
  authorize?: CrmAuthorize;
  /** Typed domain event handlers (foundation for webhooks/automations). */
  events?: CrmEventHandlers<M>;
}

/** Normalized options used internally by every module. */
export interface ResolvedCrmOptions {
  modules: Readonly<Record<CrmModuleId, boolean>>;
  lifecycle: ResolvedLifecycle & { recordTransitions: boolean };
  scope: ResolvedCrmScope;
  schema: CrmSchemaOverrides | undefined;
  authorize: CrmAuthorize | undefined;
  /** Stored untyped internally; handlers are only invoked with matching payloads. */
  events: CrmEventHandlers;
}

/**
 * Applies defaults and validates the configuration. Pure and synchronous.
 * Module dependency rules are validated in `core/compose.ts`.
 */
export function resolveCrmOptions<M extends LifecycleModelsInput>(
  options: CrmOptions<M> = {},
): ResolvedCrmOptions {
  const lifecycle = resolveLifecycle(options.lifecycle?.models);
  const modules = {
    contacts: options.contacts ?? true,
    companies: options.companies ?? false,
    deals: options.deals ?? false,
    activities: options.activities ?? false,
    notes: options.notes ?? false,
    tags: options.tags ?? false,
    customAttributes: options.customAttributes ?? false,
    segments: options.segments ?? false,
  } satisfies Record<CrmModuleId, boolean>;

  // Lifecycle models must be bound to an enabled entity.
  for (const model of Object.values(lifecycle.models)) {
    const moduleId = ({ contact: "contacts", company: "companies", deal: "deals" } as const)[
      model.entity
    ];
    if (!modules[moduleId]) {
      throw new CrmConfigurationError(
        `lifecycle.models.${model.key} governs ${model.entity}s, but the "${moduleId}" module is disabled.`,
      );
    }
  }
  if (modules.deals && lifecycle.pipelines.length === 0) {
    throw new CrmConfigurationError(
      'The "deals" module requires at least one deal pipeline in lifecycle.models (e.g. models.deal).',
    );
  }

  return {
    modules,
    lifecycle: { ...lifecycle, recordTransitions: options.lifecycle?.recordTransitions ?? true },
    scope: resolveScopeOptions(options.scope),
    schema: options.schema,
    authorize: options.authorize,
    // Handlers are contravariant in M; internally they are only invoked with
    // payloads built from the same configuration, so widening is sound.
    events: (options.events ?? {}) as unknown as CrmEventHandlers,
  };
}
