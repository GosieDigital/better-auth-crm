import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
import { CRM_ERROR_CODES, CrmConfigurationError, crm } from "../../src";

describe("crm plugin registration", () => {
  it("registers with Better Auth and exposes its error codes", async () => {
    const auth = betterAuth({
      database: memoryAdapter({}),
      plugins: [crm()],
    });
    const ctx = await auth.$context;
    expect(ctx.hasPlugin("crm")).toBe(true);
    expect(auth.$ERROR_CODES.INVALID_SUBJECT).toEqual(CRM_ERROR_CODES.INVALID_SUBJECT);
  });

  it("fails initialization when accounts are enabled without the organization plugin", async () => {
    const auth = betterAuth({
      database: memoryAdapter({}),
      plugins: [crm({ accounts: true })],
    });
    await expect(auth.$context).rejects.toBeInstanceOf(CrmConfigurationError);
  });
});
