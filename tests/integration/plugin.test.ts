import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";
import { CRM_ERROR_CODES, CRM_MODELS, CrmConfigurationError, crm } from "../../src";

describe("crm plugin registration", () => {
  it("registers with Better Auth and exposes its error codes", async () => {
    const auth = betterAuth({
      database: memoryAdapter({}),
      plugins: [crm()],
    });
    const ctx = await auth.$context;
    expect(ctx.hasPlugin("crm")).toBe(true);
    expect(auth.$ERROR_CODES.SCOPE_NOT_RESOLVED).toEqual(CRM_ERROR_CODES.SCOPE_NOT_RESOLVED);
  });

  it("enables companies without the organization plugin (companies are CRM entities)", async () => {
    const auth = betterAuth({
      database: memoryAdapter({}),
      plugins: [crm({ companies: true })],
    });
    await expect(auth.$context).resolves.toBeDefined();
  });

  it("still validates the configuration", () => {
    expect(() => crm({ deals: true })).toThrow(CrmConfigurationError); // no pipeline
  });
});

describe("event handler failures", () => {
  it("never fail the write and are reported to Better Auth's logger", async () => {
    const log = vi.fn();
    const auth = betterAuth({
      database: memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
        crmContact: [],
        crmTag: [],
        crmContactTag: [],
      }),
      emailAndPassword: { enabled: true },
      logger: { log },
      plugins: [
        crm({
          tags: true,
          authorize: () => true,
          events: {
            "tag.created": () => {
              throw new Error("handler broke");
            },
          },
        }),
      ],
    });
    const response = await auth.api.signUpEmail({
      body: { email: "ops@example.com", password: "password1234", name: "Ops" },
      asResponse: true,
    });
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const tag = await auth.api.crmCreateTag({
      body: { name: "VIP" },
      headers: new Headers({ cookie }),
    });
    expect(tag.name).toBe("VIP");
    expect(log).toHaveBeenCalledWith(
      "error",
      expect.stringMatching(
        /^\[crm\] the "tag\.created" event handler threw \(event evt_[0-9a-f]{32}\)$/,
      ),
      expect.objectContaining({ message: "handler broke" }),
    );
  });
});

describe("Better Auth user deletion", () => {
  it("keeps contacts and clears their user references on adapters without foreign keys", async () => {
    const db = {
      user: [],
      session: [],
      account: [],
      verification: [],
      crmContact: [],
      crmCompany: [],
    };
    const auth = betterAuth({ database: memoryAdapter(db), plugins: [crm({ companies: true })] });
    const ctx = await auth.$context;
    const createUser = (email: string) =>
      ctx.adapter.create<Record<string, unknown>, { id: string }>({
        model: "user",
        data: { email, name: email, emailVerified: false },
      });
    const user = await createUser("alice@example.com");
    const other = await createUser("bob@example.com");
    const create = (data: Record<string, unknown>) =>
      ctx.adapter.create<Record<string, unknown>, { id: string }>({
        model: CRM_MODELS.contact,
        data: { scopeId: "default", firstName: "C", ...data },
      });
    const linked = await create({ linkedUserId: user.id });
    const owned = await create({ ownerUserId: user.id });
    const unrelated = await create({ linkedUserId: other.id, ownerUserId: other.id });

    await ctx.internalAdapter.deleteUser(user.id);

    const read = (id: string) =>
      ctx.adapter.findOne<Record<string, unknown>>({
        model: CRM_MODELS.contact,
        where: [{ field: "id", value: id }],
      });
    expect(await read(linked.id)).toMatchObject({ id: linked.id, linkedUserId: null });
    expect(await read(owned.id)).toMatchObject({ id: owned.id, ownerUserId: null });
    expect(await read(unrelated.id)).toMatchObject({
      linkedUserId: other.id,
      ownerUserId: other.id,
    });

    // Companies keep existing too; only the owner assignment is cleared.
    const ownedCompany = await ctx.adapter.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.company,
      data: { scopeId: "default", name: "Acme", ownerUserId: other.id },
    });
    await ctx.internalAdapter.deleteUser(other.id);
    expect(
      await ctx.adapter.findOne({
        model: CRM_MODELS.company,
        where: [{ field: "id", value: ownedCompany.id }],
      }),
    ).toMatchObject({ id: ownedCompany.id, ownerUserId: null });
  });
});
