import type { Session, User } from "better-auth/types";
import type { CrmOrganizationMember } from "../permissions/authorize";

/**
 * CRM scope: the isolation boundary CRM records belong to.
 * See docs/architecture/multi-tenancy.md and ADR 0019.
 *
 * A scope is an **opaque string** stored as `scopeId` on every CRM-owned
 * record. The plugin owns no workspace/tenant table: the application decides
 * what a scope is (a workspace, a SaaS tenant, an agency client, a team, a
 * Better Auth organization, …) and resolves it **server-side** for every
 * request. Every read, write, list and relationship check is constrained to
 * the resolved scope.
 *
 * - **Single-scope mode** (default, no `scope` option): every record lives in
 *   `CRM_DEFAULT_SCOPE_ID`. Suitable for an application with one CRM.
 * - **Resolved mode** (`scope.resolve`): the resolver returns the scope of the
 *   request, or `null` to deny. It never receives the request body or query,
 *   so client input cannot select a scope unless the resolver itself reads a
 *   header and verifies it.
 */

type Awaitable<T> = T | Promise<T>;

/** Scope id used by every record in single-scope mode. */
export const CRM_DEFAULT_SCOPE_ID = "default";

export interface CrmScopeResolveContext {
  /** The caller's Better Auth session. Scopes are only resolved for authenticated requests. */
  session: { user: User; session: Session };
  /** Request headers, when the endpoint was called over HTTP or with `headers`. */
  headers: Headers | undefined;
  /**
   * The caller's membership in an organization, read from Better Auth's
   * `organization` plugin. `null` when not a member or the plugin is absent.
   */
  getOrganizationMember: (organizationId: string) => Promise<CrmOrganizationMember | null>;
}

export interface CrmScopeOptions {
  /**
   * Returns the CRM scope of an authenticated request. Return `null` /
   * `undefined` (or an empty string) to deny the request with
   * `403 SCOPE_NOT_RESOLVED`.
   *
   * If the scope is selected by the client (for example an `x-crm-scope`
   * header), the resolver **must** verify that the caller may use it.
   */
  resolve: (context: CrmScopeResolveContext) => Awaitable<string | null | undefined>;
}

/** Normalized scope configuration. */
export interface ResolvedCrmScope {
  /** `single`: every record is in `CRM_DEFAULT_SCOPE_ID`. `resolved`: per request. */
  mode: "single" | "resolved";
  resolve: CrmScopeOptions["resolve"];
}

export function resolveScopeOptions(scope: CrmScopeOptions | undefined): ResolvedCrmScope {
  if (!scope) return { mode: "single", resolve: () => CRM_DEFAULT_SCOPE_ID };
  return { mode: "resolved", resolve: scope.resolve };
}

/** Max length of a scope id; matches `idSchema`. */
const MAX_SCOPE_ID_LENGTH = 255;

/** A usable scope id: a non-empty string within the id length limit. */
export function isValidScopeId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_SCOPE_ID_LENGTH;
}

/**
 * Optional Better Auth `organization` integration: the scope of a request is
 * the session's **active organization**, and only while the caller is still a
 * member of it. Without an active organization (or membership), the request
 * is denied.
 *
 * ```ts
 * crm({ scope: crmOrganizationScope() })
 * ```
 *
 * This is one possible scope source, not the CRM's tenant model: CRM records
 * still store the organization id only as an opaque `scopeId`.
 */
export function crmOrganizationScope(): CrmScopeOptions {
  return {
    async resolve({ session, getOrganizationMember }) {
      const active = (session.session as { activeOrganizationId?: unknown }).activeOrganizationId;
      if (typeof active !== "string" || active.length === 0) return null;
      const member = await getOrganizationMember(active);
      return member ? active : null;
    },
  };
}
