import { APIError } from "better-auth/api";
import type { Session, User } from "better-auth/types";
import { CRM_ERROR_CODES } from "../core/errors";
import type { CrmListConstraint } from "../core/list-constraint";
import type { CrmAction } from "./statements";

type Awaitable<T> = T | Promise<T>;

/** CRM entities that can be addressed by their own row id. */
export type CrmEntityType =
  | "contact"
  | "company"
  | "deal"
  | "activity"
  | "note"
  | "tag"
  | "attribute"
  | "segment"
  | "webhook";

/**
 * A specific CRM record targeted by an action, as loaded from the database
 * (never taken from client input).
 */
export interface CrmEntityRef {
  type: CrmEntityType;
  id: string;
  /** CRM scope the record belongs to. Always equal to the request's `scope`. */
  scopeId: string;
  /** Better Auth user (CRM operator) the record is assigned to, when set. */
  ownerUserId?: string | null;
  /**
   * Contacts only: Better Auth user this contact is linked to, when set. Use it
   * for self-service policies ("a user may read the contact linked to them").
   */
  linkedUserId?: string | null;
  /**
   * Notes only: Better Auth user who wrote the note (`null` once that user
   * was deleted). Use it for "authors may edit their own notes" policies.
   */
  authorUserId?: string | null;
}

/** Membership row of Better Auth's `organization` plugin. */
export interface CrmOrganizationMember {
  organizationId: string;
  userId: string;
  /** Raw role string; the organization plugin stores multiple roles comma-separated. */
  role: string;
}

export interface CrmAuthorizeContext {
  action: CrmAction;
  /** Session of the caller. HTTP CRM endpoints always require one. */
  session: { user: User; session: Session };
  /**
   * CRM scope of the request, resolved server-side (`scope` option). Records
   * outside this scope are never loaded, so the policy never sees them.
   */
  scope: string;
  /** The record targeted, when the action concerns one existing record. */
  entity?: CrmEntityRef;
  /**
   * Better Auth user an action assigns or links: the new owner for
   * `contact:assign` (`null` when unassigning), the user to link for
   * `contact:link` (`null` when unlinking). Absent for other actions.
   */
  targetUserId?: string | null;
  /**
   * The caller's membership in `organizationId`, read from Better Auth's
   * `organization` plugin (`member` model). Resolves to `null` when the caller
   * is not a member or the organization plugin is not installed.
   */
  getOrganizationMember: (organizationId: string) => Promise<CrmOrganizationMember | null>;
}

/**
 * Application-provided authorization policy for HTTP CRM endpoints.
 * Return `true` to allow. Anything else denies.
 *
 * For `<entity>:list` actions a policy may instead return a
 * `CrmListConstraint` (`{ where: { ownerUserId: session.user.id } }`): the
 * list is allowed but restricted to matching records. Lists never return a
 * record whose `<entity>:read` the policy denies; a list whose page would
 * contain one fails with `FORBIDDEN` (see docs/architecture/security.md,
 * "List authorization"). For every other action a constraint denies.
 */
export type CrmAuthorize = (context: CrmAuthorizeContext) => Awaitable<boolean | CrmListConstraint>;

/**
 * The policy's raw answer, or `false` without a policy (secure default).
 * Callers decide how to interpret it; only list authorization accepts
 * anything other than `true`.
 */
export async function evaluateCrmPolicy(
  authorize: CrmAuthorize | undefined,
  context: CrmAuthorizeContext,
): Promise<unknown> {
  return authorize ? await authorize(context) : false;
}

/**
 * `true` only when a policy is configured and returns exactly `true`.
 * Secure default: no policy → denied. A list constraint is not `true`.
 */
export async function isCrmAuthorized(
  authorize: CrmAuthorize | undefined,
  context: CrmAuthorizeContext,
): Promise<boolean> {
  return (await evaluateCrmPolicy(authorize, context)) === true;
}

/**
 * Throws `FORBIDDEN` unless the configured policy explicitly allows the
 * action. With no policy configured, every action is denied (secure default).
 *
 * Endpoint implementations normally go through `core/access.ts`, which builds
 * the context; call this directly only for checks that need no database.
 */
export async function assertCrmAuthorized(
  authorize: CrmAuthorize | undefined,
  context: CrmAuthorizeContext,
): Promise<void> {
  if (!(await isCrmAuthorized(authorize, context))) {
    throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.FORBIDDEN);
  }
}
