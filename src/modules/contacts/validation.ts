import * as z from "zod";
import type { LifecycleStages } from "../../core/options";
import { idSchema, lifecycleStageSchema } from "../../validation/primitives";

/**
 * Input schemas for contact endpoints.
 *
 * Status: reference definitions for the first endpoint implementation.
 * Not yet wired to any endpoint.
 */
export const getContactInputSchema = z.object({
  userId: idSchema,
});

export function updateContactInputSchema(stages: LifecycleStages) {
  return z.object({
    userId: idSchema,
    lifecycleStage: lifecycleStageSchema(stages).optional(),
  });
}
