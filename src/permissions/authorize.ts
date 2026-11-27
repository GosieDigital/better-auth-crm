import { APIError } from "better-auth/api";
import type { Session, User } from "better-auth/types";
import { CRM_ERROR_CODES } from "../core/errors";
import type { CrmAction } from "./statements";

type Awaitable<T> = T | Promise<T>;

/** Reference to the Better Auth identity a CRM action targets. */
export type CrmSubjectRef = { userId: string } | { organizationId: string };

export interface CrmAuthorizeContext {
  action: CrmAction;
  /** Session of the caller. HTTP CRM endpoints always require one. */
  session: { user: User; session: Session };
  /** Target of the action, when it concerns a specific contact or account. */
  subject?: CrmSubjectRef;
}

/**
 * Application-provided authorization policy for HTTP CRM endpoints.
 * Return `true` to allow. Anything else denies.
 */
export type CrmAuthorize = (context: CrmAuthorizeContext) => Awaitable<boolean>;

/**
 * Throws `FORBIDDEN` unless the configured policy explicitly allows the
 * action. With no policy configured, every action is denied (secure default).
 *
 * Endpoint implementations call this after `sessionMiddleware` and before
 * touching the database.
 */
export async function assertCrmAuthorized(
  authorize: CrmAuthorize | undefined,
  context: CrmAuthorizeContext,
): Promise<void> {
  const allowed = authorize ? (await authorize(context)) === true : false;
  if (!allowed) {
    throw APIError.from("FORBIDDEN", CRM_ERROR_CODES.FORBIDDEN);
  }
}
