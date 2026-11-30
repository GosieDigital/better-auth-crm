import type { CrmActivity, CrmActivityRecord } from "../modules/activities/types";
import type { CrmCompany } from "../modules/companies/types";
import type { CrmContact } from "../modules/contacts/types";
import type { CrmAttributeDefinition } from "../modules/custom-attributes/types";
import type { CrmDeal } from "../modules/deals/types";
import type { CrmNote } from "../modules/notes/types";
import type { CrmSegment } from "../modules/segments/types";
import type { CrmTag, CrmTaggableType } from "../modules/tags/types";
import type { CrmLogger } from "./access";
import type {
  CompanyStageOf,
  ContactStageOf,
  LifecycleEntity,
  LifecycleModelsInput,
  PipelineStagePair,
  StageOf,
  StageOutcome,
} from "./lifecycle/types";
import type { CrmModuleId } from "./module";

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
 * `activity.created`, `activity.updated`, `activity.deleted`,
 * `activity.tracked`, `note.created`, `note.updated`, `note.deleted`,
 * `tag.created`, `tag.updated`, `tag.deleted`, `tag.assigned`,
 * `tag.unassigned`, `attribute.created`, `attribute.updated`,
 * `attribute.deleted`, `segment.created`, `segment.updated`,
 * `segment.deleted` and `lifecycle.stageChanged` (contacts, companies and
 * deals) — every event in this map is emitted by some endpoint. Events of
 * planned capabilities are added together with the code that emits them, so
 * a handler can never be registered for an event that cannot fire. Payloads stay
 * serializable so they can later be written to an outbox.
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
  /** An activity record (call, meeting, email, task) was created. */
  "activity.created": { activity: CrmActivityRecord };
  /** `changes` lists the names of the fields that changed, never their values. */
  "activity.updated": { activity: CrmActivityRecord; changes: string[] };
  /** Only ids: the activity record no longer exists. */
  "activity.deleted": { activityId: string; scopeId: string };
  /**
   * A timeline entry was recorded by the server-only `crmTrackActivity`.
   * Not emitted for the CRM's own (`crm.`) timeline entries.
   */
  "activity.tracked": { activity: CrmActivity };
  /** A note was added to a contact, company or deal. */
  "note.created": { note: CrmNote };
  /** `changes` lists the names of the fields that changed (only `content` today), never their values. */
  "note.updated": { note: CrmNote; changes: string[] };
  /**
   * Only ids: the note no longer exists. Not emitted when a note is removed
   * together with its contact, company or deal (that record's own
   * `*.deleted` event covers it).
   */
  "note.deleted": { noteId: string; scopeId: string };
  "tag.created": { tag: CrmTag };
  /** `changes` lists the names of the fields that changed, never their values. */
  "tag.updated": { tag: CrmTag; changes: string[] };
  /** Only ids: the tag and all its assignments no longer exist; tagged records are untouched. */
  "tag.deleted": { tagId: string; scopeId: string };
  /** A tag was added to a record (not emitted when it was already there). */
  "tag.assigned": { tag: CrmTag; entityType: CrmTaggableType; entityId: string };
  /** A tag was removed from a record. Not emitted when a delete removes assignments. */
  "tag.unassigned": { tag: CrmTag; entityType: CrmTaggableType; entityId: string };
  /** A custom attribute definition was created (ADR 0033). */
  "attribute.created": { attribute: CrmAttributeDefinition };
  /** `changes` lists the changed definition fields (`label`, `options`). */
  "attribute.updated": { attribute: CrmAttributeDefinition; changes: string[] };
  /** Only ids: the definition and all its values no longer exist; records are untouched. */
  "attribute.deleted": { attributeId: string; scopeId: string };
  /** A segment (saved filter) was created (ADR 0033). */
  "segment.created": { segment: CrmSegment };
  /** `changes` lists the changed fields (`name`, `description`, `filter`). */
  "segment.updated": { segment: CrmSegment; changes: string[] };
  /** Only ids: the segment no longer exists; records are untouched. */
  "segment.deleted": { segmentId: string; scopeId: string };
}

export type CrmEventName = keyof CrmEventMap;

export type CrmEventHandlers<M = LifecycleModelsInput> = {
  [E in CrmEventName]?: (payload: CrmEventMap<M>[E]) => Awaitable<void>;
};

/**
 * What must be configured for an event to be emitted at all:
 * - a list of modules: every listed module enabled;
 * - `"lifecycle"`: at least one lifecycle model (every model governs an
 *   enabled entity, and records of that entity emit the event on create);
 * - `{ modules, stageOutcome }`: the modules, and a deal pipeline with a
 *   stage of that outcome (`deal.won` / `deal.lost` fire only on such stages).
 * `crm()` rejects a handler whose event cannot fire under the configuration
 * (`CrmConfigurationError`) instead of accepting a handler that never runs.
 *
 * Keyed by every `CrmEventName`, so adding an event to `CrmEventMap` without
 * declaring its source fails the build.
 */
export type CrmEventSource =
  | "lifecycle"
  | readonly CrmModuleId[]
  | { readonly modules: readonly CrmModuleId[]; readonly stageOutcome: StageOutcome };

export const CRM_EVENT_SOURCES = {
  "lifecycle.stageChanged": "lifecycle",
  "contact.created": ["contacts"],
  "contact.updated": ["contacts"],
  "contact.deleted": ["contacts"],
  "contact.linked": ["contacts"],
  "contact.unlinked": ["contacts"],
  "company.created": ["companies"],
  "company.updated": ["companies"],
  "company.deleted": ["companies"],
  "deal.created": ["deals"],
  "deal.updated": ["deals"],
  "deal.deleted": ["deals"],
  // Deal ↔ contact links need the contacts module (the join table exists
  // only with contacts; without it the link endpoints always reject).
  "deal.contactLinked": ["deals", "contacts"],
  "deal.contactUnlinked": ["deals", "contacts"],
  "deal.won": { modules: ["deals"], stageOutcome: "won" },
  "deal.lost": { modules: ["deals"], stageOutcome: "lost" },
  "activity.created": ["activities"],
  "activity.updated": ["activities"],
  "activity.deleted": ["activities"],
  "activity.tracked": ["activities"],
  "note.created": ["notes"],
  "note.updated": ["notes"],
  "note.deleted": ["notes"],
  "tag.created": ["tags"],
  "tag.updated": ["tags"],
  "tag.deleted": ["tags"],
  "tag.assigned": ["tags"],
  "tag.unassigned": ["tags"],
  "attribute.created": ["customAttributes"],
  "attribute.updated": ["customAttributes"],
  "attribute.deleted": ["customAttributes"],
  "segment.created": ["segments"],
  "segment.updated": ["segments"],
  "segment.deleted": ["segments"],
} as const satisfies Record<CrmEventName, CrmEventSource>;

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

/**
 * `emitCrmEvent` for endpoint code: the access's configured handlers, with a
 * handler failure reported to Better Auth's logger (`error`, else `warn`).
 * The write has already happened, so the failure never reaches the caller —
 * but it is never silent either.
 */
export function emitCrmAccessEvent<E extends CrmEventName>(
  access: { options: { events: CrmEventHandlers }; logger?: CrmLogger | undefined },
  event: E,
  payload: CrmEventMap[E],
): Promise<void> {
  return emitCrmEvent(access.options.events, event, payload, (error, name) => {
    const log = access.logger?.error ?? access.logger?.warn;
    try {
      log?.call(access.logger, `[crm] the "${name}" event handler threw`, error);
    } catch {
      // A failing logger must not turn a completed write into an error.
    }
  });
}
