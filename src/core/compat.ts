import type { DBFieldAttribute } from "better-auth/db";

/**
 * The entire Better Auth multi-version compatibility layer.
 * See docs/architecture/better-auth-compatibility.md and ADR 0013.
 *
 * Keep this file tiny. Every entry documents the version difference it covers.
 */

/**
 * Table-level (compound) index.
 *
 * - Better Auth ≥ 1.7: `BetterAuthPluginDBSchema[table].indexes` exists with
 *   exactly this shape (`DBTableIndex`) and migrations create the index.
 * - Better Auth 1.6.x: the property does not exist in the type and is ignored
 *   at runtime — compound uniqueness is NOT enforced by the database.
 *
 * We declare our own structurally identical type so the code compiles against
 * both. Services must not rely on compound unique indexes for correctness.
 */
export interface CrmTableIndex {
  fields: readonly [string, ...string[]];
  name?: string;
  unique?: boolean;
}

export interface CrmTableSchema {
  fields: Record<string, DBFieldAttribute>;
  indexes?: readonly CrmTableIndex[];
  modelName?: string;
  disableMigration?: boolean;
}

/** Assignable to `BetterAuthPluginDBSchema` in every supported version. */
export type CrmSchema = Record<string, CrmTableSchema>;

/**
 * Metadata that keeps an endpoint off the HTTP router.
 *
 * `createAuthEndpoint.serverOnly(options, handler)` exists from 1.6.35 but not
 * in 1.6.0. Its implementation is exactly "path-less endpoint + this
 * metadata", and the path-less `createAuthEndpoint(options, handler)` overload
 * exists in every supported version — so server-only endpoints are written as
 * `createAuthEndpoint({ ...options, metadata: SERVER_ONLY_METADATA }, handler)`.
 * `SERVER_ONLY` is marked deprecated in better-call ≥ 1.4 typings but is still
 * what `serverOnly` sets; it is defense in depth on top of having no path.
 */
export const SERVER_ONLY_METADATA = { SERVER_ONLY: true } as const;
