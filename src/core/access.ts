import { APIError } from "better-auth/api";
import type { DBAdapter, Session, User, Where } from "better-auth/types";
import type { CrmActivityRecord } from "../modules/activities/types";
import type { CrmCompanyBase } from "../modules/companies/types";
import type { CrmContactBase } from "../modules/contacts/types";
import type { CrmAttributeDefinition } from "../modules/custom-attributes/types";
import type { CrmDealBase } from "../modules/deals/types";
import type { CrmNote } from "../modules/notes/types";
import type { CrmSegment } from "../modules/segments/types";
import type { CrmTag } from "../modules/tags/types";
import type { StoredWebhook } from "../modules/webhooks/records";
import {
  type CrmAuthorizeContext,
  type CrmEntityType,
  type CrmOrganizationMember,
  evaluateCrmPolicy,
  isCrmAuthorized,
} from "../permissions/authorize";
import type { CrmAction } from "../permissions/statements";
import { CRM_ERROR_CODES, type CrmRawError } from "./errors";
import { parseCrmListConstraint } from "./list-constraint";
import {
  type CrmPage,
  type CrmSortBy,
  crmListWhere,
  findCrmPage,
  paginateCrmItems,
  sortCrmItems,
} from "./listing";
import type { CrmModuleId } from "./module";
import type { ResolvedCrmOptions } from "./options";
import { CRM_MODELS } from "./schema";
import { CRM_DEFAULT_SCOPE_ID, type CrmUserReferenceKind, isValidScopeId } from "./scope";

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
 * - Lists never return a record the caller may not read (ADR 0025): the
 *   policy's list constraint is applied in the query, and every returned
 *   record is checked against `<entity>:read`; a page containing an
 *   unreadable record fails closed (`FORBIDDEN`).
 */

type SessionPair = { user: User; session: Session };

export type CrmCaller = { kind: "trusted" } | { kind: "session"; session: SessionPair };

/** Better Auth's logger, as far as the access layer uses it. */
export interface CrmLogger {
  warn: (message: string, ...args: unknown[]) => void;
  error?: (message: string, ...args: unknown[]) => void;
}

export interface CrmAccess {
  adapter: DBAdapter;
  options: ResolvedCrmOptions;
  caller: CrmCaller;
  /** CRM scope every read and write of this access is constrained to. */
  scopeId: string;
  /** Cached `member` lookups of the caller (always `null` for trusted callers). */
  getOrganizationMember: (organizationId: string) => Promise<CrmOrganizationMember | null>;
  /** Server-side diagnostics (policy misconfiguration); never sent to clients. */
  logger?: CrmLogger | undefined;
}

/** The parts of a Better Auth endpoint context the access layer reads. */
export interface CrmEndpointContextLike {
  headers?: Headers | undefined;
  context: {
    adapter: DBAdapter;
    session?: SessionPair | null;
    hasPlugin: (pluginId: string) => boolean;
    logger?: CrmLogger;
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
    logger: ctx.context.logger,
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
    logger: ctx.context.logger,
  };
}

/** Records loaded by the access layer, keyed by entity type. */
export interface CrmEntityRecords {
  contact: CrmContactBase;
  company: CrmCompanyBase;
  deal: CrmDealBase & { pipeline: string; stage: string };
  activity: CrmActivityRecord;
  note: CrmNote;
  tag: CrmTag;
  attribute: CrmAttributeDefinition;
  segment: CrmSegment;
  webhook: StoredWebhook;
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
  note: { model: CRM_MODELS.note, module: "notes", notFound: CRM_ERROR_CODES.NOTE_NOT_FOUND },
  tag: { model: CRM_MODELS.tag, module: "tags", notFound: CRM_ERROR_CODES.TAG_NOT_FOUND },
  attribute: {
    model: CRM_MODELS.attributeDefinition,
    module: "customAttributes",
    notFound: CRM_ERROR_CODES.ATTRIBUTE_NOT_FOUND,
  },
  segment: {
    model: CRM_MODELS.segment,
    module: "segments",
    notFound: CRM_ERROR_CODES.SEGMENT_NOT_FOUND,
  },
  webhook: {
    model: CRM_MODELS.webhook,
    module: "webhooks",
    notFound: CRM_ERROR_CODES.WEBHOOK_NOT_FOUND,
  },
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
 * Proof that `<type>:list` was authorized for one access, with the policy's
 * list constraint turned into AND-only clauses. Only `authorizeCrmList`
 * issues grants; the list readers refuse any other object, so a list cannot
 * be read without having been authorized.
 */
export interface CrmListGrant<T extends CrmEntityType = CrmEntityType> {
  readonly type: T;
  /** Clauses of the policy's list constraint; empty when unrestricted. */
  readonly where: readonly Where[];
  /** The constraint can match no record (empty value list, disabled module). */
  readonly matchesNothing: boolean;
}

const issuedGrants = new WeakMap<CrmListGrant, CrmAccess>();

function assertGrant(access: CrmAccess, grant: CrmListGrant): void {
  if (issuedGrants.get(grant) !== access) {
    throw new Error("crm: list read without a list grant issued for this access");
  }
}

/**
 * Authorizes listing records of `type` within the access's scope, **before**
 * any database read. The policy answers `<type>:list` with `true`
 * (unrestricted), a `CrmListConstraint` (restricted), or anything else
 * (`403 FORBIDDEN`). A malformed constraint is a policy bug and fails closed
 * with `500 INVALID_LIST_CONSTRAINT`. Trusted callers are unrestricted.
 */
export async function authorizeCrmList<T extends CrmEntityType>(
  access: CrmAccess,
  type: T,
): Promise<CrmListGrant<T>> {
  const action = `${type}:list` as CrmAction;
  const answer =
    access.caller.kind === "trusted"
      ? true
      : await evaluateCrmPolicy(access.options.authorize, {
          action,
          session: access.caller.session,
          scope: access.scopeId,
          getOrganizationMember: access.getOrganizationMember,
        });
  const parsed = parseCrmListConstraint(type, access.options.modules, answer);
  if (parsed.kind === "denied") throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.FORBIDDEN);
  if (parsed.kind === "invalid") {
    access.logger?.warn(`[crm] ${action}: invalid list constraint (${parsed.reason})`);
    throw APIError.from("INTERNAL_SERVER_ERROR", CRM_ERROR_CODES.INVALID_LIST_CONSTRAINT);
  }
  const grant: CrmListGrant<T> = {
    type,
    where: parsed.where,
    matchesNothing: parsed.matchesNothing,
  };
  issuedGrants.set(grant, access);
  return grant;
}

/**
 * Asserts that the caller may read **every** record about to be listed
 * (`<type>:read` on each stored record, as `findCrmRecord` would check). A
 * list must never be a way around record-level read rules; if one record is
 * denied the whole response fails closed with `403 FORBIDDEN` — dropping it
 * would shorten the page and reveal that hidden records exist. A policy that
 * restricts reads must restrict lists accordingly with a list constraint.
 * Records are checked in-process: no database query per record.
 */
export async function assertCrmRecordsReadable<T extends CrmEntityType>(
  access: CrmAccess,
  type: T,
  records: readonly CrmEntityRecords[T][],
): Promise<void> {
  if (access.caller.kind === "trusted" || records.length === 0) return;
  const action = `${type}:read` as CrmAction;
  const verdicts = await Promise.all(
    records.map((record) => isAllowed(access, { action, entity: crmEntityRef(type, record) })),
  );
  if (verdicts.every(Boolean)) return;
  access.logger?.warn(
    `[crm] ${type} list contained a record the policy denies "${action}" for; ` +
      `return a list constraint for "${type}:list" that matches only readable records.`,
  );
  throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.FORBIDDEN);
}

/**
 * Reads one page of the records a list grant covers, **confined to the
 * access's scope**: the scope clause, the explicit equality `filters`, the
 * extra AND-only `where` clauses (e.g. date ranges) and the grant's
 * constraint are all AND-ed, so neither the client nor the policy can widen
 * the scope. Every returned record is then checked with
 * `assertCrmRecordsReadable`. Every entity list endpoint must use this.
 */
export async function findCrmScopedPage<
  T extends CrmEntityType,
  R extends CrmEntityRecords[T] = CrmEntityRecords[T],
>(
  access: CrmAccess,
  grant: CrmListGrant<T>,
  query: {
    filters?: Parameters<typeof crmListWhere>[1];
    where?: Where[];
    sortBy: CrmSortBy;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<R>> {
  assertGrant(access, grant);
  if (grant.matchesNothing) return { items: [], nextCursor: null };
  const extra = query.where ?? [];
  if (extra.some((clause) => clause.connector === "OR")) {
    throw new Error("findCrmScopedPage: extra clauses must not use the OR connector");
  }
  const page = await findCrmPage<R>(access.adapter, {
    model: ENTITY[grant.type].model,
    where: [
      ...crmListWhere(crmScopeWhere(access), query.filters),
      ...extra.map((clause) => ({ ...clause, connector: "AND" as const })),
      ...grant.where,
    ],
    sortBy: query.sortBy,
    limit: query.limit,
    cursor: query.cursor,
  });
  // Defense in depth: never return a row of another scope, even if an adapter ignored a clause.
  if (page.items.some((item) => item.scopeId !== access.scopeId)) {
    throw new Error("findCrmScopedPage: adapter returned a row outside the scope");
  }
  await assertCrmRecordsReadable(access, grant.type, page.items);
  return page;
}

/**
 * Maximum number of relationship rows read to apply a list **constraint** to
 * a relationship list (`findCrmRelatedPage`). Above it the list fails closed
 * with `403 LIST_CONSTRAINT_LIMIT`. Unrestricted lists have no such limit.
 */
export const CRM_LIST_CONSTRAINT_MAX_ROWS = 1000;

/**
 * One page of a relationship list — rows of a join table (`model`, `where`)
 * whose `targetField` references records of `grant.type` — exposing only
 * records the caller may list and read. Oldest row first (ties by row id).
 *
 * - Unrestricted grant: the join table is paginated directly; the targets of
 *   the page are loaded in one query (scoped) and checked with
 *   `assertCrmRecordsReadable`.
 * - Restricted grant: the constraint lives on the target table, which the
 *   adapter cannot join, so the parent's rows (at most
 *   `CRM_LIST_CONSTRAINT_MAX_ROWS`) are read, the visible targets resolved in
 *   one scoped + constrained query, and the visible rows paginated in memory.
 *   Cursors and page sizes therefore count visible rows only.
 *
 * Rows whose target no longer exists in the scope (deleted concurrently) are
 * skipped.
 */
export async function findCrmRelatedPage<T extends CrmEntityType, Row extends { createdAt: Date }>(
  access: CrmAccess,
  grant: CrmListGrant<T>,
  query: {
    model: string;
    where: Where[];
    targetField: keyof Row & string;
    limit?: number | undefined;
    cursor?: string | undefined;
  },
): Promise<CrmPage<{ row: Row; record: CrmEntityRecords[T] }>> {
  assertGrant(access, grant);
  if (grant.matchesNothing) return { items: [], nextCursor: null };
  const targetOf = (row: Row) => row[query.targetField] as unknown as string;
  const loadTargets = async (rows: readonly Row[], where: readonly Where[]) => {
    const ids = [...new Set(rows.map(targetOf))];
    if (ids.length === 0) return new Map<string, CrmEntityRecords[T]>();
    const records = await access.adapter.findMany<CrmEntityRecords[T]>({
      model: ENTITY[grant.type].model,
      where: [
        { field: "id", operator: "in", value: ids, connector: "AND" },
        ...crmScopeWhere(access),
        ...where,
      ],
      limit: ids.length,
    });
    // Defense in depth: only records of the access's scope.
    return new Map(
      records
        .filter((record) => record.scopeId === access.scopeId)
        .map((record) => [record.id, record]),
    );
  };
  const sortBy: CrmSortBy = { field: "createdAt", direction: "asc" };

  let page: CrmPage<Row>;
  let targets: Map<string, CrmEntityRecords[T]>;
  if (grant.where.length === 0) {
    page = await findCrmPage<Row>(access.adapter, { ...query, sortBy });
    targets = await loadTargets(page.items, []);
  } else {
    const rows = await access.adapter.findMany<Row>({
      model: query.model,
      where: query.where,
      sortBy,
      limit: CRM_LIST_CONSTRAINT_MAX_ROWS + 1,
    });
    if (rows.length > CRM_LIST_CONSTRAINT_MAX_ROWS) {
      throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.LIST_CONSTRAINT_LIMIT);
    }
    targets = await loadTargets(rows, grant.where);
    page = paginateCrmItems(
      sortCrmItems(
        rows.filter((row) => targets.has(targetOf(row))),
        sortBy,
      ),
      { ...query, sortBy },
    );
  }
  const items = page.items.flatMap((row) => {
    const record = targets.get(targetOf(row));
    return record ? [{ row, record }] : [];
  });
  await assertCrmRecordsReadable(
    access,
    grant.type,
    items.map((item) => item.record),
  );
  return { items, nextCursor: page.nextCursor };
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
  const { ownerUserId, linkedUserId, authorUserId } = record as {
    ownerUserId?: string | null;
    linkedUserId?: string | null;
    authorUserId?: string | null;
  };
  return {
    type,
    id: record.id,
    scopeId: record.scopeId,
    ...(ownerUserId !== undefined ? { ownerUserId } : {}),
    ...(type === "contact" && linkedUserId !== undefined ? { linkedUserId } : {}),
    // Notes have no owner; their author is what policies key off.
    ...(type === "note" ? { authorUserId: authorUserId ?? null } : {}),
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
 * in the access's scope. This rejects a record deleted before the re-check.
 * It is a plain read, not a lock: a delete committing after the re-check and
 * before the write is still a race. SQLite with transactions enabled
 * serializes writes, so it cannot happen there. On PostgreSQL the foreign key
 * rejects such a write with a raw database error (500); on MySQL, Better
 * Auth's migration creates no foreign keys, so the write can commit a row
 * referencing the deleted record (see docs/architecture/relationships.md ›
 * Concurrency and limits).
 * Does not consult the policy: authorization already happened outside the
 * transaction. Throws `BAD_REQUEST` / `INVALID_REFERENCE`.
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
 * Validates a Better Auth user reference a write is about to store — an
 * owner (`reference: "owner"`) or a contact's linked user (`"linkedUser"`):
 * the user must **exist** and **belong to the access's scope**.
 *
 * Scope membership (ADR 0026):
 * - single-scope mode: every existing user is in the one CRM;
 * - resolved scope with `scope.isUserInScope`: only its exact `true` admits;
 * - resolved scope without it: fail closed — only the calling user (placed
 *   in the scope by `resolve`) is admitted; trusted callers have none.
 *
 * Unknown and out-of-scope users get the same `BAD_REQUEST` /
 * `INVALID_REFERENCE`, so the answer never reveals that a user exists
 * elsewhere. Call it after the action was authorized (membership does not
 * replace the policy), and again with the write's transaction adapter to
 * re-check at the write boundary. The re-check catches user deletions and
 * membership removals committed before it runs; it does not serialize a
 * membership removal with the write except on SQLite (ADR 0026). Not for attribution (`actorUserId`, `authorUserId`) and not for
 * clearing a reference: `null` is never checked.
 */
export async function assertCrmScopeUser(
  access: CrmAccess,
  target: { userId: string; reference: CrmUserReferenceKind },
  adapter: Pick<DBAdapter, "findOne" | "findMany" | "count"> = access.adapter,
): Promise<void> {
  const invalid = () => APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_REFERENCE);
  const user = await adapter.findOne<{ id: string }>({
    model: "user",
    where: [{ field: "id", value: target.userId }],
  });
  if (!user || user.id !== target.userId) throw invalid();
  const { scope } = access.options;
  if (scope.mode === "single") return;
  if (scope.isUserInScope) {
    const inScope = await scope.isUserInScope({
      userId: target.userId,
      scopeId: access.scopeId,
      reference: target.reference,
      adapter,
    });
    if (inScope !== true) throw invalid();
    return;
  }
  const caller = access.caller;
  if (caller.kind !== "session" || caller.session.user.id !== target.userId) throw invalid();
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
