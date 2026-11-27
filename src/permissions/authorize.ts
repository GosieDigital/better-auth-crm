import { APIError } from "better-auth/api";
import type { Session, User } from "better-auth/types";
import { CRM_ERROR_CODES } from "../core/errors";
import type { CrmAction } from "./statements";

type Awaitable<T> = T | Promise<T>;

/**
 * Reference to the Better Auth identity — the tenant — a CRM record belongs
 * to: a user (contacts) or an organization (accounts).
 */
export type CrmSubjectRef = { userId: string } | { organizationId: string };

/** CRM entities that can be addressed by their own row id. */
export type CrmEntityType = "contact" | "account" | "deal";

/** A specific CRM record targeted by an action, as loaded from the database. */
export interface CrmEntityRef {
  type: CrmEntityType;
  id: string;
  /** Better Auth user responsible for the record (deals), when set. */
  ownerUserId?: string | null;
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
   * Tenant of the target. For subject-addressed input it is the input; for
   * id-addressed records it is **derived from the stored record** (never from
   * client input). Absent for collection-wide actions and for records not
   * linked to a subject (e.g. a deal without an account).
   */
  subject?: CrmSubjectRef;
  /** The record targeted, when the action concerns one existing record. */
  entity?: CrmEntityRef;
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
 */
export type CrmAuthorize = (context: CrmAuthorizeContext) => Awaitable<boolean>;

/**
 * `true` only when a policy is configured and returns exactly `true`.
 * Secure default: no policy → denied.
 */
export async function isCrmAuthorized(
  authorize: CrmAuthorize | undefined,
  context: CrmAuthorizeContext,
): Promise<boolean> {
  return authorize ? (await authorize(context)) === true : false;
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
