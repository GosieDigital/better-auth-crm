import * as z from "zod";
import type { ResolvedLifecycleModel } from "./configuration";

/**
 * Zod schema accepting exactly the stage ids of one lifecycle model.
 * The static type is the caller's responsibility (see the deal endpoints);
 * this function only knows the runtime list.
 */
export function stageSchema(model: ResolvedLifecycleModel) {
  return z.enum(model.stageIds);
}
