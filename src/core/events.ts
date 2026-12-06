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
 * a handler can never be registered for an event that cannot fire. Payloads
 * stay JSON-serializable (`serializeCrmEventPayload`): with `webhooks`
 * enabled they are written to the transactional outbox in the same
 * transaction as the write that emits them.
 */
export interface CrmEventMap<M = LifecycleModelsInput> {
  "lifecycle.stageChanged": LifecycleStageChangedEvent<M>;
  "contact.created": { contact: CrmContact<ContactStageOf<M>> };
  /** `changes` lists the names of the fields that changed, never their values. */
  "contact.updated": { contact: CrmContact<ContactStageOf<M>>; changes: string[] };
  /**
   * Only ids: the record and its dependent rows no longer exist; activity
   * records were detached (with `crmEraseContact`: handled as its
   * `activityRecords` option says).
   *
   * `reason: "erasure"` is set only when `crmEraseContact` recorded the
   * event. It is absent on every other path, including `crmDeleteContact`.
   * Its absence does not mean that the data may be kept or that no erasure
   * request exists (docs/guides/erasure.md).
   */
  "contact.deleted": { contactId: string; scopeId: string; reason?: "erasure" };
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

/**
 * Version of the event contract (metadata and payload shapes). Bumped only on
 * an incompatible change to an existing event's payload; adding an event or
 * an optional payload field is not one. Webhook consumers receive it as
 * `version`.
 */
export const CRM_EVENT_VERSION = 1;

/**
 * Metadata of one emitted event, passed to handlers as their second argument
 * and sent to webhooks in the envelope.
 *
 * - `id` is stable: generated once when the write that emits the event runs,
 *   stored with the event in the outbox (webhooks) and reused for every
 *   delivery attempt, so consumers can deduplicate on it.
 * - `createdAt` is when the event was recorded (inside the write).
 * - `scopeId` is the CRM scope of the write; an event never crosses scopes.
 */
export interface CrmEventMetadata<E extends CrmEventName = CrmEventName> {
  id: string;
  event: E;
  version: typeof CRM_EVENT_VERSION;
  createdAt: Date;
  scopeId: string;
}

/**
 * A handler receives the payload and, since 0.1.3, the event's metadata.
 * One-parameter handlers written for 0.1.2 keep working unchanged.
 */
export type CrmEventHandler<M, E extends CrmEventName> = (
  payload: CrmEventMap<M>[E],
  meta: CrmEventMetadata<E>,
) => Awaitable<void>;

export type CrmEventHandlers<M = LifecycleModelsInput> = {
  [E in CrmEventName]?: CrmEventHandler<M, E>;
};

/**
 * The JSON form of a payload type: what `serializeCrmEventPayload` produces
 * and what webhook consumers receive. `Date` becomes an ISO 8601 string.
 */
export type CrmSerialized<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? CrmSerialized<U>[]
    : T extends object
      ? { [K in keyof T]: CrmSerialized<T[K]> }
      : T;

/**
 * The JSON body of a webhook request: the event's metadata and its
 * serialized payload (`data`). Discriminated by `type`.
 */
export type CrmEventEnvelope<M = LifecycleModelsInput> = {
  [E in CrmEventName]: {
    /** Stable event id (`evt_…`): identical for every delivery attempt. */
    id: string;
    type: E;
    version: typeof CRM_EVENT_VERSION;
    /** ISO 8601 time the event was recorded. */
    createdAt: string;
    scopeId: string;
    data: CrmSerialized<CrmEventMap<M>[E]>;
  };
}[CrmEventName];

/** Thrown when a payload holds a value JSON cannot represent faithfully. */
export class CrmEventSerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrmEventSerializationError";
  }
}

/**
 * Converts an event payload to plain JSON data, strictly: `Date` → ISO
 * string (an invalid date throws), `undefined` object entries are dropped
 * (as `JSON.stringify` does), and anything JSON cannot represent faithfully —
 * non-finite numbers, `bigint`, functions, symbols, class instances other
 * than `Date`, `undefined` array items, cycles — throws
 * `CrmEventSerializationError` instead of being silently altered.
 */
export function serializeCrmEventPayload(value: unknown): unknown {
  const ancestors = new Set<object>();
  const visit = (current: unknown, path: string): unknown => {
    if (current === null) return null;
    switch (typeof current) {
      case "string":
      case "boolean":
        return current;
      case "number":
        if (!Number.isFinite(current)) {
          throw new CrmEventSerializationError(`${path}: non-finite number`);
        }
        return current;
      case "object":
        break;
      default:
        throw new CrmEventSerializationError(`${path}: ${typeof current} is not serializable`);
    }
    const object = current as object;
    if (object instanceof Date) {
      if (Number.isNaN(object.getTime())) {
        throw new CrmEventSerializationError(`${path}: invalid date`);
      }
      return object.toISOString();
    }
    if (ancestors.has(object)) throw new CrmEventSerializationError(`${path}: circular reference`);
    ancestors.add(object);
    try {
      if (Array.isArray(object)) {
        return object.map((item: unknown, index) => {
          if (item === undefined) {
            throw new CrmEventSerializationError(`${path}[${index}]: undefined array item`);
          }
          return visit(item, `${path}[${index}]`);
        });
      }
      const prototype = Object.getPrototypeOf(object);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new CrmEventSerializationError(`${path}: only plain objects are serializable`);
      }
      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(object)) {
        if (entry === undefined) continue;
        result[key] = visit(entry, `${path}.${key}`);
      }
      return result;
    } finally {
      ancestors.delete(object);
    }
  };
  return visit(value, "payload");
}

/** A new event id: `evt_` and 32 random hex characters (128 bits). */
export function createCrmEventId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `evt_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Metadata for an event emitted now in `scopeId`. */
export function createCrmEventMetadata<E extends CrmEventName>(
  event: E,
  scopeId: string,
  createdAt: Date = new Date(),
): CrmEventMetadata<E> {
  return { id: createCrmEventId(), event, version: CRM_EVENT_VERSION, createdAt, scopeId };
}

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
 * Handlers run after the triggering write has committed. A failing handler
 * must not undo or fail that write, so errors go to `onError` instead of
 * being thrown. In-process handlers run at most once and are not retried;
 * durable, retried delivery is what the webhooks module's outbox adds.
 * `meta` is passed as the handler's second argument when given.
 */
export async function emitCrmEvent<E extends CrmEventName>(
  handlers: CrmEventHandlers,
  event: E,
  payload: CrmEventMap[E],
  onError: (error: unknown, event: CrmEventName) => void = () => {},
  meta?: CrmEventMetadata<E>,
): Promise<void> {
  const handler = handlers[event] as
    | ((payload: CrmEventMap[E], meta?: CrmEventMetadata<E>) => Awaitable<void>)
    | undefined;
  if (!handler) return;
  try {
    await (meta === undefined ? handler(payload) : handler(payload, meta));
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
  meta?: CrmEventMetadata<E>,
): Promise<void> {
  return emitCrmEvent(
    access.options.events,
    event,
    payload,
    (error, name) => {
      const log = access.logger?.error ?? access.logger?.warn;
      try {
        // The event id helps correlate; the payload is never logged.
        log?.call(
          access.logger,
          `[crm] the "${name}" event handler threw${meta ? ` (event ${meta.id})` : ""}`,
          error,
        );
      } catch {
        // A failing logger must not turn a completed write into an error.
      }
    },
    meta,
  );
}
