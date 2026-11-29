import type { DBAdapter } from "better-auth/types";
import type { CrmActivity } from "../modules/activities/types";
import type { ResolvedCrmOptions } from "./options";
import { CRM_MODELS } from "./schema";

/**
 * Built-in activity types. The `crm.` prefix is reserved: user-defined
 * activity types may be any valid name that does not start with `crm.`.
 */
export const CRM_ACTIVITY_TYPES = {
  lifecycleStageChanged: "crm.lifecycle.stage_changed",
  contactCreated: "crm.contact.created",
  contactUpdated: "crm.contact.updated",
  contactOwnerChanged: "crm.contact.owner_changed",
  contactLinked: "crm.contact.linked",
  contactUnlinked: "crm.contact.unlinked",
  contactCompanyChanged: "crm.contact.company_changed",
  companyCreated: "crm.company.created",
  companyUpdated: "crm.company.updated",
  companyOwnerChanged: "crm.company.owner_changed",
  dealCreated: "crm.deal.created",
  dealUpdated: "crm.deal.updated",
  dealOwnerChanged: "crm.deal.owner_changed",
  dealCompanyChanged: "crm.deal.company_changed",
  dealContactLinked: "crm.deal.contact_linked",
  dealContactUnlinked: "crm.deal.contact_unlinked",
  dealWon: "crm.deal.won",
  dealLost: "crm.deal.lost",
} as const;

export const RESERVED_ACTIVITY_PREFIX = "crm.";

/** Typed `properties` of built-in activity types. */
export interface CrmBuiltInActivityProperties {
  "crm.lifecycle.stage_changed": { model: string; from: string | null; to: string };
  "crm.contact.created": { stage: string | null };
  /** Names of the changed fields; values are not copied into the timeline. */
  "crm.contact.updated": { fields: string[] };
  /** CRM operator assignment (Better Auth user ids); `null` = unassigned. */
  "crm.contact.owner_changed": { from: string | null; to: string | null };
  /** Identity link to a Better Auth user id. No authentication data is copied. */
  "crm.contact.linked": { userId: string };
  "crm.contact.unlinked": { userId: string };
  /** Contact moved between companies (CRM company ids); `null` = no company. */
  "crm.contact.company_changed": { from: string | null; to: string | null };
  "crm.company.created": { stage: string | null };
  /** Names of the changed fields; values are not copied into the timeline. */
  "crm.company.updated": { fields: string[] };
  /** CRM operator assignment (Better Auth user ids); `null` = unassigned. */
  "crm.company.owner_changed": { from: string | null; to: string | null };
  "crm.deal.created": { pipeline: string; stage: string };
  /** Names of the changed fields; values are not copied into the timeline. */
  "crm.deal.updated": { fields: string[] };
  /** CRM operator assignment (Better Auth user ids); `null` = unassigned. */
  "crm.deal.owner_changed": { from: string | null; to: string | null };
  /** Company changes (CRM company ids); `null` = no company. */
  "crm.deal.company_changed": { from: string | null; to: string | null };
  "crm.deal.contact_linked": { contactId: string };
  "crm.deal.contact_unlinked": { contactId: string };
  "crm.deal.won": { pipeline: string; stage: string };
  "crm.deal.lost": { pipeline: string; stage: string };
}

/**
 * Registry for **user-defined** activity types. Augment it to get typed
 * `properties` for your own events:
 *
 * ```ts
 * declare module "@gosiedigital/better-auth-crm" {
 *   interface CrmActivityTypeRegistry {
 *     feature_used: { feature: string };
 *   }
 * }
 * ```
 *
 * Unregistered types remain allowed (with `Record<string, unknown>` properties).
 */
// biome-ignore lint/suspicious/noEmptyInterface: augmentation target
export interface CrmActivityTypeRegistry {}

export type CrmActivityProperties<T extends string> = T extends keyof CrmBuiltInActivityProperties
  ? CrmBuiltInActivityProperties[T]
  : T extends keyof CrmActivityTypeRegistry
    ? CrmActivityTypeRegistry[T]
    : Record<string, unknown>;

export interface ActivitySubject {
  /** CRM scope of the subject record; the activity inherits it. */
  scopeId: string;
  contactId?: string;
  companyId?: string;
  dealId?: string;
}

/**
 * Writes a timeline entry (`crmActivity` row) when the activities module is
 * enabled and returns it; otherwise a no-op that returns `null`. Shared by
 * every module that records timeline entries and by `crmTrackActivity`, so
 * there is one write path for the timeline and modules do not import the
 * activities module's internals. Callers validate the subject (exactly one,
 * in `scopeId`) before calling.
 */
export async function recordActivity<T extends string>(
  adapter: Pick<DBAdapter, "create">,
  options: ResolvedCrmOptions,
  input: ActivitySubject & {
    type: T;
    properties: CrmActivityProperties<T>;
    actorUserId?: string | null;
    occurredAt?: Date;
  },
): Promise<CrmActivity | null> {
  if (!options.modules.activities) return null;
  const { type, properties, actorUserId, occurredAt, ...subject } = input;
  return adapter.create<Record<string, unknown>, CrmActivity>({
    model: CRM_MODELS.activity,
    data: {
      ...subject,
      type,
      properties,
      actorUserId: actorUserId ?? null,
      occurredAt: occurredAt ?? new Date(),
    },
  });
}
