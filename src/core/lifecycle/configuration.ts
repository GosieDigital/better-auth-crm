import { CrmConfigurationError } from "../errors";
import type {
  LifecycleEntity,
  LifecycleModelInput,
  LifecycleModelsInput,
  StageInput,
  StageOutcome,
} from "./types";

/**
 * Runtime normalization of lifecycle configuration.
 *
 * Lifecycle *definitions* live only in configuration — they are never written
 * to the database. Records persist only the stage id (and, for deals, the
 * pipeline key). See docs/architecture/lifecycle.md.
 */

export interface ResolvedStage {
  id: string;
  label: string;
  description: string | undefined;
  /** Zero-based position in the configured order. */
  order: number;
  final: boolean;
  outcome: StageOutcome | undefined;
  meta: Readonly<Record<string, unknown>>;
}

export interface ResolvedLifecycleModel {
  key: string;
  entity: LifecycleEntity;
  label: string;
  description: string | undefined;
  stages: readonly ResolvedStage[];
  stageIds: readonly [string, ...string[]];
  defaultStage: string;
  /** `null` = unrestricted (any → any non-final). */
  transitions: ReadonlyMap<string, ReadonlySet<string>> | null;
}

export interface ResolvedLifecycle {
  models: Readonly<Record<string, ResolvedLifecycleModel>>;
  /** Deal pipeline keys in configuration order. The first is the default pipeline. */
  pipelines: readonly string[];
}

const STAGE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const RESERVED: Record<string, LifecycleEntity> = { contact: "contact", company: "company" };

function fail(model: string, message: string): never {
  throw new CrmConfigurationError(`lifecycle.models.${model}: ${message}`);
}

function normalizeStage(model: string, input: StageInput, order: number): ResolvedStage {
  const def = typeof input === "string" ? { id: input } : input;
  if (!STAGE_ID_PATTERN.test(def.id)) {
    fail(model, `invalid stage id "${def.id}" (expected [a-zA-Z0-9][a-zA-Z0-9_-]*, max 64 chars).`);
  }
  return {
    id: def.id,
    label: def.label ?? def.id,
    description: def.description,
    order,
    final: def.final ?? false,
    outcome: def.outcome,
    meta: def.meta ?? {},
  };
}

export function resolveLifecycleModel(
  key: string,
  input: LifecycleModelInput,
): ResolvedLifecycleModel {
  const reservedEntity = RESERVED[key];
  if (reservedEntity && input.entity !== undefined) {
    fail(key, `"entity" cannot be set on the reserved "${key}" model.`);
  }
  if (!reservedEntity && input.entity !== undefined && input.entity !== "deal") {
    fail(key, `unsupported entity "${String(input.entity)}". Only "deal" is supported.`);
  }
  if (!Array.isArray(input.stages) || input.stages.length === 0) {
    fail(key, "stages must contain at least one stage.");
  }

  const stages = input.stages.map((stage, index) => normalizeStage(key, stage, index));
  const ids = stages.map((stage) => stage.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) fail(key, `duplicate stage "${duplicate}".`);
  const known = new Set(ids);

  const defaultStage = input.defaultStage ?? (ids[0] as string);
  if (!known.has(defaultStage)) {
    fail(key, `defaultStage "${defaultStage}" is not one of: ${ids.join(", ")}.`);
  }

  let transitions: Map<string, Set<string>> | null = null;
  if (input.transitions) {
    transitions = new Map();
    for (const [from, targets] of Object.entries(input.transitions)) {
      if (!known.has(from)) fail(key, `transitions references unknown stage "${from}".`);
      for (const to of targets) {
        if (!known.has(to)) fail(key, `transition "${from}" → "${to}" targets an unknown stage.`);
        if (to === from) fail(key, `transition "${from}" → "${to}" is a self-transition.`);
      }
      if (targets.length > 0 && stages.find((s) => s.id === from)?.final) {
        fail(key, `stage "${from}" is final but has outgoing transitions.`);
      }
      transitions.set(from, new Set(targets));
    }
  }

  return {
    key,
    entity: reservedEntity ?? "deal",
    label: input.label ?? key,
    description: input.description,
    stages,
    stageIds: ids as [string, ...string[]],
    defaultStage,
    transitions,
  };
}

export function resolveLifecycle(models: LifecycleModelsInput | undefined): ResolvedLifecycle {
  const resolved: Record<string, ResolvedLifecycleModel> = {};
  const pipelines: string[] = [];
  for (const [key, input] of Object.entries(models ?? {})) {
    const model = resolveLifecycleModel(key, input);
    resolved[key] = model;
    if (model.entity === "deal") pipelines.push(key);
  }
  return { models: resolved, pipelines };
}

/** Negative when `a` comes before `b` in the model's configured order. */
export function compareStages(model: ResolvedLifecycleModel, a: string, b: string): number {
  const order = (id: string) => model.stages.find((stage) => stage.id === id)?.order ?? -1;
  return order(a) - order(b);
}

export function getStage(model: ResolvedLifecycleModel, id: string): ResolvedStage | undefined {
  return model.stages.find((stage) => stage.id === id);
}
