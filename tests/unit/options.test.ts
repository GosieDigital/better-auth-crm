import { describe, expect, it } from "vitest";
import { CrmConfigurationError } from "../../src/core/errors";
import { resolveCrmOptions } from "../../src/core/options";

describe("resolveCrmOptions", () => {
  it("enables only contacts by default and configures no lifecycle", () => {
    const resolved = resolveCrmOptions();
    expect(resolved.modules).toEqual({
      contacts: true,
      companies: false,
      deals: false,
      activities: false,
      notes: false,
      tags: false,
      customAttributes: false,
      segments: false,
      webhooks: false,
    });
    expect(resolved.webhooks).toBeNull();
    expect(resolved.lifecycle.models).toEqual({});
    expect(resolved.lifecycle.recordTransitions).toBe(true);
  });

  it("binds reserved model keys to contacts/companies and other keys to deal pipelines", () => {
    const { lifecycle } = resolveCrmOptions({
      companies: true,
      deals: true,
      lifecycle: {
        models: {
          contact: { stages: ["lead", "customer"] },
          company: { stages: ["prospect", "active"] },
          sales: { stages: ["open", "won"] },
          renewals: { stages: ["due", "renewed"], entity: "deal" },
        },
      },
    });
    expect(lifecycle.models.contact?.entity).toBe("contact");
    expect(lifecycle.models.company?.entity).toBe("company");
    expect(lifecycle.pipelines).toEqual(["sales", "renewals"]);
  });

  it("rejects lifecycle models whose entity module is disabled", () => {
    expect(() =>
      resolveCrmOptions({ lifecycle: { models: { company: { stages: ["a"] } } } }),
    ).toThrow(/"companies" module is disabled/);
    expect(() => resolveCrmOptions({ lifecycle: { models: { deal: { stages: ["a"] } } } })).toThrow(
      /"deals" module is disabled/,
    );
  });

  // Regression: a non-function policy (e.g. `crmAccessControl` passed by
  // mistake) was accepted and failed every request with a 500.
  it("rejects an authorize option that is not a function", () => {
    for (const authorize of [true, {}, "admin"]) {
      expect(() => resolveCrmOptions({ authorize: authorize as never })).toThrow(
        /authorize must be a function/,
      );
    }
    expect(resolveCrmOptions({ authorize: undefined }).authorize).toBeUndefined();
    expect(resolveCrmOptions({ authorize: null as never }).authorize).toBeNull();
  });

  it("requires a pipeline when deals are enabled", () => {
    expect(() => resolveCrmOptions({ deals: true })).toThrow(CrmConfigurationError);
  });
});
