import { CRM_BASE_PATH } from "./constants";

/**
 * Endpoint conventions (see docs/api/api-design.md):
 *
 * - HTTP endpoints are created with `createAuthEndpoint(path, …)` under
 *   `/crm/<resource>/<action>`, e.g. `/crm/contact/get`. Better Auth's client
 *   maps that path to `authClient.crm.contact.get()`.
 * - Trusted, server-to-server operations (deal writes today; tracking and
 *   imports later) are path-less endpoints with `SERVER_ONLY_METADATA`
 *   (see core/compat.ts — `createAuthEndpoint.serverOnly` is missing in
 *   Better Auth 1.6.0): callable via `auth.api.*`, never exposed over HTTP.
 * - Endpoint keys (the property name on `auth.api`) are flat and global across
 *   all Better Auth plugins, so every key is prefixed: `crmGetContact`,
 *   `crmTrackActivity`, …
 *
 * Modules own their endpoints (`modules/<m>/endpoints.ts`); `plugin.ts`
 * registers them according to the configuration.
 */
export function crmPath<const P extends `/${string}`>(path: P): `${typeof CRM_BASE_PATH}${P}` {
  return `${CRM_BASE_PATH}${path}`;
}
