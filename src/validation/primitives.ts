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

/** Phone number of a CRM record (contact, company): digits, spaces and `+ ( ) . -`. */
export const phoneSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^\+?[0-9 ().-]+$/, "Invalid phone number");

/** `Date` (server calls) or an ISO 8601 date-time string (HTTP query values). */
export const dateInputSchema = z.union([
  z.date(),
  z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
]);

/**
 * Dates the CRM stores from caller input must lie in this range (inclusive),
 * so every supported database can store them. Better Auth creates `date`
 * fields as `timestamp(3)` on MySQL, which holds only
 * 1970-01-01T00:00:01.000Z … 2038-01-19T03:14:07.999Z in the session time
 * zone; outside it MySQL rejects the write with a database error (a 500).
 * `mysql2` sends dates in the Node process's local time by default, which
 * shifts that window by up to ±14 hours, so the range keeps a day of margin
 * at each end. Checking here returns a 400 on every adapter instead (ADR 0004:
 * invariants the adapter cannot express are enforced in the validation
 * layer). Filters are not limited: comparisons work with any date.
 */
export const CRM_STORED_DATE_RANGE = {
  min: new Date("1970-01-02T00:00:00.000Z"),
  max: new Date("2038-01-18T00:00:00.000Z"),
} as const;

/** Restricts a date schema to `CRM_STORED_DATE_RANGE`. The inferred types are unchanged. */
export function storedDate<S extends z.ZodType<Date>>(schema: S): S {
  return schema.refine(
    (date) =>
      date.getTime() >= CRM_STORED_DATE_RANGE.min.getTime() &&
      date.getTime() <= CRM_STORED_DATE_RANGE.max.getTime(),
    {
      message: `Date must be between ${CRM_STORED_DATE_RANGE.min.toISOString()} and ${CRM_STORED_DATE_RANGE.max.toISOString()}`,
    },
  );
}

/** `dateInputSchema` for values that are stored (not filters). */
export const storedDateInputSchema = storedDate(dateInputSchema);

/** Arbitrary JSON object, e.g. activity properties. */
export const jsonObjectSchema = z.record(z.string(), z.unknown());

/**
 * Page-size bounds of every CRM list endpoint. Out-of-range limits are
 * rejected, not clamped. A cursor carries the last row's sort value, so its
 * length bound fits the longest tag slug (a 64-character name can expand to
 * about 2 KB under NFKC).
 */
export const CRM_PAGINATION = { defaultLimit: 25, maxLimit: 100, maxCursorLength: 4096 } as const;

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
