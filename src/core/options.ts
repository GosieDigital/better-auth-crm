import { resolveWebhookOptions } from "../modules/webhooks/options";
import type { CrmWebhookOptions, ResolvedCrmWebhookOptions } from "../modules/webhooks/types";
import type { CrmAuthorize } from "../permissions/authorize";
import { CrmConfigurationError } from "./errors";
import { CRM_EVENT_SOURCES, type CrmEventHandlers } from "./events";
import { type CrmHooks, type ResolvedCrmHooks, resolveCrmHooks } from "./hooks";
import { type ResolvedLifecycle, resolveLifecycle } from "./lifecycle/configuration";
import type {
  LifecycleModelsInput,
  StageOutcome,
  ValidateLifecycleModels,
} from "./lifecycle/types";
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
   * Record every stage change as a `crm.lifecycle.stage_changed` timeline
   * entry. Timeline entries are stored by the activities module: an explicit
   * `true` without `activities: true` is a `CrmConfigurationError`. When the
   * option is omitted it defaults to `true` with activities and has nothing
   * to record without them.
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
  /**
   * Notes: free-form notes on contacts, companies and deals (`crmNote`,
   * removed with the record they belong to) and the notes API
   * (`crmCreateNote` …, ADR 0030). With a literal `true` the note endpoints
   * appear in `auth.api`'s type. Requires contacts, companies or deals.
   * @default false
   */
  notes?: boolean;
  /** Tags. Requires contacts, companies or deals. @default false */
  tags?: boolean;
  /**
   * Custom attributes (ADR 0033): fields your CRM users define at runtime,
   * per scope, on contacts, companies and deals, with no migration per field.
   * Adds `crmCreateAttribute` … and `attributes` on those records. Pass a
   * literal `true` so the endpoints appear in `auth.api`'s type. Requires
   * contacts, companies or deals. @default false
   */
  customAttributes?: boolean;
  /**
   * Segments (ADR 0033): saved query-model filters over contacts, companies
   * or deals (`crmCreateSegment` … and `crmListSegmentMembers`). Pass a
   * literal `true` so the endpoints appear in `auth.api`'s type. Requires
   * contacts, companies or deals. @default false
   */
  segments?: boolean;
  /**
   * Webhooks (docs/architecture/webhooks.md): signed HTTP delivery of the
   * CRM's domain events, through a transactional outbox, with retries.
   * Adds `crmCreateWebhook` … and the server-only `crmDispatchWebhooks`,
   * which your background jobs call. `true` uses the defaults; pass an
   * object to configure delivery. Pass a literal `true` (or an object) so
   * the endpoints appear in `auth.api`'s type. @default false
   */
  webhooks?: boolean | CrmWebhookOptions;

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
  /**
   * Typed domain event handlers (foundation for webhooks/automations). A
   * handler is only accepted for an event the configuration can emit: an
   * unknown event name, an event of a disabled module (`"deal.won"` without
   * `deals: true`), or `deal.won` / `deal.lost` without a pipeline stage of
   * that `outcome` makes `crm()` throw `CrmConfigurationError`.
   */
  events?: CrmEventHandlers<M>;
  /**
   * Lifecycle hooks (docs/guides/hooks.md): application logic run as part
   * of a CRM create, update or delete — `before*` hooks can reject or
   * rewrite the input before anything is written, `after*` hooks run after
   * the commit. Per resource (`contact`, `company`, `deal`, `activity`,
   * `note`, `tag`, `attribute`, `segment`); a hook for a resource whose
   * module is disabled makes `crm()` throw `CrmConfigurationError`.
   */
  hooks?: CrmHooks<M>;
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
  /** Webhook settings; `null` when the webhooks module is disabled. */
  webhooks: ResolvedCrmWebhookOptions | null;
  /** Lifecycle hooks, normalized to lists; untyped internally like `events`. */
  hooks: ResolvedCrmHooks;
}

/**
 * Applies defaults and validates the configuration. Pure and synchronous.
 * Module dependency rules are validated in `core/compose.ts`.
 */
export function resolveCrmOptions<M extends LifecycleModelsInput>(
  options: CrmOptions<M> = {},
): ResolvedCrmOptions {
  const lifecycle = resolveLifecycle(options.lifecycle?.models);
  const webhooks = resolveWebhookOptions(options.webhooks);
  const modules = {
    contacts: options.contacts ?? true,
    companies: options.companies ?? false,
    deals: options.deals ?? false,
    activities: options.activities ?? false,
    notes: options.notes ?? false,
    tags: options.tags ?? false,
    customAttributes: options.customAttributes ?? false,
    segments: options.segments ?? false,
    webhooks: webhooks !== null,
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

  const recordTransitions = options.lifecycle?.recordTransitions;
  if (recordTransitions !== undefined && typeof recordTransitions !== "boolean") {
    throw new CrmConfigurationError("lifecycle.recordTransitions must be a boolean.");
  }
  if (recordTransitions === true && !modules.activities) {
    throw new CrmConfigurationError(
      'lifecycle.recordTransitions records stage changes as timeline entries, which requires the "activities" module. ' +
        "Enable activities: true, or remove recordTransitions.",
    );
  }
  assertEmittableEventHandlers(options.events, modules, lifecycle);
  const hooks = resolveCrmHooks(options.hooks, modules);
  // Otherwise every HTTP request would fail with a TypeError (500) at runtime.
  // `null` stays accepted: like no policy, it denies everything.
  if (options.authorize != null && typeof options.authorize !== "function") {
    throw new CrmConfigurationError(
      "authorize must be a function returning true to allow (or a list constraint for list actions).",
    );
  }

  return {
    modules,
    lifecycle: { ...lifecycle, recordTransitions: recordTransitions ?? true },
    scope: resolveScopeOptions(options.scope),
    schema: options.schema,
    authorize: options.authorize,
    // Handlers are contravariant in M; internally they are only invoked with
    // payloads built from the same configuration, so widening is sound.
    events: (options.events ?? {}) as unknown as CrmEventHandlers,
    webhooks,
    hooks,
  };
}

/**
 * Rejects event handlers that could never run: unknown event names (typos, or
 * events of planned capabilities that nothing emits yet), non-function
 * handlers, events whose module is disabled, and deal outcome events without
 * a pipeline stage of that outcome (`CRM_EVENT_SOURCES`). `undefined` entries
 * are ignored, so `{ "deal.won": maybeHandler }` works; `events: null` means
 * no handlers, as before.
 */
function assertEmittableEventHandlers(
  events: object | null | undefined,
  modules: Readonly<Record<CrmModuleId, boolean>>,
  lifecycle: ResolvedLifecycle,
): void {
  if (events === undefined || events === null) return;
  if (typeof events !== "object") {
    throw new CrmConfigurationError("events must be an object of event handlers.");
  }
  for (const [event, handler] of Object.entries(events)) {
    if (handler === undefined) continue;
    if (!Object.hasOwn(CRM_EVENT_SOURCES, event)) {
      throw new CrmConfigurationError(
        `events["${event}"]: unknown event; no CRM endpoint emits it.`,
      );
    }
    if (typeof handler !== "function") {
      throw new CrmConfigurationError(`events["${event}"] must be a function.`);
    }
    const source = CRM_EVENT_SOURCES[event as keyof typeof CRM_EVENT_SOURCES];
    if (source === "lifecycle") {
      if (Object.keys(lifecycle.models).length === 0) {
        throw new CrmConfigurationError(
          `events["${event}"] is only emitted for records governed by a lifecycle model; lifecycle.models is empty.`,
        );
      }
      continue;
    }
    const required = "modules" in source ? source.modules : source;
    const disabled = required.filter((id) => !modules[id]);
    if (disabled.length > 0) {
      throw new CrmConfigurationError(
        `events["${event}"] requires the ${disabled.map((id) => `"${id}"`).join(" and ")} module${disabled.length > 1 ? "s" : ""}, which ${disabled.length > 1 ? "are" : "is"} disabled; the handler would never run.`,
      );
    }
    if ("stageOutcome" in source && !hasStageOutcome(lifecycle, source.stageOutcome)) {
      throw new CrmConfigurationError(
        `events["${event}"] is only emitted when a deal reaches a stage with outcome "${source.stageOutcome}", ` +
          `and no deal pipeline has one. Add { id, outcome: "${source.stageOutcome}" } to a pipeline, or remove the handler.`,
      );
    }
  }
}

/** Whether some deal pipeline has a stage with `outcome`. */
function hasStageOutcome(lifecycle: ResolvedLifecycle, outcome: StageOutcome): boolean {
  return lifecycle.pipelines.some((key) =>
    lifecycle.models[key]?.stages.some((stage) => stage.outcome === outcome),
  );
}

/**
 * Whether `event` can be emitted under the resolved configuration — the
 * same rules `crm()` applies to event handlers (`CRM_EVENT_SOURCES`). Used
 * to reject webhook subscriptions to events that can never fire.
 */
export function isEmittableCrmEvent(options: ResolvedCrmOptions, event: string): boolean {
  if (!Object.hasOwn(CRM_EVENT_SOURCES, event)) return false;
  const source = CRM_EVENT_SOURCES[event as keyof typeof CRM_EVENT_SOURCES];
  if (source === "lifecycle") return Object.keys(options.lifecycle.models).length > 0;
  const required = "modules" in source ? source.modules : source;
  if (required.some((id) => !options.modules[id])) return false;
  return !("stageOutcome" in source) || hasStageOutcome(options.lifecycle, source.stageOutcome);
}
