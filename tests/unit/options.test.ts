import { describe, expect, it } from "vitest";
import { CrmConfigurationError } from "../../src/core/errors";
import { DEFAULT_LIFECYCLE_STAGES, resolveCrmOptions } from "../../src/core/options";

describe("resolveCrmOptions", () => {
  it("enables only contacts by default", () => {
    const { modules } = resolveCrmOptions();
    expect(modules).toEqual({
      contacts: true,
      accounts: false,
      activities: false,
      notes: false,
      tags: false,
      customAttributes: false,
      segments: false,
    });
  });

  it("defaults lifecycle to the built-in stages and the first stage", () => {
    const { lifecycle } = resolveCrmOptions();
    expect(lifecycle.stages).toEqual(DEFAULT_LIFECYCLE_STAGES);
    expect(lifecycle.defaultStage).toBe("new");
  });

  it("rejects a defaultStage that is not a configured stage", () => {
    expect(() =>
      resolveCrmOptions({
        lifecycle: { stages: ["lead", "customer"], defaultStage: "vip" as "lead" },
      }),
    ).toThrow(CrmConfigurationError);
  });

  it("rejects duplicate stages", () => {
    expect(() => resolveCrmOptions({ lifecycle: { stages: ["lead", "lead"] } })).toThrow(
      CrmConfigurationError,
    );
  });
});
