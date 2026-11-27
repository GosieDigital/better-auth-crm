import { APIError } from "better-auth/api";
import type { DBAdapter, Session, User, Where } from "better-auth/types";
import type { CrmActivityRecord } from "../modules/activities/types";
import type { CrmCompanyBase } from "../modules/companies/types";
import type { CrmContactBase } from "../modules/contacts/types";
import type { CrmDealBase } from "../modules/deals/types";
import type { CrmTag } from "../modules/tags/types";
import {
  type CrmAuthorizeContext,
  type CrmEntityType,
  type CrmOrganizationMember,
  isCrmAuthorized,
} from "../permissions/authorize";
import type { CrmAction } from "../permissions/statements";
import { CRM_ERROR_CODES, type CrmRawError } from "./errors";
import { type CrmPage, crmListWhere, findCrmPage } from "./listing";
import type { CrmModuleId } from "./module";
import type { ResolvedCrmOptions } from "./options";
import { CRM_MODELS } from "./schema";
import { CRM_DEFAULT_SCOPE_ID, isValidScopeId } from "./scope";

/**
 * Scoped access to CRM records — the single place where endpoints combine
 * "who is calling", "which CRM scope is the request in" and the `authorize`
 * policy. See docs/architecture/crm-api-foundation.md and ADR 0019.
 *
 * Rules encoded here:
 * - The caller is explicit: `trusted` (server-only endpoints, no policy) or
 *   `session` (HTTP endpoints, policy always consulted).
 * - Every access carries one **scope**, resolved server-side (session) or
 *   validated (trusted). Every record lookup adds `scopeId = scope` to its
 *   `where`, so records of other scopes are never loaded.
 * - Authentication identity is not CRM identity: no lookup derives a scope
 *   or an authorization decision from a Better Auth user or organization id
 *   in the input.
 * - Id-addressed records that are missing, in another scope *or* denied
 *   produce the same `<ENTITY>_NOT_FOUND` error, so ids cannot be probed.
 * - Collection and create actions are authorized against the scope **before**
 *   any database read (`FORBIDDEN`).
 */

type SessionPair = { user: User; session: Session };

export type CrmCaller = { kind: "trusted" } | { kind: "session"; session: SessionPair };

export interface CrmAccess {
  adapter: DBAdapter;
  options: ResolvedCrmOptions;
  caller: CrmCaller;
  /** CRM scope every read and write of this access is constrained to. */
  scopeId: string;
  /** Cached `member` lookups of the caller (always `null` for trusted callers). */
  getOrganizationMember: (organizationId: string) => Promise<CrmOrganizationMember | null>;
}

/** The parts of a Better Auth endpoint context the access layer reads. */
export interface CrmEndpointContextLike {
  headers?: Headers | undefined;
  context: {
    adapter: DBAdapter;
    session?: SessionPair | null;
    hasPlugin: (pluginId: string) => boolean;
  };
}

function memberLookup(ctx: CrmEndpointContextLike, userId: string | null) {
  const cache = new Map<string, Promise<CrmOrganizationMember | null>>();
  const hasOrganizationPlugin = ctx.context.hasPlugin("organization");
  return (organizationId: string): Promise<CrmOrganizationMember | null> => {
    if (!hasOrganizationPlugin || userId === null) return Promise.resolve(null);
    let pending = cache.get(organizationId);
    if (!pending) {
      // Same lookup Better Auth's `requireOrgRole` middleware performs.
      pending = ctx.context.adapter.findOne<CrmOrganizationMember>({
        model: "member",
        where: [
          { field: "userId", value: userId },
          { field: "organizationId", value: organizationId },
        ],
      });
      cache.set(organizationId, pending);
    }
    return pending;
  };
}

/**
 * Access for **HTTP** endpoints (`use: [sessionMiddleware]`). Throws
 * `UNAUTHORIZED` if no session is present — defense in depth should an
 * endpoint forget the middleware — and `FORBIDDEN` / `SCOPE_NOT_RESOLVED`
 * if the configured scope resolver returns no scope.
 */
export async function crmSessionAccess(
  ctx: CrmEndpointContextLike,
  options: ResolvedCrmOptions,
): Promise<CrmAccess> {
  const session = ctx.context.session;
  if (!session?.user?.id) throw APIError.from("UNAUTHORIZED", CRM_ERROR_CODES.UNAUTHORIZED);
  const getOrganizationMember = memberLookup(ctx, session.user.id);
  const scopeId = await options.scope.resolve({
    session,
    headers: ctx.headers,
    getOrganizationMember,
  });
  if (!isValidScopeId(scopeId)) {
    throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.SCOPE_NOT_RESOLVED);
  }
  return {
    adapter: ctx.context.adapter,
    options,
    caller: { kind: "session", session },
    scopeId,
    getOrganizationMember,
  };
}

/**
 * Access for **server-only** endpoints (`SERVER_ONLY_METADATA`, no HTTP
 * route). The policy is not consulted; record lookups are still scoped.
 *
 * The scope is explicit input from trusted code: optional in single-scope
 * mode (it must then be `CRM_DEFAULT_SCOPE_ID`), required when a scope
 * resolver is configured. Otherwise `BAD_REQUEST` / `INVALID_SCOPE`.
 */
export function crmTrustedAccess(
  ctx: CrmEndpointContextLike,
  options: ResolvedCrmOptions,
  scopeId: string | undefined,
): CrmAccess {
  const scope =
    options.scope.mode === "single" ? (scopeId ?? CRM_DEFAULT_SCOPE_ID) : (scopeId ?? null);
  const allowed =
    isValidScopeId(scope) && (options.scope.mode === "resolved" || scope === CRM_DEFAULT_SCOPE_ID);
  if (!allowed) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_SCOPE);
  return {
    adapter: ctx.context.adapter,
    options,
    caller: { kind: "trusted" },
    scopeId: scope,
    getOrganizationMember: memberLookup(ctx, null),
  };
}

/** Records loaded by the access layer, keyed by entity type. */
export interface CrmEntityRecords {
  contact: CrmContactBase;
  company: CrmCompanyBase;
  deal: CrmDealBase & { pipeline: string; stage: string };
  activity: CrmActivityRecord;
  tag: CrmTag;
}

const ENTITY: {
  [T in CrmEntityType]: { model: string; module: CrmModuleId; notFound: CrmRawError };
} = {
  contact: {
    model: CRM_MODELS.contact,
    module: "contacts",
    notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
  },
  company: {
    model: CRM_MODELS.company,
    module: "companies",
    notFound: CRM_ERROR_CODES.COMPANY_NOT_FOUND,
  },
  deal: { model: CRM_MODELS.deal, module: "deals", notFound: CRM_ERROR_CODES.DEAL_NOT_FOUND },
  activity: {
    model: CRM_MODELS.activityRecord,
    module: "activities",
    notFound: CRM_ERROR_CODES.ACTIVITY_NOT_FOUND,
  },
  tag: { model: CRM_MODELS.tag, module: "tags", notFound: CRM_ERROR_CODES.TAG_NOT_FOUND },
};

type ActionTarget = Pick<CrmAuthorizeContext, "action" | "entity" | "targetUserId">;

async function isAllowed(access: CrmAccess, target: ActionTarget): Promise<boolean> {
  const { caller } = access;
  if (caller.kind === "trusted") return true;
  return isCrmAuthorized(access.options.authorize, {
    action: target.action,
    session: caller.session,
    scope: access.scopeId,
    ...(target.entity ? { entity: target.entity } : {}),
    ...(target.targetUserId !== undefined ? { targetUserId: target.targetUserId } : {}),
    getOrganizationMember: access.getOrganizationMember,
  });
}

/** `where` clause that confines a query to the access's scope. */
export function crmScopeWhere(access: CrmAccess): Where[] {
  return [{ field: "scopeId", value: access.scopeId, operator: "eq", connector: "AND" }];
}

/**
 * Reads one page of a CRM model **confined to the access's scope**: the scope
 * clause is always prepended and the explicit equality `filters` are AND-ed
 * after it, so no caller can forget or widen the scope. `where` holds extra
 * AND-only clauses (e.g. date ranges). Every list endpoint must use this
 * instead of calling `findCrmPage` directly.
 */
export async function findCrmScopedPage<T>(
  access: CrmAccess,
  query: {
    model: string;
    filters?: Parameters<typeof crmListWhere>[1];
    where?: Where[];
    sortBy: { field: string; direction: "asc" | "desc" };
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<T>> {
  const extra = query.where ?? [];
  if (extra.some((clause) => clause.connector === "OR")) {
    throw new Error("findCrmScopedPage: extra clauses must not use the OR connector");
  }
  const page = await findCrmPage<T & { scopeId?: unknown }>(access.adapter, {
    model: query.model,
    where: [
      ...crmListWhere(crmScopeWhere(access), query.filters),
      ...extra.map((clause) => ({ ...clause, connector: "AND" as const })),
    ],
    sortBy: query.sortBy,
    limit: query.limit,
    cursor: query.cursor,
  });
  // Defense in depth: never return a row of another scope, even if an adapter ignored a clause.
  if (page.items.some((item) => item.scopeId !== access.scopeId)) {
    throw new Error("findCrmScopedPage: adapter returned a row outside the scope");
  }
  return page as CrmPage<T>;
}

/**
 * Authorizes an action within the access's scope. Pass `entity` (a record
 * already loaded through this module) for record-level checks and
 * `targetUserId` for `contact:assign` / `contact:link`. Throws `FORBIDDEN`.
 * For create and collection actions, call it before reading the database.
 */
export async function authorizeCrmAction(access: CrmAccess, target: ActionTarget): Promise<void> {
  if (!(await isAllowed(access, target))) {
    throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.FORBIDDEN);
  }
}

/** Policy-facing reference of a loaded record. */
export function crmEntityRef<T extends CrmEntityType>(
  type: T,
  record: CrmEntityRecords[T],
): NonNullable<CrmAuthorizeContext["entity"]> {
  const { ownerUserId, linkedUserId } = record as {
    ownerUserId?: string | null;
    linkedUserId?: string | null;
  };
  return {
    type,
    id: record.id,
    scopeId: record.scopeId,
    ...(ownerUserId !== undefined ? { ownerUserId } : {}),
    ...(type === "contact" && linkedUserId !== undefined ? { linkedUserId } : {}),
  };
}

async function loadAuthorized<T extends CrmEntityType>(
  access: CrmAccess,
  target: { type: T; action: CrmAction; where: Where[] },
): Promise<CrmEntityRecords[T] | null> {
  const entity = ENTITY[target.type];
  if (!access.options.modules[entity.module]) return null;
  const record = await access.adapter.findOne<CrmEntityRecords[T]>({
    model: entity.model,
    where: [...target.where, ...crmScopeWhere(access)],
  });
  // Defense in depth: never trust the adapter to have applied the scope clause.
  if (!record || record.scopeId !== access.scopeId) return null;
  if (access.caller.kind === "trusted") return record;
  const allowed = await isAllowed(access, {
    action: target.action,
    entity: crmEntityRef(target.type, record),
  });
  return allowed ? record : null;
}

/**
 * Loads a CRM record by its id **within the access's scope** and authorizes
 * `action` against the stored record. Missing, out-of-scope and denied are
 * indistinguishable: all throw `NOT_FOUND` with `<ENTITY>_NOT_FOUND`.
 */
export async function findCrmRecord<T extends CrmEntityType>(
  access: CrmAccess,
  target: { type: T; id: string; action: CrmAction },
): Promise<CrmEntityRecords[T]> {
  return findCrmRecordWhere(access, {
    type: target.type,
    action: target.action,
    where: [{ field: "id", value: target.id }],
  });
}

/**
 * Like `findCrmRecord`, addressed by another **unique-within-scope** field
 * (e.g. a contact's `linkedUserId`). Same concealment rules.
 */
export async function findCrmRecordWhere<T extends CrmEntityType>(
  access: CrmAccess,
  target: { type: T; action: CrmAction; where: Where[] },
): Promise<CrmEntityRecords[T]> {
  const record = await loadAuthorized(access, target);
  if (!record) throw APIError.from("NOT_FOUND", ENTITY[target.type].notFound);
  return record;
}

/**
 * Validates a reference to another CRM record in a write (e.g. linking a
 * contact to a deal): the record must exist **in the same scope** and the
 * caller must be allowed `action` on it. Otherwise `BAD_REQUEST` /
 * `INVALID_REFERENCE` — the same error for every case.
 */
export async function assertCrmReference<T extends CrmEntityType>(
  access: CrmAccess,
  target: { type: T; id: string; action: CrmAction },
): Promise<CrmEntityRecords[T]> {
  const record = await loadAuthorized(access, {
    type: target.type,
    action: target.action,
    where: [{ field: "id", value: target.id }],
  });
  if (!record) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
  return record;
}

/**
 * Re-checks, **inside a write's transaction**, that a referenced CRM record
 * (already validated and authorized with `assertCrmReference`) still exists
 * in the access's scope. Closes the window in which a concurrent delete could
 * remove it between the check and the write, on adapters whose transactions
 * isolate writes (SQLite; on Postgres/MySQL the foreign key is the final
 * guard). Does not consult the policy: authorization already happened outside
 * the transaction. Throws `BAD_REQUEST` / `INVALID_REFERENCE`.
 */
export async function assertCrmRecordInScope(
  adapter: Pick<DBAdapter, "findOne">,
  access: CrmAccess,
  target: { type: CrmEntityType; id: string },
): Promise<void> {
  const record = await adapter.findOne<{ id: string; scopeId: string }>({
    model: ENTITY[target.type].model,
    where: [{ field: "id", value: target.id }, ...crmScopeWhere(access)],
  });
  if (!record || record.scopeId !== access.scopeId) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
  }
}

/**
 * Validates a reference to a Better Auth user (an owner or a linked user):
 * the user must exist. Otherwise `BAD_REQUEST` / `INVALID_REFERENCE`. Reads
 * only the id; no authentication data is copied. Pass the write's
 * transaction adapter to re-check inside it (concurrent user deletion).
 */
export async function assertBetterAuthUser(
  access: CrmAccess,
  userId: string,
  adapter: Pick<DBAdapter, "findOne"> = access.adapter,
): Promise<void> {
  const user = await adapter.findOne<{ id: string }>({
    model: "user",
    where: [{ field: "id", value: userId }],
  });
  if (!user) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
}

/**
 * Rejects a duplicate relationship row (`CONFLICT` / `DUPLICATE_RELATIONSHIP`).
 * Needed because compound unique indexes are not enforced on Better Auth 1.6
 * (core/compat.ts). On ≥ 1.7 the index remains the final guard against races.
 */
export async function assertCrmRelationshipAbsent(
  adapter: Pick<DBAdapter, "findOne">,
  relation: { model: string; where: Where[] },
): Promise<void> {
  const existing = await adapter.findOne<{ id: string }>(relation);
  if (existing) throw APIError.from("CONFLICT", CRM_ERROR_CODES.DUPLICATE_RELATIONSHIP);
}
