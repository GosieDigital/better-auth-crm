import * as z from "zod";

/**
 * Shared Zod schemas for endpoint input validation.
 *
 * Better Auth endpoints (`createAuthEndpoint`) accept Standard Schema
 * validators for `body` / `query`; Zod is what Better Auth itself uses.
 * Module-specific schemas live in `src/modules/<module>/validation.ts`.
 */

/** Better Auth ids are opaque strings; their format depends on `advanced.database.generateId`. */
export const idSchema = z.string().min(1).max(255);

/** Arbitrary JSON object, e.g. activity properties. */
export const jsonObjectSchema = z.record(z.string(), z.unknown());

/** Cursor pagination input shared by all list endpoints. */
export const paginationSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).optional(),
});

/**
 * Identifies the subject of a CRM operation by its **Better Auth** identity.
 * Exactly one of `userId` (→ contact) or `organizationId` (→ account).
 *
 * Public APIs address subjects this way so callers never need to know CRM
 * row ids for the common case.
 */
export const crmSubjectSchema = z
  .object({
    userId: idSchema.optional(),
    organizationId: idSchema.optional(),
  })
  .refine((value) => (value.userId === undefined) !== (value.organizationId === undefined), {
    message: "Exactly one of userId or organizationId must be provided",
  });

export type CrmSubjectInput = z.infer<typeof crmSubjectSchema>;

/** Factory for a lifecycle-stage validator bound to the configured stages. */
export function lifecycleStageSchema(stages: readonly [string, ...string[]]) {
  return z.enum(stages);
}
