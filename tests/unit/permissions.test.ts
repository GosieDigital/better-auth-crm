import type { Session, User } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { assertCrmAuthorized, type CrmAuthorizeContext } from "../../src/permissions/authorize";

const context: CrmAuthorizeContext = {
  action: "note:create",
  session: { user: { id: "u1" } as User, session: { id: "s1" } as Session },
  subject: { userId: "u2" },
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
});
