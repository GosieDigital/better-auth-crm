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
const pipeline = { deal: { stages: ["open", "won", "lost"] } } as const;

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

  it.each(["note.created", "activity.tracked", "deal.wonn"])(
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
    ["tag.assigned", {}, /"tags" module/],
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
        lifecycle: { models: { ...contactModel, ...pipeline } },
        events,
      }),
    ).not.toThrow();
  });

  it("accepts lifecycle.stageChanged with any lifecycle model", () => {
    expect(() =>
      resolve({ lifecycle: { models: contactModel }, events: { "lifecycle.stageChanged": noop } }),
    ).not.toThrow();
  });
});
