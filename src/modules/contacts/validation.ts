import * as z from "zod";
import type { ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { stageSchema } from "../../core/lifecycle/validation";
import { idSchema } from "../../validation/primitives";

/**
 * Input schemas for contact endpoints.
 *
 * Status: reference definitions for the first contact endpoint. Not yet wired.
 */
export const getContactInputSchema = z.object({
  userId: idSchema,
});

export function updateContactInputSchema(lifecycle: ResolvedLifecycleModel | undefined) {
  return z.object({
    userId: idSchema,
    ...(lifecycle ? { lifecycleStage: stageSchema(lifecycle).optional() } : {}),
  });
}
