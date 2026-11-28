import type { Session, User } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { crmStatements } from "../../src";
import {
  assertCrmAuthorized,
  type CrmAuthorizeContext,
  isCrmAuthorized,
} from "../../src/permissions/authorize";

const context: CrmAuthorizeContext = {
  action: "note:create",
  session: { user: { id: "u1" } as User, session: { id: "s1" } as Session },
  scope: "default",
  getOrganizationMember: async () => null,
};

describe("assertCrmAuthorized", () => {
  it("denies every action when no policy is configured", async () => {
    await expect(assertCrmAuthorized(undefined, context)).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
  });

  it("allows only an explicit `true`", async () => {
    await expect(assertCrmAuthorized(() => true, context)).resolves.toBeUndefined();
    await expect(assertCrmAuthorized(async () => false, context)).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
  });

  it.each([1, "true", {}, null, undefined])(
    "treats truthy non-boolean %j as a denial",
    async (value) => {
      const policy = (() => value) as unknown as () => boolean;
      await expect(isCrmAuthorized(policy, context)).resolves.toBe(false);
    },
  );

  it("propagates policy errors instead of allowing", async () => {
    const policy = () => {
      throw new Error("policy failure");
    };
    await expect(assertCrmAuthorized(policy, context)).rejects.toThrow("policy failure");
  });
});

describe("crmStatements", () => {
  it("separates listing from reading for addressable entities", () => {
    for (const resource of ["contact", "company", "deal", "activity", "note", "tag"] as const) {
      expect(crmStatements[resource]).toContain("read");
      expect(crmStatements[resource]).toContain("list");
    }
  });
});

describe("note statements", () => {
  it("governs notes with read, list, create, update and delete (no assign)", () => {
    expect([...crmStatements.note]).toEqual(["read", "list", "create", "update", "delete"]);
  });
});
