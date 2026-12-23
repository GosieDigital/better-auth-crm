/**
 * Top-level arrays in `json` fields.
 *
 * Before Better Auth 1.7.23 the Kysely adapter hands such an array to the
 * PostgreSQL driver as it is, and `pg` writes arrays as PostgreSQL arrays
 * (`{"a","b"}`): "invalid input syntax for type json". An object is
 * serialized with `JSON.stringify` by every adapter and driver, which calls
 * `toJSON`, so the array travels inside one. The stored value is the same
 * JSON array on every version; it is never a pre-encoded string, which
 * adapters with their own JSON columns (Drizzle) would encode twice.
 */
class JsonArray {
  readonly #value: readonly unknown[];
  constructor(value: readonly unknown[]) {
    this.#value = value;
  }
  toJSON(): readonly unknown[] {
    return this.#value;
  }
}

/**
 * `transform` for `json` fields that hold an array. Reading changes nothing
 * that comes from a database; only an adapter that answers with the very
 * object it was given (a third-party one may) gets its array back.
 */
export const jsonArrayTransform = {
  input: (value: unknown) => (Array.isArray(value) ? new JsonArray(value) : value) as never,
  output: (value: unknown) => (value instanceof JsonArray ? value.toJSON() : value) as never,
};
