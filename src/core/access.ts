import { APIError } from "better-auth/api";
import type { DBAdapter, Session, User, Where } from "better-auth/types";
import type { CrmAccountBase } from "../modules/accounts/types";
import type { CrmContactBase } from "../modules/contacts/types";
import type { CrmDealBase } from "../modules/deals/types";
import {
  type CrmAuthorizeContext,
  type CrmEntityType,
  type CrmOrganizationMember,
  type CrmSubjectRef,
  isCrmAuthorized,
} from "../permissions/authorize";
import type { CrmAction } from "../permissions/statements";
import { CRM_ERROR_CODES, type CrmRawError } from "./errors";
import type { CrmModuleId } from "./module";
import type { ResolvedCrmOptions } from "./options";
import { CRM_MODELS } from "./schema";

/**
 * Tenant-scoped access to CRM records — the single place where endpoints
 * combine "who is calling", "which tenant does the record belong to" and the
 * `authorize` policy. See docs/architecture/crm-api-foundation.md.
 *
 * Rules encoded here:
 * - The caller is explicit: `trusted` (server-only endpoints, no policy) or
 *   `session` (HTTP endpoints, policy always consulted).
 * - A record's tenant (`subject`) is derived from the **stored** record, never
 *   from client input.
 * - Id-addressed records that are missing *or* denied produce the same
 *   `<ENTITY>_NOT_FOUND` error, so ids cannot be probed.
 * - Subject-addressed and collection actions are authorized **before** any
 *   database read (`FORBIDDEN`).
 */

type SessionPair = { user: User; session: Session };

export type CrmCaller = { kind: "trusted" } | { kind: "session"; session: SessionPair };

export interface CrmAccess {
  adapter: DBAdapter;
  options: ResolvedCrmOptions;
  caller: CrmCaller;
  /** `ctx.context.hasPlugin("organization")`. */
  hasOrganizationPlugin: boolean;
}

/** The parts of a Better Auth endpoint context the access layer reads. */
export interface CrmEndpointContextLike {
  context: {
    adapter: DBAdapter;
    session?: SessionPair | null;
    hasPlugin: (pluginId: string) => boolean;
  };
}

/**
 * Access for **HTTP** endpoints (`use: [sessionMiddleware]`). Throws
 * `UNAUTHORIZED` if no session is present — defense in depth should an
 * endpoint forget the middleware.
 */
export function crmSessionAccess(
  ctx: CrmEndpointContextLike,
  options: ResolvedCrmOptions,
): CrmAccess {
  const session = ctx.context.session;
  if (!session?.user?.id) throw APIError.from("UNAUTHORIZED", CRM_ERROR_CODES.UNAUTHORIZED);
  return {
    adapter: ctx.context.adapter,
    options,
    caller: { kind: "session", session },
    hasOrganizationPlugin: ctx.context.hasPlugin("organization"),
  };
}

/**
 * Access for **server-only** endpoints (`SERVER_ONLY_METADATA`, no HTTP
 * route). The policy is not consulted; record lookups are still scoped.
 */
export function crmTrustedAccess(
  ctx: CrmEndpointContextLike,
  options: ResolvedCrmOptions,
): CrmAccess {
  return {
    adapter: ctx.context.adapter,
    options,
    caller: { kind: "trusted" },
    hasOrganizationPlugin: ctx.context.hasPlugin("organization"),
  };
}

/** Records loaded by the access layer, keyed by entity type. */
export interface CrmEntityRecords {
  contact: CrmContactBase;
  account: CrmAccountBase;
  deal: CrmDealBase & { pipeline: string; stage: string };
}

const ENTITY: {
  [T in CrmEntityType]: { model: string; module: CrmModuleId; notFound: CrmRawError };
} = {
  contact: {
    model: CRM_MODELS.contact,
    module: "contacts",
    notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
  },
  account: {
    model: CRM_MODELS.account,
    module: "accounts",
    notFound: CRM_ERROR_CODES.ACCOUNT_NOT_FOUND,
  },
  deal: { model: CRM_MODELS.deal, module: "deals", notFound: CRM_ERROR_CODES.DEAL_NOT_FOUND },
};

interface ActionTarget {
  action: CrmAction;
  subject?: CrmSubjectRef | undefined;
  entity?: CrmAuthorizeContext["entity"];
}

function memberLookup(access: CrmAccess, userId: string) {
  const cache = new Map<string, Promise<CrmOrganizationMember | null>>();
  return (organizationId: string): Promise<CrmOrganizationMember | null> => {
    if (!access.hasOrganizationPlugin) return Promise.resolve(null);
    let pending = cache.get(organizationId);
    if (!pending) {
      // Same lookup Better Auth's `requireOrgRole` middleware performs.
      pending = access.adapter.findOne<CrmOrganizationMember>({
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

async function isAllowed(access: CrmAccess, target: ActionTarget): Promise<boolean> {
  const { caller } = access;
  if (caller.kind === "trusted") return true;
  return isCrmAuthorized(access.options.authorize, {
    action: target.action,
    session: caller.session,
    ...(target.subject ? { subject: target.subject } : {}),
    ...(target.entity ? { entity: target.entity } : {}),
    getOrganizationMember: memberLookup(access, caller.session.user.id),
  });
}

/**
 * Authorizes an action that needs no stored record to decide: a
 * subject-addressed operation (`{ userId }` / `{ organizationId }` from input)
 * or a collection action (`deal:list`). Throws `FORBIDDEN`. Call it before
 * reading the database.
 */
export async function authorizeCrmAction(
  access: CrmAccess,
  target: { action: CrmAction; subject?: CrmSubjectRef | undefined },
): Promise<void> {
  if (!(await isAllowed(access, target))) {
    throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.FORBIDDEN);
  }
}

/** Tenant of a stored record. Deals inherit it from their account, if any. */
async function subjectOf<T extends CrmEntityType>(
  access: CrmAccess,
  type: T,
  record: CrmEntityRecords[T],
): Promise<CrmSubjectRef | undefined> {
  switch (type) {
    case "contact":
      return { userId: (record as CrmContactBase).userId };
    case "account":
      return { organizationId: (record as CrmAccountBase).organizationId };
    case "deal": {
      const accountId = (record as CrmDealBase).accountId;
      if (!accountId || !access.options.modules.accounts) return undefined;
      const account = await access.adapter.findOne<CrmAccountBase>({
        model: CRM_MODELS.account,
        where: [{ field: "id", value: accountId }],
      });
      return account ? { organizationId: account.organizationId } : undefined;
    }
    default:
      return undefined;
  }
}

async function loadAuthorized<T extends CrmEntityType>(
  access: CrmAccess,
  target: { type: T; action: CrmAction; where: Where[] },
): Promise<CrmEntityRecords[T] | null> {
  const entity = ENTITY[target.type];
  if (!access.options.modules[entity.module]) return null;
  const record = await access.adapter.findOne<CrmEntityRecords[T]>({
    model: entity.model,
    where: target.where,
  });
  if (!record) return null;
  if (access.caller.kind === "trusted") return record;
  const subject = await subjectOf(access, target.type, record);
  const ownerUserId = (record as { ownerUserId?: string | null }).ownerUserId;
  const allowed = await isAllowed(access, {
    action: target.action,
    subject,
    entity: {
      type: target.type,
      id: record.id,
      ...(ownerUserId !== undefined ? { ownerUserId } : {}),
    },
  });
  return allowed ? record : null;
}

/**
 * Loads a CRM record by its id **and** authorizes `action` against the
 * record's own tenant. Missing and denied are indistinguishable:
 * both throw `NOT_FOUND` with the entity's `<ENTITY>_NOT_FOUND` code.
 */
export async function findCrmRecord<T extends CrmEntityType>(
  access: CrmAccess,
  target: { type: T; id: string; action: CrmAction },
): Promise<CrmEntityRecords[T]> {
  const record = await loadAuthorized(access, {
    type: target.type,
    action: target.action,
    where: [{ field: "id", value: target.id }],
  });
  if (!record) throw APIError.from("NOT_FOUND", ENTITY[target.type].notFound);
  return record;
}

/**
 * Loads the contact of a user / account of an organization — the preferred
 * way to address subjects. Authorizes against the input subject **before**
 * reading (`FORBIDDEN`), then throws `<ENTITY>_NOT_FOUND` if no record exists.
 */
export async function findCrmSubjectRecord(
  access: CrmAccess,
  target: { subject: CrmSubjectRef; action: CrmAction },
): Promise<CrmEntityRecords["contact"] | CrmEntityRecords["account"]> {
  await authorizeCrmAction(access, target);
  const type = "userId" in target.subject ? "contact" : "account";
  const entity = ENTITY[type];
  const record = access.options.modules[entity.module]
    ? await access.adapter.findOne<CrmEntityRecords[typeof type]>({
        model: entity.model,
        where:
          "userId" in target.subject
            ? [{ field: "userId", value: target.subject.userId }]
            : [{ field: "organizationId", value: target.subject.organizationId }],
      })
    : null;
  if (!record) throw APIError.from("NOT_FOUND", entity.notFound);
  return record;
}

/**
 * Validates a reference to another CRM record in a write (e.g. linking a
 * contact to a deal): the record must exist **and** the caller must be
 * allowed `action` on it. Otherwise `BAD_REQUEST` / `INVALID_REFERENCE` —
 * the same error for both cases.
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
