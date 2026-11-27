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

/** Page-size bounds of every CRM list endpoint. Out-of-range limits are rejected, not clamped. */
export const CRM_PAGINATION = { defaultLimit: 25, maxLimit: 100, maxCursorLength: 256 } as const;

/**
 * Page size. Accepts a number (`auth.api`, JSON) or a decimal string (HTTP
 * `GET` query values are strings). The input type stays `number | string`
 * so client inference is preserved (`z.coerce` would widen it to `unknown`).
 */
export const paginationLimitSchema = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d{1,4}$/, "Expected an integer")
      .transform(Number),
  ])
  .pipe(z.number().int().min(1).max(CRM_PAGINATION.maxLimit));

/**
 * Cursor pagination input shared by all list endpoints. Extend it with the
 * endpoint's explicit filters: `paginationSchema.extend({ stage: … })`.
 * The cursor is opaque; it is decoded (and rejected with `INVALID_CURSOR`) by
 * `findCrmPage` in `core/listing.ts`.
 */
export const paginationSchema = z.object({
  limit: paginationLimitSchema.optional(),
  cursor: z.string().min(1).max(CRM_PAGINATION.maxCursorLength).optional(),
});

export type CrmPaginationInput = z.input<typeof paginationSchema>;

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
