import type { DBAdapter, Session, User } from "better-auth/types";
import type { CrmOrganizationMember } from "../permissions/authorize";
import { CrmConfigurationError } from "./errors";

/**
 * CRM scope: the isolation boundary CRM records belong to.
 * See docs/architecture/multi-tenancy.md and ADR 0019.
 *
 * Three ways to run the CRM, chosen with the `scope` option:
 *
 * | `scope`                   | Mode                                   | Needs organizations? |
 * | ------------------------- | -------------------------------------- | -------------------- |
 * | omitted                   | **single-tenant**: one shared CRM      | no                   |
 * | `{ resolve }`             | **multi-tenant**, your own tenancy     | no                   |
 * | `crmOrganizationScope()`  | multi-tenant via Better Auth orgs      | yes (that plugin)    |
 *
 * Single-tenant mode is **not** an isolation mechanism: every authorized
 * caller works in the same data. In a multi-tenant application, omitting
 * `scope` would put all tenants in one CRM; configure a resolver instead.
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

/**
 * Kind of Better Auth user reference a CRM write is about to store:
 * - `owner`: an operator assignment (`ownerUserId` of contacts, companies,
 *   deals and activity records);
 * - `linkedUser`: a contact's identity link (`linkedUserId`).
 *
 * Attribution written by the plugin itself (`actorUserId` of timeline
 * entries, `authorUserId` of notes) is never checked: it always records the
 * authenticated caller.
 */
export type CrmUserReferenceKind = "owner" | "linkedUser";

export interface CrmScopeUserContext {
  /** The Better Auth user the write would reference. Known to exist. */
  userId: string;
  /** The server-resolved scope of the write. */
  scopeId: string;
  /** Which reference is being written. */
  reference: CrmUserReferenceKind;
  /**
   * Database adapter of the write — inside the write's transaction when the
   * check is repeated there. Read Better Auth models through it (e.g.
   * `member`) so the re-check sees removals committed before it runs. It does
   * not lock the rows it reads: except on SQLite, a removal committing after
   * the re-check is not excluded (ADR 0026).
   */
  adapter: Pick<DBAdapter, "findOne" | "findMany" | "count">;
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
  /**
   * Better Auth plugin ids the resolver depends on. `crm()` fails at
   * initialization (`CrmConfigurationError`) if one is missing, instead of
   * silently denying every request. `crmOrganizationScope()` sets
   * `["organization"]`; custom resolvers usually need none.
   */
  requiresPlugins?: readonly string[];
  /**
   * Whether a Better Auth user belongs to a scope — asked before a CRM write
   * stores that user as an owner or a contact's linked user (and again inside
   * the write's transaction). Return exactly `true` to allow; anything else
   * rejects the write with `400 INVALID_REFERENCE`, the same answer as for a
   * user that does not exist. A thrown error fails the request.
   *
   * **Fail-closed default:** without it, a resolved scope admits only the
   * calling user (whom `resolve` placed in the scope); assigning or linking
   * any other user is rejected. Implement it with the same membership data
   * `resolve` uses. `crmOrganizationScope()` implements it with Better Auth's
   * organization `member` records.
   */
  isUserInScope?: (context: CrmScopeUserContext) => Awaitable<boolean>;
}

/** Normalized scope configuration. */
export interface ResolvedCrmScope {
  /** `single`: every record is in `CRM_DEFAULT_SCOPE_ID`. `resolved`: per request. */
  mode: "single" | "resolved";
  resolve: CrmScopeOptions["resolve"];
  requiresPlugins: readonly string[];
  /** Scope membership of a user; absent → only the caller is in the scope. Unused in single mode. */
  isUserInScope: CrmScopeOptions["isUserInScope"];
}

export function resolveScopeOptions(scope: CrmScopeOptions | undefined): ResolvedCrmScope {
  if (!scope) {
    return {
      mode: "single",
      resolve: () => CRM_DEFAULT_SCOPE_ID,
      requiresPlugins: [],
      isUserInScope: undefined,
    };
  }
  if (typeof scope.resolve !== "function") {
    throw new CrmConfigurationError("crm(): `scope.resolve` must be a function.");
  }
  if (scope.isUserInScope !== undefined && typeof scope.isUserInScope !== "function") {
    throw new CrmConfigurationError("crm(): `scope.isUserInScope` must be a function.");
  }
  return {
    mode: "resolved",
    resolve: scope.resolve,
    requiresPlugins: scope.requiresPlugins ?? [],
    isUserInScope: scope.isUserInScope,
  };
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
 * is denied. Requires the `organization` plugin (checked at initialization).
 * The active organization is set server-side by that plugin; this resolver
 * never reads a client-supplied organization id.
 *
 * ```ts
 * crm({ scope: crmOrganizationScope() })
 * ```
 *
 * Owners and linked users must be **members** of the organization
 * (`isUserInScope` reads Better Auth's `member` records for the target user
 * and the scope's organization), so CRM records never reference users of
 * other organizations.
 *
 * This is one possible scope source, not the CRM's tenant model: CRM records
 * still store the organization id only as an opaque `scopeId`.
 */
export function crmOrganizationScope(): CrmScopeOptions {
  return {
    requiresPlugins: ["organization"],
    async resolve({ session, getOrganizationMember }) {
      const active = (session.session as { activeOrganizationId?: unknown }).activeOrganizationId;
      if (typeof active !== "string" || active.length === 0) return null;
      const member = await getOrganizationMember(active);
      return member ? active : null;
    },
    // The target's own membership row, read like Better Auth's organization
    // plugin reads it — never inferred from the caller's membership.
    async isUserInScope({ userId, scopeId, adapter }) {
      const member = await adapter.findOne<{ userId: string; organizationId: string }>({
        model: "member",
        where: [
          { field: "userId", value: userId },
          { field: "organizationId", value: scopeId },
        ],
      });
      return member !== null && member.userId === userId && member.organizationId === scopeId;
    },
  };
}
