import { describe, expect, it } from "vitest";
import {
  CRM_EVENT_ERASURE_SCOPE,
  crmErasureMarker,
  crmEventSubjectContactId,
  isCrmContactSubjectEvent,
  isCrmErasureMarker,
} from "../../src/core/erasure";
import { CRM_EVENT_SOURCES } from "../../src/core/events";

/**
 * R-01 scope classification (AUD-015-A02; legal register §16.6; 30 §3.2;
 * IMP-02). Every event type of `CRM_EVENT_SOURCES` is classified exactly as
 * in §16.6, so a new event cannot escape the decision silently, and the
 * matcher's in/out decision is checked for each type with a sample payload.
 */

const CONTACT = "c_1";
const OTHER = "c_2";

/** Legal register §16.6, row by row. */
const LEGAL_16_6 = {
  in: [
    "contact.created",
    "contact.updated",
    "contact.linked",
    "contact.unlinked",
    "note.created",
    "note.updated",
    "activity.created",
    "activity.updated",
    "activity.tracked",
  ],
  out: [
    "contact.deleted",
    "note.deleted",
    "activity.deleted",
    "deal.contactLinked",
    "deal.contactUnlinked",
    "tag.assigned",
    "tag.unassigned",
    "lifecycle.stageChanged",
    "company.created",
    "company.updated",
    "company.deleted",
    "deal.created",
    "deal.updated",
    "deal.deleted",
    "deal.won",
    "deal.lost",
    "tag.created",
    "tag.updated",
    "tag.deleted",
    "attribute.created",
    "attribute.updated",
    "attribute.deleted",
    "segment.created",
    "segment.updated",
    "segment.deleted",
  ],
} as const;

/**
 * A realistic payload per event type that mentions CONTACT wherever the
 * type can carry a contact id, so an "out" type that wrongly matched would
 * be caught.
 */
function samplePayload(event: string, contactId: string): unknown {
  const contact = { id: contactId, email: "erika@example.com", firstName: "Erika" };
  const [entity] = event.split(".");
  switch (event) {
    case "contact.created":
    case "contact.updated":
      return { contact, changes: ["email"] };
    case "contact.linked":
    case "contact.unlinked":
      return { contact, userId: "u_1" };
    case "contact.deleted":
      return { contactId, scopeId: "s" };
    case "note.deleted":
      return { noteId: "n_1", scopeId: "s" };
    case "activity.deleted":
      return { activityId: "a_1", scopeId: "s" };
    case "deal.contactLinked":
    case "deal.contactUnlinked":
      return { dealId: "d_1", contactId };
    case "tag.assigned":
    case "tag.unassigned":
      return { tag: { id: "t_1", name: "VIP" }, entityType: "contact", entityId: contactId };
    case "lifecycle.stageChanged":
      return { model: "contact", entity: "contact", recordId: contactId, from: null, to: "lead" };
  }
  if (entity === "note") return { note: { id: "n_1", contactId, content: "Erika's note" } };
  if (entity === "activity") return { activity: { id: "a_1", contactId, title: "Call Erika" } };
  // Company, deal, tag, attribute and segment payloads: the record, which
  // has no contact field, even if a stray `contactId` were added.
  return { [entity as string]: { id: "x_1", contactId, filter: { email: "erika@example.com" } } };
}

describe("R-01 classification of every event type (legal §16.6, AUD-015-A02)", () => {
  const all = Object.keys(CRM_EVENT_SOURCES).sort();

  it("covers the 34 event types of CRM_EVENT_SOURCES, and only those", () => {
    expect(all).toHaveLength(34);
    expect(Object.keys(CRM_EVENT_ERASURE_SCOPE).sort()).toEqual(all);
  });

  it("matches the legal register §16.6 exactly", () => {
    expect([...LEGAL_16_6.in, ...LEGAL_16_6.out].sort()).toEqual(all);
    const inScope = all.filter((event) => isCrmContactSubjectEvent(event)).sort();
    expect(inScope).toEqual([...LEGAL_16_6.in].sort());
  });

  it.each(LEGAL_16_6.in)("%s about the contact is in scope", (event) => {
    expect(crmEventSubjectContactId(event, samplePayload(event, CONTACT))).toBe(CONTACT);
  });

  it.each(LEGAL_16_6.in)("%s about another contact is not the contact's", (event) => {
    expect(crmEventSubjectContactId(event, samplePayload(event, OTHER))).toBe(OTHER);
  });

  it.each(LEGAL_16_6.out)("%s is out of scope even when it names the contact", (event) => {
    expect(crmEventSubjectContactId(event, samplePayload(event, CONTACT))).toBeNull();
  });

  it("notes and activities of other subjects (no contactId) are out of scope", () => {
    expect(
      crmEventSubjectContactId("note.created", {
        note: { id: "n", companyId: "co", contactId: null },
      }),
    ).toBeNull();
    expect(
      crmEventSubjectContactId("activity.tracked", { activity: { id: "a", dealId: "d" } }),
    ).toBeNull();
  });

  it("unknown event names and malformed payloads are out of scope", () => {
    expect(crmEventSubjectContactId("contact.erased", { contact: { id: CONTACT } })).toBeNull();
    expect(crmEventSubjectContactId("contact.created", null)).toBeNull();
    expect(crmEventSubjectContactId("contact.created", "text")).toBeNull();
    expect(crmEventSubjectContactId("contact.created", { contact: { id: 7 } })).toBeNull();
    expect(crmEventSubjectContactId("contact.created", { contact: { id: "" } })).toBeNull();
  });

  it("is a structural match, not a text search", () => {
    // The contact's id inside free text does not make an event about it.
    expect(
      crmEventSubjectContactId("note.created", {
        note: { id: "n", companyId: "co", content: `see contact ${CONTACT}` },
      }),
    ).toBeNull();
  });
});

describe("erasure marker (AQ-01, M-2)", () => {
  it("keeps only the subject reference", () => {
    const marker = crmErasureMarker(CONTACT);
    expect(marker).toEqual({ erased: true, subject: { type: "contact", id: CONTACT } });
    expect(isCrmErasureMarker(JSON.parse(JSON.stringify(marker)))).toBe(true);
  });

  it("is not confused with an event payload", () => {
    for (const event of Object.keys(CRM_EVENT_SOURCES)) {
      expect(isCrmErasureMarker(samplePayload(event, CONTACT))).toBe(false);
    }
    expect(isCrmErasureMarker(null)).toBe(false);
    expect(isCrmErasureMarker({ erased: "true", subject: { type: "contact" } })).toBe(false);
  });
});
