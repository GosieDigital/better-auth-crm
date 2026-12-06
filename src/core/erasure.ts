import type { CrmEventName } from "./events";

/**
 * Which stored event payloads belong to a contact for erasure (R-01;
 * docs/legal/privacy-requirements-v0.1.5.md §9.2 and §16.6).
 *
 * The match is structural: a known payload path per event type, never a
 * search over the payload text. Every event type is classified, so adding an
 * event without deciding its erasure scope fails the build.
 *
 * - `"contact"`: the payload is the contact itself (`contact.id`).
 * - `"note"`: in scope when `note.contactId` is the contact.
 * - `"activity"`: in scope when `activity.contactId` is the contact.
 * - `"out"`: never in scope (ids and configured labels only, records of
 *   another subject, definitions, or the documented segment residue).
 */
export type CrmEventErasureScope = "contact" | "note" | "activity" | "out";

export const CRM_EVENT_ERASURE_SCOPE = {
  "contact.created": "contact",
  "contact.updated": "contact",
  "contact.linked": "contact",
  "contact.unlinked": "contact",
  "note.created": "note",
  "note.updated": "note",
  "activity.created": "activity",
  "activity.updated": "activity",
  "activity.tracked": "activity",
  // Ids only; `contact.deleted` keeps the id so receivers learn of the erasure.
  "contact.deleted": "out",
  "note.deleted": "out",
  "activity.deleted": "out",
  // Ids and configured labels only.
  "deal.contactLinked": "out",
  "deal.contactUnlinked": "out",
  "tag.assigned": "out",
  "tag.unassigned": "out",
  "lifecycle.stageChanged": "out",
  // No contact fields.
  "company.created": "out",
  "company.updated": "out",
  "company.deleted": "out",
  "deal.created": "out",
  "deal.updated": "out",
  "deal.deleted": "out",
  "deal.won": "out",
  "deal.lost": "out",
  // Definitions, not data about a person.
  "tag.created": "out",
  "tag.updated": "out",
  "tag.deleted": "out",
  "attribute.created": "out",
  "attribute.updated": "out",
  "attribute.deleted": "out",
  // Documented residue: a filter may hold a literal value (legal §16.6).
  "segment.created": "out",
  "segment.updated": "out",
  "segment.deleted": "out",
} as const satisfies Record<CrmEventName, CrmEventErasureScope>;

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * The id of the contact an event's payload is about, for an in-scope event
 * (`CRM_EVENT_ERASURE_SCOPE`), else `null`. `payload` is the parsed payload
 * as stored. Unknown event names are out of scope.
 */
export function crmEventSubjectContactId(event: string, payload: unknown): string | null {
  const scope = (CRM_EVENT_ERASURE_SCOPE as Record<string, CrmEventErasureScope | undefined>)[
    event
  ];
  let id: unknown;
  if (scope === "contact") id = field(field(payload, "contact"), "id");
  else if (scope === "note") id = field(field(payload, "note"), "contactId");
  else if (scope === "activity") id = field(field(payload, "activity"), "contactId");
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** Whether `event` can be about a contact (in scope of R-01 for some contact). */
export function isCrmContactSubjectEvent(event: string): boolean {
  const scope = (CRM_EVENT_ERASURE_SCOPE as Record<string, CrmEventErasureScope | undefined>)[
    event
  ];
  return scope !== undefined && scope !== "out";
}

/**
 * The payload an erased event is left with (AQ-01, M-2): no personal data,
 * only the reference to the erased subject.
 */
export interface CrmErasureMarker {
  erased: true;
  subject: { type: "contact"; id: string };
}

export function crmErasureMarker(contactId: string): CrmErasureMarker {
  return { erased: true, subject: { type: "contact", id: contactId } };
}

export function isCrmErasureMarker(payload: unknown): payload is CrmErasureMarker {
  return (
    field(payload, "erased") === true && field(field(payload, "subject"), "type") === "contact"
  );
}

/** `lastError` of rows stopped by an erasure (fixed text, no personal data). */
export const CRM_ERASURE_REASON = "subject erased";
