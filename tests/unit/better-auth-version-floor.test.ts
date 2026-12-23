import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
import { CrmConfigurationError, crm } from "../../src";
import {
  CRM_BETTER_AUTH_VERSION_ERROR,
  CRM_MIN_BETTER_AUTH_VERSION,
  isSupportedBetterAuthVersion,
} from "../../src/core/better-auth-version";
import { installedBetterAuthVersion } from "../helpers/better-auth-version";

// P-6: the plugin refuses Better Auth < 1.7.16 at initialization. The check
// reads `AuthContext.version` (core/better-auth-version.ts).

/** Runs only the plugin's `init` with a context that reports `version`. */
async function initWith(version: unknown) {
  const plugin = crm();
  return plugin.init({ version } as unknown as Parameters<typeof plugin.init>[0]);
}

describe("Better Auth version floor", () => {
  it("is 1.7.16, the floor of the peer range", async () => {
    expect(CRM_MIN_BETTER_AUTH_VERSION).toBe("1.7.16");
    const { readFileSync } = await import("node:fs");
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    expect(pkg.peerDependencies["better-auth"]).toBe(">=1.7.16 <1.8.0 || >=1.8.0-beta.11 <1.8.0");
  });

  it.each([
    ["1.7.16", true],
    ["1.7.17", true],
    ["1.7.28", true],
    ["1.7.28+build.5", true],
    ["1.8.0-beta.11", true],
    ["1.8.0", true],
    ["2.0.0", true],
    ["1.7.15", false],
    ["1.7.16-beta.1", false],
    ["1.7.2", false],
    ["1.7.1", false],
    ["1.7.0", false],
    ["1.7.0-rc.3", false],
    ["1.6.35", false],
    ["1.6.0", false],
    ["0.9.99", false],
    ["", false],
    ["1.7", false],
    ["v1.7.16", false],
    ["latest", false],
    [undefined, false],
    [null, false],
    [1716, false],
  ])("isSupportedBetterAuthVersion(%j) is %s", (version, expected) => {
    expect(isSupportedBetterAuthVersion(version)).toBe(expected);
  });

  it.each(["1.7.15", "1.7.0", "1.6.35", "1.6.0", undefined, "garbage"])(
    "init refuses Better Auth %j with the fixed error",
    async (version) => {
      const error = await initWith(version).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(CrmConfigurationError);
      expect((error as Error).message).toBe(CRM_BETTER_AUTH_VERSION_ERROR);
    },
  );

  it("the fixed error names no version, path or configuration value", () => {
    expect(CRM_BETTER_AUTH_VERSION_ERROR).toBe(
      "crm(): this version of the CRM requires Better Auth 1.7.16 or later; refusing to start. " +
        "Upgrade better-auth (docs/architecture/better-auth-compatibility.md).",
    );
  });

  it("the installed Better Auth passes, and its context reports that version", async () => {
    const installed = installedBetterAuthVersion();
    expect(isSupportedBetterAuthVersion(installed)).toBe(true);
    const auth = betterAuth({
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
      plugins: [crm()],
    });
    const ctx = await auth.$context;
    expect(ctx.version).toBe(installed);
  });
});
