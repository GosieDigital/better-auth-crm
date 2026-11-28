import type { DBAdapter, Session, User } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import { CRM_DEFAULT_SCOPE_ID, CrmConfigurationError, crm, crmOrganizationScope } from "../../src";
import {
  authorizeCrmList,
  crmSessionAccess,
  crmTrustedAccess,
  findCrmScopedPage,
} from "../../src/core/access";
import { getRequiredPlugins } from "../../src/core/compose";
import { crmListWhere } from "../../src/core/listing";
import { resolveCrmOptions } from "../../src/core/options";
import { isValidScopeId, resolveScopeOptions } from "../../src/core/scope";

const session = {
  user: { id: "u1" } as User,
  session: { id: "s1", activeOrganizationId: "org-1" } as Session & {
    activeOrganizationId?: string;
  },
};

function context(member: unknown = null) {
  const adapter = { findOne: vi.fn(async () => member) } as unknown as DBAdapter;
  return {
    headers: new Headers(),
    context: { adapter, session, hasPlugin: (id: string) => id === "organization" },
  };
}

describe("scope options", () => {
  it("defaults to single-scope mode", async () => {
    const scope = resolveScopeOptions(undefined);
    expect(scope.mode).toBe("single");
    expect(
      await scope.resolve({ session, headers: undefined, getOrganizationMember: async () => null }),
    ).toBe(CRM_DEFAULT_SCOPE_ID);
  });

  it.each([
    ["", false],
    ["x".repeat(256), false],
    [null, false],
    [42, false],
    ["workspace-1", true],
  ])("validates scope id %j", (value, valid) => {
    expect(isValidScopeId(value)).toBe(valid);
  });
});

describe("crmSessionAccess", () => {
  it("uses the resolver's scope", async () => {
    const options = resolveCrmOptions({ scope: { resolve: () => "ws-1" } });
    await expect(crmSessionAccess(context(), options)).resolves.toMatchObject({ scopeId: "ws-1" });
  });

  it.each([null, undefined, ""])("denies the request when the resolver returns %j", async (v) => {
    const options = resolveCrmOptions({ scope: { resolve: () => v } });
    await expect(crmSessionAccess(context(), options)).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { code: "SCOPE_NOT_RESOLVED" },
    });
  });

  it("passes the session and headers, never the request input", async () => {
    const resolve = vi.fn(() => "ws-1");
    const ctx = context();
    await crmSessionAccess(ctx, resolveCrmOptions({ scope: { resolve } }));
    const arg = resolve.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(Object.keys(arg[0]).sort()).toEqual(["getOrganizationMember", "headers", "session"]);
  });
});

describe("crmOrganizationScope", () => {
  it("resolves the active organization while the caller is a member", async () => {
    const options = resolveCrmOptions({ scope: crmOrganizationScope() });
    const member = { organizationId: "org-1", userId: "u1", role: "member" };
    await expect(crmSessionAccess(context(member), options)).resolves.toMatchObject({
      scopeId: "org-1",
    });
  });

  it("denies without membership or without an active organization", async () => {
    const options = resolveCrmOptions({ scope: crmOrganizationScope() });
    await expect(crmSessionAccess(context(null), options)).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
    const noActive = context({ organizationId: "org-1" });
    noActive.context.session = { ...session, session: { id: "s1" } as Session };
    await expect(crmSessionAccess(noActive, options)).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
  });
});

describe("crmTrustedAccess", () => {
  it("defaults to the default scope in single-scope mode and rejects other scopes", () => {
    const options = resolveCrmOptions({});
    expect(crmTrustedAccess(context(), options, undefined).scopeId).toBe(CRM_DEFAULT_SCOPE_ID);
    expect(crmTrustedAccess(context(), options, CRM_DEFAULT_SCOPE_ID).scopeId).toBe(
      CRM_DEFAULT_SCOPE_ID,
    );
    expect(() => crmTrustedAccess(context(), options, "other")).toThrow(
      expect.objectContaining({ body: expect.objectContaining({ code: "INVALID_SCOPE" }) }),
    );
  });

  it("requires an explicit scope when a resolver is configured", () => {
    const options = resolveCrmOptions({ scope: { resolve: () => "ws" } });
    expect(() => crmTrustedAccess(context(), options, undefined)).toThrow(
      expect.objectContaining({ body: expect.objectContaining({ code: "INVALID_SCOPE" }) }),
    );
    expect(crmTrustedAccess(context(), options, "ws-2").scopeId).toBe("ws-2");
  });
});

describe("scope in list queries", () => {
  it("is AND-ed with filters so filters cannot widen it", () => {
    const where = crmListWhere([{ field: "scopeId", value: "ws-1" }], { scopeId: "ws-2" });
    expect(where).toEqual([
      { field: "scopeId", value: "ws-1", connector: "AND" },
      { field: "scopeId", value: "ws-2", operator: "eq", connector: "AND" },
    ]);
  });
});

describe("findCrmScopedPage", () => {
  function access(rows: unknown[]) {
    const findMany = vi.fn(async () => rows);
    const adapter = { findMany } as unknown as DBAdapter;
    const ctx = { headers: undefined, context: { adapter, hasPlugin: () => false } };
    return { findMany, access: crmTrustedAccess(ctx, resolveCrmOptions({}), undefined) };
  }

  it("always prepends the scope and ANDs filters and extra clauses after it", async () => {
    const { findMany, access: a } = access([]);
    await findCrmScopedPage(a, await authorizeCrmList(a, "contact"), {
      filters: { scopeId: "other", ownerUserId: undefined },
      where: [{ field: "createdAt", operator: "gte", value: new Date(0) }],
      sortBy: { field: "createdAt", direction: "desc" },
    });
    const where = (findMany.mock.calls[0] as unknown as [{ where: unknown[] }])[0].where;
    expect(where[0]).toMatchObject({ field: "scopeId", value: CRM_DEFAULT_SCOPE_ID });
    expect(where.every((c) => (c as { connector: string }).connector === "AND")).toBe(true);
  });

  it("refuses OR clauses and rows of another scope", async () => {
    const { access: a } = access([{ id: "x", scopeId: "other" }]);
    const grant = await authorizeCrmList(a, "contact");
    const query = { sortBy: { field: "createdAt", direction: "desc" as const } };
    await expect(
      findCrmScopedPage(a, grant, {
        ...query,
        where: [{ field: "id", value: "x", connector: "OR" }],
      }),
    ).rejects.toThrow(/OR/);
    await expect(findCrmScopedPage(a, grant, query)).rejects.toThrow(/outside the scope/);
  });

  it("refuses a grant that authorizeCrmList did not issue for this access", async () => {
    const { findMany, access: a } = access([]);
    const { access: b } = access([]);
    const forged = { type: "contact" as const, where: [], matchesNothing: false };
    const sortBy = { field: "createdAt", direction: "desc" as const };
    await expect(findCrmScopedPage(a, forged, { sortBy })).rejects.toThrow(/list grant/);
    const other = await authorizeCrmList(b, "contact");
    await expect(findCrmScopedPage(a, other, { sortBy })).rejects.toThrow(/list grant/);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("scope configuration", () => {
  it("rejects a resolver that is not a function", () => {
    expect(() => crm({ scope: { resolve: "default" } as never })).toThrow(CrmConfigurationError);
  });

  it("requires the organization plugin only for the organization resolver", () => {
    expect(getRequiredPlugins(resolveCrmOptions({}))).toEqual([]);
    expect(getRequiredPlugins(resolveCrmOptions({ scope: { resolve: () => "t" } }))).toEqual([]);
    expect(getRequiredPlugins(resolveCrmOptions({ scope: crmOrganizationScope() }))).toEqual([
      "organization",
    ]);
  });
});
