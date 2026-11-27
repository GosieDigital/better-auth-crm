import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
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

  it("enables accounts without the organization plugin (accounts are CRM entities)", async () => {
    const auth = betterAuth({
      database: memoryAdapter({}),
      plugins: [crm({ accounts: true })],
    });
    await expect(auth.$context).resolves.toBeDefined();
  });

  it("still validates the configuration", () => {
    expect(() => crm({ customAttributes: true })).toThrow(CrmConfigurationError);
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
      crmAccount: [],
    };
    const auth = betterAuth({ database: memoryAdapter(db), plugins: [crm({ accounts: true })] });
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

    // Accounts keep existing too; only the owner assignment is cleared.
    const ownedAccount = await ctx.adapter.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.account,
      data: { scopeId: "default", name: "Acme", ownerUserId: other.id },
    });
    await ctx.internalAdapter.deleteUser(other.id);
    expect(
      await ctx.adapter.findOne({
        model: CRM_MODELS.account,
        where: [{ field: "id", value: ownedAccount.id }],
      }),
    ).toMatchObject({ id: ownedAccount.id, ownerUserId: null });
  });
});
