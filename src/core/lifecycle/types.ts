/**
 * Lifecycle configuration types and type-level inference helpers.
 *
 * Pure types — no runtime code, safe for the client entry.
 */

/** Optional semantic outcome of a stage (used by deals to derive `status`). */
export type StageOutcome = "won" | "lost";

/** Detailed form of a stage. A plain string is shorthand for `{ id }`. */
export interface StageDefinition<Id extends string = string> {
  /** Stable machine id persisted in the database. `[a-zA-Z0-9][a-zA-Z0-9_-]*`, max 64. */
  id: Id;
  /** Human label for UIs. Defaults to `id`. */
  label?: string;
  description?: string;
  /**
   * A final stage has no outgoing transitions unless `transitions` explicitly
   * lists some (which is a configuration error — pick one mechanism).
   */
  final?: boolean;
  /** Marks a stage as a won/lost outcome (deal `status` is derived from it). */
  outcome?: StageOutcome;
  /** Arbitrary, app-defined stage metadata (colors, SLA hints, …). Not persisted. */
  meta?: Readonly<Record<string, unknown>>;
}

export type StageInput = string | StageDefinition;

/** Ordered, non-empty stage list. Order is meaningful (see `compareStages`). */
export type StageList = readonly [StageInput, ...StageInput[]];

/** Entity kinds a lifecycle model can govern. */
export type LifecycleEntity = "contact" | "account" | "deal";

/**
 * Configuration of one lifecycle model (a named state machine).
 *
 * The model key decides what it governs:
 * - `contact` → `crmContact.lifecycleStage`
 * - `account` → `crmAccount.lifecycleStage`
 * - any other key → a **deal pipeline** (`crmDeal.pipeline` = the key)
 */
export interface LifecycleModelInput {
  stages: StageList;
  /** Stage for new records. Defaults to the first stage. */
  defaultStage?: string;
  /**
   * Optional allow-list of transitions. When omitted, any stage may move to
   * any other non-final stage. When present, **only** listed moves are allowed.
   */
  transitions?: { readonly [from: string]: readonly string[] };
  label?: string;
  description?: string;
  /** Reserved for future custom entities. Only `"deal"` is accepted for non-reserved keys. */
  entity?: "deal";
}

export type LifecycleModelsInput = { readonly [model: string]: LifecycleModelInput };

/** Model keys bound to contact/account. Every other key is a deal pipeline. */
export type ReservedLifecycleKey = "contact" | "account";

/** An object type with no known keys ("nothing configured"). */
export type EmptyObject = Record<never, never>;

// ---------------------------------------------------------------------------
// Inference helpers
// ---------------------------------------------------------------------------

/**
 * Normalizes an inferred models type. When `crm()` is called inside another
 * generic call (e.g. `betterAuth({ plugins: [crm()] })`) without lifecycle
 * models, TypeScript can fall back to the *constraint*
 * (`LifecycleModelsInput`, a string index signature) instead of the `{}`
 * default. A string index signature never comes from a literal config, so it
 * is treated as "no models configured".
 */
export type KnownModels<M> = string extends keyof M ? EmptyObject : M;

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------

/** Id of a stage input: the string itself, or `.id`. */
export type StageIdOf<S> = S extends string
  ? S
  : S extends { id: infer I extends string }
    ? I
    : never;

/** Union of stage ids of model `K` in models `M`. */
export type StageOf<M, K extends keyof M> = M[K] extends { stages: infer S extends StageList }
  ? StageIdOf<S[number]>
  : never;

/** Stage ids per model: `{ deal: "discovery" | "won"; contact: "lead" | … }`. */
export type StagesByModel<M> = { [K in keyof M]: StageOf<M, K> };

/** Keys of `M` that are deal pipelines. */
export type PipelineOf<M> = Exclude<keyof M & string, ReservedLifecycleKey>;

/** Stage ids of the contact lifecycle, or `never` when not configured. */
export type ContactStageOf<M> = "contact" extends keyof M ? StageOf<M, "contact"> : never;

/** Stage ids of the account lifecycle, or `never` when not configured. */
export type AccountStageOf<M> = "account" extends keyof M ? StageOf<M, "account"> : never;

/** Union of stages across every deal pipeline. */
export type DealStageOf<M> = { [P in PipelineOf<M>]: StageOf<M, P> }[PipelineOf<M>];

/** `{ pipeline, stage }` pairs, correlated per pipeline. */
export type PipelineStagePair<M> = {
  [P in PipelineOf<M>]: { pipeline: P; stage: StageOf<M, P> };
}[PipelineOf<M>];

/** Targets reachable from `From` in model `K` (type-level mirror of `getAllowedTransitions`). */
export type AllowedTransitionOf<M, K extends keyof M, From extends StageOf<M, K>> = M[K] extends {
  transitions: infer T;
}
  ? From extends keyof T
    ? T[From] extends readonly (infer To)[]
      ? To & StageOf<M, K>
      : never
    : never
  : Exclude<StageOf<M, K>, From>;

/**
 * Type-level validation intersected with the inferred models. Catches:
 * - `defaultStage` not in `stages`
 * - unknown `from` keys and unknown targets in `transitions`
 * - `entity` set on a reserved key
 *
 * Applied with `NoInfer` so it never participates in inferring `M`.
 */
export type ValidateLifecycleModels<M> = {
  [K in keyof M]: {
    defaultStage?: StageOf<M, K>;
    transitions?: M[K] extends { transitions: infer T }
      ? { [F in keyof T]: F extends StageOf<M, K> ? readonly StageOf<M, K>[] : never }
      : unknown;
    entity?: K extends ReservedLifecycleKey ? never : "deal";
  };
};

/** Standard union → intersection helper (used to detect single-member unions). */
export type UnionToIntersectionHelper<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;
