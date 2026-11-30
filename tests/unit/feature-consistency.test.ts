import { describe, expect, it, vi } from "vitest";
import { CrmConfigurationError, type CrmOptions, crm } from "../../src";
import { CRM_EVENT_SOURCES, type CrmEventName } from "../../src/core/events";
import { resolveCrmOptions } from "../../src/core/options";

/**
 * Audit F5: what the configuration claims must match what runs. A setting
 * that depends on a disabled module, or an event handler that nothing can
 * ever call, is a `CrmConfigurationError` at `crm()` instead of a silent
 * no-op.
 */

const contactModel = { contact: { stages: ["lead", "customer"] } } as const;
const pipeline = {
  deal: {
    stages: ["open", { id: "won", outcome: "won" }, { id: "lost", outcome: "lost" }],
  },
} as const;
/** A pipeline whose deals never close as won or lost (status stays "open"). */
const openOnlyPipeline = { support: { entity: "deal", stages: ["new", "done"] } } as const;

/** Untyped entry point: these tests deliberately pass invalid configurations. */
const resolve = (options: Record<string, unknown>) =>
  resolveCrmOptions(options as unknown as CrmOptions);

describe("lifecycle.recordTransitions", () => {
  it("rejects an explicit true without the activities module (nowhere to record)", () => {
    const options = { lifecycle: { recordTransitions: true, models: contactModel } };
    expect(() => resolve(options)).toThrow(CrmConfigurationError);
    expect(() => resolve(options)).toThrow(/requires the "activities" module/);
    // Through the public entry point too.
    expect(() => crm({ lifecycle: { recordTransitions: true } })).toThrow(CrmConfigurationError);
  });

  it("accepts an explicit true with activities", () => {
    const resolved = resolve({
      activities: true,
      lifecycle: { recordTransitions: true, models: contactModel },
    });
    expect(resolved.lifecycle.recordTransitions).toBe(true);
  });

  it("keeps the default (omitted) and false valid without activities", () => {
    expect(resolve({ lifecycle: { models: contactModel } }).lifecycle.recordTransitions).toBe(true);
    expect(
      resolve({ lifecycle: { recordTransitions: false, models: contactModel } }).lifecycle
        .recordTransitions,
    ).toBe(false);
    expect(
      resolve({ activities: true, lifecycle: { recordTransitions: false } }).lifecycle
        .recordTransitions,
    ).toBe(false);
  });

  it("rejects a non-boolean value", () => {
    expect(() => resolve({ activities: true, lifecycle: { recordTransitions: "yes" } })).toThrow(
      /must be a boolean/,
    );
  });
});

describe("event handlers", () => {
  const noop = () => {};

  it.each(["note.creatd", "activity.trackd", "deal.wonn"])(
    "rejects %s: no endpoint emits it",
    (event) => {
      expect(() => resolve({ events: { [event]: noop } })).toThrow(CrmConfigurationError);
      expect(() => resolve({ events: { [event]: noop } })).toThrow(/unknown event/);
    },
  );

  it("rejects a handler that is not a function", () => {
    expect(() => resolve({ events: { "contact.created": "notify" } })).toThrow(
      /must be a function/,
    );
    expect(() => resolve({ events: "contact.created" })).toThrow(/must be an object/);
  });

  it("treats events: null like no handlers (accepted before validation existed)", () => {
    expect(() => resolve({ events: null })).not.toThrow();
  });

  it("ignores undefined entries (optional handlers)", () => {
    expect(() =>
      resolve({ events: { "contact.created": undefined, "deal.won": undefined } }),
    ).not.toThrow();
  });

  it.each<[CrmEventName, Record<string, unknown>, RegExp]>([
    ["contact.created", { contacts: false, companies: true }, /"contacts" module/],
    ["contact.linked", { contacts: false, companies: true }, /"contacts" module/],
    ["company.created", {}, /"companies" module/],
    ["deal.won", {}, /"deals" module/],
    ["deal.lost", { companies: true }, /"deals" module/],
    [
      "deal.contactLinked",
      { contacts: false, deals: true, lifecycle: { models: pipeline } },
      /"contacts" module/,
    ],
    [
      "deal.contactUnlinked",
      { contacts: false, companies: true },
      /"deals" and "contacts" modules/,
    ],
    ["activity.created", {}, /"activities" module/],
    ["activity.tracked", {}, /"activities" module/],
    ["tag.assigned", {}, /"tags" module/],
    ["note.created", {}, /"notes" module/],
    ["note.deleted", { activities: true, tags: true }, /"notes" module/],
    ["lifecycle.stageChanged", { activities: true }, /lifecycle\.models is empty/],
  ])("rejects a %s handler when it can never fire (%o)", (event, options, message) => {
    const config = { ...options, events: { [event]: vi.fn() } };
    expect(() => resolve(config)).toThrow(CrmConfigurationError);
    expect(() => resolve(config)).toThrow(message);
  });

  it("accepts a handler for every emitted event when its modules are enabled", () => {
    const events = Object.fromEntries(
      Object.keys(CRM_EVENT_SOURCES).map((event) => [event, vi.fn()]),
    );
    expect(() =>
      crm({
        companies: true,
        deals: true,
        activities: true,
        tags: true,
        customAttributes: true,
        segments: true,
        notes: true,
        lifecycle: { models: { ...contactModel, ...pipeline } },
        events,
      }),
    ).not.toThrow();
  });

  it.each([
    ["deal.won", "won"],
    ["deal.lost", "lost"],
  ])(
    "rejects %s when no deal pipeline has a %s stage (the event cannot fire)",
    (event, outcome) => {
      const config = {
        deals: true,
        lifecycle: { models: openOnlyPipeline },
        events: { [event]: noop },
      };
      expect(() => resolve(config)).toThrow(CrmConfigurationError);
      expect(() => resolve(config)).toThrow(new RegExp(`outcome "${outcome}"`));
    },
  );

  it("accepts deal.won / deal.lost when any pipeline has the outcome", () => {
    const wonOnly = { sales: { entity: "deal", stages: ["open", { id: "won", outcome: "won" }] } };
    const models = { ...openOnlyPipeline, ...wonOnly };
    expect(() =>
      resolve({ deals: true, lifecycle: { models }, events: { "deal.won": noop } }),
    ).not.toThrow();
    expect(() =>
      resolve({ deals: true, lifecycle: { models }, events: { "deal.lost": noop } }),
    ).toThrow(/outcome "lost"/);
  });

  it("declares the expected source of every event (independent oracle)", () => {
    // Written from the emitters (src/modules/*/service.ts), not from the map:
    // a wrong or loosened source changes this table's comparison.
    expect(CRM_EVENT_SOURCES).toEqual({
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
    });
  });

  it("accepts lifecycle.stageChanged with any lifecycle model", () => {
    expect(() =>
      resolve({ lifecycle: { models: contactModel }, events: { "lifecycle.stageChanged": noop } }),
    ).not.toThrow();
  });
});

describe("module combinations: schema, endpoints and events agree with the toggles", () => {
  const toggles = [
    "contacts",
    "companies",
    "deals",
    "activities",
    "notes",
    "tags",
    "customAttributes",
    "segments",
  ] as const;
  const subjects = ["contacts", "companies", "deals"] as const;
  const table = {
    contacts: "crmContact",
    companies: "crmCompany",
    deals: "crmDeal",
    activities: "crmActivity",
    notes: "crmNote",
    tags: "crmTag",
    customAttributes: "crmAttributeDefinition",
    segments: "crmSegment",
  } as const;
  const endpoint = {
    contacts: "crmCreateContact",
    companies: "crmCreateCompany",
    deals: "crmCreateDeal",
    activities: "crmCreateActivity",
    notes: "crmCreateNote",
    tags: "crmCreateTag",
    customAttributes: "crmCreateAttribute",
    segments: "crmCreateSegment",
  } as const;

  const combinations = Array.from({ length: 2 ** toggles.length }, (_, mask) =>
    Object.fromEntries(toggles.map((id, bit) => [id, Boolean(mask & (1 << bit))])),
  ).filter((modules) => subjects.some((id) => modules[id])) as Record<
    (typeof toggles)[number],
    boolean
  >[];

  it.each(combinations)("%o", (modules) => {
    const base = { ...modules, lifecycle: modules.deals ? { models: pipeline } : {} };
    const plugin = crm(base as Parameters<typeof crm>[0]);
    const keys = Object.keys(plugin.endpoints);
    for (const id of toggles) {
      expect(table[id] in plugin.schema, `${id} table`).toBe(modules[id]);
      expect(keys.includes(endpoint[id]), `${id} endpoint`).toBe(modules[id]);
    }
    // Every note endpoint follows the notes toggle, and nothing else.
    const noteKeys = [
      "crmCreateNote",
      "crmGetNote",
      "crmListNotes",
      "crmUpdateNote",
      "crmDeleteNote",
    ];
    expect(
      keys.filter((key) => /Note/.test(key)),
      "note endpoints",
    ).toEqual(modules.notes ? noteKeys : []);
    // Server-only tracking is part of the activities module.
    expect(keys.includes("crmTrackActivity"), "tracking endpoint").toBe(modules.activities);
    // A contact's deals need both ends of the relationship.
    expect(keys.includes("crmListContactDeals"), "contact deals endpoint").toBe(
      modules.contacts && modules.deals,
    );
    for (const [event, source] of Object.entries(CRM_EVENT_SOURCES)) {
      const needed = source === "lifecycle" ? [] : "modules" in source ? source.modules : source;
      const emittable =
        needed.every((id) => modules[id]) && (source !== "lifecycle" || modules.deals);
      const attempt = () => resolve({ ...base, events: { [event]: () => {} } });
      if (emittable) expect(attempt, event).not.toThrow();
      else expect(attempt, event).toThrow(CrmConfigurationError);
    }
  });
});
