import { CRM_BASE_PATH } from "./constants";

/**
 * Endpoint conventions (see docs/api/api-design.md):
 *
 * - HTTP endpoints are created with `createAuthEndpoint(path, …)` under
 *   `/crm/<resource>/<action>`, e.g. `/crm/contact/get`. Better Auth's client
 *   maps that path to `authClient.crm.contact.get()`.
 * - Trusted, server-to-server operations (tracking from a backend job, bulk
 *   imports) are created with `createAuthEndpoint.serverOnly(…)`: they are
 *   callable via `auth.api.*` but never exposed over HTTP.
 * - Endpoint keys (the property name on `auth.api`) are flat and global across
 *   all Better Auth plugins, so every key is prefixed: `crmGetContact`,
 *   `crmTrackActivity`, …
 *
 * No endpoints exist yet; modules will contribute them through
 * `CrmModuleDefinition` in the next implementation step.
 */
export function crmPath<const P extends `/${string}`>(path: P): `${typeof CRM_BASE_PATH}${P}` {
  return `${CRM_BASE_PATH}${path}`;
}
