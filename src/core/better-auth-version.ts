import { CrmConfigurationError } from "./errors";

/**
 * Lowest Better Auth version the plugin starts on (the peer range's floor).
 *
 * Versions before it have published security advisories of their own
 * (docs/architecture/better-auth-compatibility.md).
 */
export const CRM_MIN_BETTER_AUTH_VERSION = "1.7.16";

/** Fixed message: names no ids, no configuration values, nothing of the database. */
export const CRM_BETTER_AUTH_VERSION_ERROR =
  "crm(): this version of the CRM requires Better Auth 1.7.16 or later; refusing to start. " +
  "Upgrade better-auth (docs/architecture/better-auth-compatibility.md).";

const FLOOR = [1, 7, 16] as const;

/**
 * Whether `version` is at least {@link CRM_MIN_BETTER_AUTH_VERSION}, by
 * semver precedence: a prerelease of a later version passes (`1.8.0-beta.11`,
 * which the peer range admits), a prerelease of 1.7.16 itself does not.
 * Anything unparseable fails.
 */
export function isSupportedBetterAuthVersion(version: unknown): boolean {
  if (typeof version !== "string") return false;
  const match = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return false;
  const actual = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    const a = actual[i] as number;
    const f = FLOOR[i] as number;
    if (a !== f) return a > f;
  }
  return match[4] === undefined;
}

/**
 * Refuses to start on a Better Auth older than 1.7.16.
 *
 * `version` is the Better Auth context's `version` (`AuthContext.version`,
 * set by Better Auth from `@better-auth/core`'s version constant; present
 * since 1.6.0). `better-auth` does not export its `package.json`, so
 * the version is compared directly. A missing or unparseable version
 * fails closed.
 */
export function assertSupportedBetterAuthVersion(version: unknown): void {
  if (!isSupportedBetterAuthVersion(version)) {
    throw new CrmConfigurationError(CRM_BETTER_AUTH_VERSION_ERROR);
  }
}
