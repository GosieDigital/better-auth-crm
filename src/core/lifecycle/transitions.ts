import { getStage, type ResolvedLifecycleModel } from "./configuration";

/**
 * Centralized transition rules. Pure and synchronous: every write path
 * (endpoints, future imports, hooks) must call `checkTransition` and nothing
 * else decides whether a stage change is allowed.
 *
 * Rules, in order:
 * 1. Both stages must exist in the model.
 * 2. Moving to the current stage is reported as `same_stage` (callers treat it as a no-op).
 * 3. A `final` stage has no outgoing transitions.
 * 4. With a `transitions` allow-list, only listed moves are allowed; stages
 *    without an entry have no outgoing moves.
 * 5. Without an allow-list, every other move is allowed.
 *
 * Initial placement (creating a record directly in a stage) is not a
 * transition and is governed only by rule 1.
 */
export type TransitionCheck =
  | { allowed: true }
  | {
      allowed: false;
      reason: "unknown_stage" | "same_stage" | "final_stage" | "not_allowed";
    };

export function checkTransition(
  model: ResolvedLifecycleModel,
  from: string,
  to: string,
): TransitionCheck {
  const source = getStage(model, from);
  if (!source || !getStage(model, to)) return { allowed: false, reason: "unknown_stage" };
  if (from === to) return { allowed: false, reason: "same_stage" };
  if (source.final) return { allowed: false, reason: "final_stage" };
  if (model.transitions && !model.transitions.get(from)?.has(to)) {
    return { allowed: false, reason: "not_allowed" };
  }
  return { allowed: true };
}

/** Stages reachable from `from`, in configured order. */
export function getAllowedTransitions(model: ResolvedLifecycleModel, from: string): string[] {
  return model.stageIds.filter((to) => checkTransition(model, from, to).allowed);
}
