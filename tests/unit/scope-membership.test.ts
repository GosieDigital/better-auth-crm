import type { DBAdapter, Session, User } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import { CrmConfigurationError, crm, crmOrganizationScope } from "../../src";
import { assertCrmScopeUser, crmSessionAccess, crmTrustedAccess } from "../../src/core/access";
import { resolveCrmOptions } from "../../src/core/options";
import type { CrmScopeOptions } from "../../src/core/scope";

/**
 * `assertCrmScopeUser` (ADR 0026): an owner / linked-user reference must
 * exist **and** belong to the access's scope. The organization-backed
 * resolver is exercised against Better Auth's real organization plugin in
 * tests/integration/scope-membership.test.ts; here only its query shape.
 */

const caller = {
  user: { id: "caller" } as User,
  session: { id: "s1", activeOrganizationId: "org-1" } as Session & {
    activeOrganizationId?: string;
  },
};

/** A fake adapter whose `user` table holds `users` and `member` lookups return `member`. */
function fakeAdapter(users: string[], member: unknown = null) {
  const findOne = vi.fn(
    async ({ model, where }: { model: string; where: { value: unknown }[] }) => {
      if (model === "user") {
        const id = where[0]?.value;
        return users.includes(id as string) ? { id } : null;
      }
      if (model === "member") return member;
      return null;
    },
  );
  return { findOne, findMany: vi.fn(), count: vi.fn() } as unknown as DBAdapter & {
    findOne: typeof findOne;
  };
}

function context(adapter: DBAdapter) {
  return {
    headers: new Headers(),
    context: { adapter, session: caller, hasPlugin: (id: string) => id === "organization" },
  };
}

async function sessionAccess(scope: CrmScopeOptions | undefined, adapter: DBAdapter) {
  return crmSessionAccess(context(adapter), resolveCrmOptions(scope ? { scope } : {}));
}

const invalid = {
  status: "BAD_REQUEST",
  body: expect.objectContaining({ code: "INVALID_REFERENCE" }),
};
const owner = (userId: string) => ({ userId, reference: "owner" as const });

describe("assertCrmScopeUser", () => {
  it("single-scope mode: any existing user, never an unknown one", async () => {
    const adapter = fakeAdapter(["caller", "other"]);
    const access = await sessionAccess(undefined, adapter);
    await expect(assertCrmScopeUser(access, owner("other"))).resolves.toBeUndefined();
    await expect(assertCrmScopeUser(access, owner("missing"))).rejects.toMatchObject(invalid);
  });

  it("resolved scope without isUserInScope: only the calling user (fail closed)", async () => {
    const adapter = fakeAdapter(["caller", "other"]);
    const access = await sessionAccess({ resolve: () => "t-1" }, adapter);
    await expect(assertCrmScopeUser(access, owner("caller"))).resolves.toBeUndefined();
    await expect(
      assertCrmScopeUser(access, { userId: "caller", reference: "linkedUser" }),
    ).resolves.toBeUndefined();
    await expect(assertCrmScopeUser(access, owner("other"))).rejects.toMatchObject(invalid);
    await expect(assertCrmScopeUser(access, owner("missing"))).rejects.toMatchObject(invalid);
  });

  it("trusted callers have no 'self': a resolved scope without isUserInScope admits nobody", async () => {
    const adapter = fakeAdapter(["caller"]);
    const options = resolveCrmOptions({ scope: { resolve: () => "t-1" } });
    const access = crmTrustedAccess(context(adapter), options, "t-1");
    await expect(assertCrmScopeUser(access, owner("caller"))).rejects.toMatchObject(invalid);
  });

  it("asks isUserInScope with the target, scope, reference kind and the given adapter", async () => {
    const isUserInScope = vi.fn(() => true);
    const adapter = fakeAdapter(["caller", "other"]);
    const access = await sessionAccess({ resolve: () => "t-1", isUserInScope }, adapter);
    const trx = fakeAdapter(["other"]);
    await assertCrmScopeUser(access, { userId: "other", reference: "linkedUser" }, trx);
    expect(isUserInScope).toHaveBeenCalledWith({
      userId: "other",
      scopeId: "t-1",
      reference: "linkedUser",
      adapter: trx,
    });
    // Existence is read through the same (transaction) adapter.
    expect(trx.findOne).toHaveBeenCalledWith(expect.objectContaining({ model: "user" }));
    expect(adapter.findOne).not.toHaveBeenCalledWith(expect.objectContaining({ model: "user" }));
  });

  it("applies isUserInScope to the caller too, and never asks it about unknown users", async () => {
    const isUserInScope = vi.fn(() => false);
    const adapter = fakeAdapter(["caller"]);
    const access = await sessionAccess({ resolve: () => "t-1", isUserInScope }, adapter);
    await expect(assertCrmScopeUser(access, owner("caller"))).rejects.toMatchObject(invalid);
    isUserInScope.mockClear();
    await expect(assertCrmScopeUser(access, owner("missing"))).rejects.toMatchObject(invalid);
    expect(isUserInScope).not.toHaveBeenCalled();
  });

  it.each([["yes"], [1], [{}], [null], [undefined]])(
    "accepts only an exact true from isUserInScope (%j denies)",
    async (answer) => {
      const adapter = fakeAdapter(["caller", "other"]);
      const isUserInScope = (() => answer) as unknown as CrmScopeOptions["isUserInScope"];
      const access = await sessionAccess({ resolve: () => "t-1", isUserInScope }, adapter);
      await expect(assertCrmScopeUser(access, owner("other"))).rejects.toMatchObject(invalid);
    },
  );

  it("propagates a resolver error instead of treating it as membership", async () => {
    const adapter = fakeAdapter(["caller", "other"]);
    const access = await sessionAccess(
      {
        resolve: () => "t-1",
        isUserInScope: () => {
          throw new Error("membership backend down");
        },
      },
      adapter,
    );
    await expect(assertCrmScopeUser(access, owner("other"))).rejects.toThrow(
      "membership backend down",
    );
  });
});

describe("scope option validation", () => {
  it("rejects a non-function isUserInScope at configuration time", () => {
    expect(() => crm({ scope: { resolve: () => "x", isUserInScope: true as never } })).toThrow(
      CrmConfigurationError,
    );
  });

  it("keeps isUserInScope out of single-scope mode", () => {
    expect(resolveCrmOptions({}).scope.isUserInScope).toBeUndefined();
  });
});

describe("crmOrganizationScope().isUserInScope", () => {
  const { isUserInScope } = crmOrganizationScope();
  if (!isUserInScope) throw new Error("crmOrganizationScope must implement isUserInScope");

  it("reads the target user's own member row in the scope's organization", async () => {
    const adapter = fakeAdapter([], { userId: "u2", organizationId: "org-1" });
    await expect(
      isUserInScope({ userId: "u2", scopeId: "org-1", reference: "owner", adapter }),
    ).resolves.toBe(true);
    expect(adapter.findOne).toHaveBeenCalledWith({
      model: "member",
      where: [
        { field: "userId", value: "u2" },
        { field: "organizationId", value: "org-1" },
      ],
    });
  });

  it("denies without a member row, or with a row that is not the target's", async () => {
    for (const row of [
      null,
      { userId: "caller", organizationId: "org-1" },
      { userId: "u2", organizationId: "org-2" },
    ]) {
      const adapter = fakeAdapter([], row);
      await expect(
        isUserInScope({ userId: "u2", scopeId: "org-1", reference: "linkedUser", adapter }),
      ).resolves.toBe(false);
    }
  });
});
