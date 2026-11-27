import type { CrmActivity, CrmActivityRecord } from "../modules/activities/types";
import type { CrmCompany } from "../modules/companies/types";
import type { CrmContact } from "../modules/contacts/types";
import type { CrmDeal } from "../modules/deals/types";
import type { CrmNote } from "../modules/notes/types";
import type { CrmTag, CrmTaggableType } from "../modules/tags/types";
import type {
  CompanyStageOf,
  ContactStageOf,
  LifecycleEntity,
  LifecycleModelsInput,
  PipelineStagePair,
  StageOf,
} from "./lifecycle/types";

type Awaitable<T> = T | Promise<T>;

/**
 * Lifecycle stage change, as a union discriminated by `model` so `from`/`to`
 * are narrowed to that model's stages.
 */
export type LifecycleStageChangedEvent<M> = {
  [K in keyof M & string]: {
    model: K;
    entity: LifecycleEntity;
    recordId: string;
    /** `null` when the record was created directly in `to`. */
    from: StageOf<M, K> | null;
    to: StageOf<M, K>;
  };
}[keyof M & string];

/**
 * Typed map of CRM domain events, generic over the configured lifecycle models.
 *
 * Emitted today: `contact.created`, `contact.updated`, `contact.deleted`,
 * `contact.linked`, `contact.unlinked`, `company.created`, `company.updated`,
 * `company.deleted`, `deal.created`, `deal.updated`, `deal.deleted`,
 * `deal.contactLinked`, `deal.contactUnlinked`, `deal.won`, `deal.lost`,
 * `activity.created`, `activity.updated`, `activity.deleted`, `tag.created`,
 * `tag.updated`, `tag.deleted`, `tag.assigned`, `tag.unassigned` and
 * `lifecycle.stageChanged` (contacts, companies and deals). The remaining
 * events are reserved for their modules' endpoints. Payloads stay serializable so they can later be written to an outbox.
 */
export interface CrmEventMap<M = LifecycleModelsInput> {
  "lifecycle.stageChanged": LifecycleStageChangedEvent<M>;
  "contact.created": { contact: CrmContact<ContactStageOf<M>> };
  /** `changes` lists the names of the fields that changed, never their values. */
  "contact.updated": { contact: CrmContact<ContactStageOf<M>>; changes: string[] };
  /** Only ids: the record and its dependent rows no longer exist; activity records were detached. */
  "contact.deleted": { contactId: string; scopeId: string };
  /** The contact was linked to a Better Auth user (`contact.linkedUserId === userId`). */
  "contact.linked": { contact: CrmContact<ContactStageOf<M>>; userId: string };
  /** The link to `userId` was removed. Not emitted when a user deletion clears the link. */
  "contact.unlinked": { contact: CrmContact<ContactStageOf<M>>; userId: string };
  "company.created": { company: CrmCompany<CompanyStageOf<M>> };
  /** `changes` lists the names of the fields that changed, never their values. */
  "company.updated": { company: CrmCompany<CompanyStageOf<M>>; changes: string[] };
  /**
   * Only ids: the company and its dependent rows no longer exist; contacts,
   * deals and activity records were detached.
   */
  "company.deleted": { companyId: string; scopeId: string };
  "deal.created": { deal: CrmDeal<PipelineStagePair<M>> };
  /** `changes` lists the names of the fields that changed, never their values. */
  "deal.updated": { deal: CrmDeal<PipelineStagePair<M>>; changes: string[] };
  /**
   * Only ids: the deal and its links, tag assignments, timeline entries and
   * notes no longer exist; linked activity records were kept and detached.
   */
  "deal.deleted": { dealId: string; scopeId: string };
  "deal.contactLinked": { dealId: string; contactId: string };
  "deal.contactUnlinked": { dealId: string; contactId: string };
  "deal.won": { deal: CrmDeal<PipelineStagePair<M>> };
  "deal.lost": { deal: CrmDeal<PipelineStagePair<M>> };
  "activity.tracked": { activity: CrmActivity };
  /** An activity record (call, meeting, email, task) was created. */
  "activity.created": { activity: CrmActivityRecord };
  /** `changes` lists the names of the fields that changed, never their values. */
  "activity.updated": { activity: CrmActivityRecord; changes: string[] };
  /** Only ids: the activity record no longer exists. */
  "activity.deleted": { activityId: string; scopeId: string };
  "note.created": { note: CrmNote };
  "tag.created": { tag: CrmTag };
  /** `changes` lists the names of the fields that changed, never their values. */
  "tag.updated": { tag: CrmTag; changes: string[] };
  /** Only ids: the tag and all its assignments no longer exist; tagged records are untouched. */
  "tag.deleted": { tagId: string; scopeId: string };
  /** A tag was added to a record (not emitted when it was already there). */
  "tag.assigned": { tag: CrmTag; entityType: CrmTaggableType; entityId: string };
  /** A tag was removed from a record. Not emitted when a delete removes assignments. */
  "tag.unassigned": { tag: CrmTag; entityType: CrmTaggableType; entityId: string };
}

export type CrmEventName = keyof CrmEventMap;

export type CrmEventHandlers<M = LifecycleModelsInput> = {
  [E in CrmEventName]?: (payload: CrmEventMap<M>[E]) => Awaitable<void>;
};

/**
 * Invokes the configured handler for `event`, if any.
 *
 * Handlers run after the triggering write. A failing handler must not undo or
 * fail that write, so errors go to `onError` instead of being thrown. Delivery
 * guarantees (retries, outbox) are out of scope until webhooks are designed.
 */
export async function emitCrmEvent<E extends CrmEventName>(
  handlers: CrmEventHandlers,
  event: E,
  payload: CrmEventMap[E],
  onError: (error: unknown, event: CrmEventName) => void = () => {},
): Promise<void> {
  const handler = handlers[event] as ((payload: CrmEventMap[E]) => Awaitable<void>) | undefined;
  if (!handler) return;
  try {
    await handler(payload);
  } catch (error) {
    onError(error, event);
  }
}
