import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { organization } from "better-auth/plugins";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import {
  CRM_ACTIVITY_TYPES,
  CRM_ERROR_CODES,
  CRM_MODELS,
  type CrmAuthorize,
  type CrmScopeOptions,
  type CrmScopeUserContext,
  crm,
  crmOrganizationScope,
} from "../../src";
import { createCrmTestInstance } from "../helpers/test-instance";

/**
 * Audit F4: every Better Auth user a CRM write stores as an owner or a
 * contact's linked user must belong to the request's scope, not merely
 * exist. Runs on SQLite and the memory adapter; organization-backed cases
 * use Better Auth's real organization plugin and `member` records.
 */

const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const modules = { contacts: true, companies: true, deals: true, activities: true } as const;
const allowAll: CrmAuthorize = () => true;

type Kind = "sqlite" | "memory";
type Row = { id: string; ownerUserId?: string | null; linkedUserId?: string | null } & Record<
  string,
  unknown
>;
type Call = (input: unknown) => Promise<unknown>;
// biome-ignore lint/suspicious/noExplicitAny: plugins of different shapes
type AnyPlugin = any;

interface User {
  id: string;
  headers: Headers;
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status: unknown; body: { code: string; message: string } },
  );
  return { status: error.status, code: error.body.code, message: error.body.message };
}

const INVALID = {
  status: "BAD_REQUEST",
  code: CRM_ERROR_CODES.INVALID_REFERENCE.code,
  message: CRM_ERROR_CODES.INVALID_REFERENCE.message,
};
const FORBIDDEN = {
  status: "FORBIDDEN",
  code: CRM_ERROR_CODES.FORBIDDEN.code,
  message: CRM_ERROR_CODES.FORBIDDEN.message,
};

/** A Better Auth instance with the given plugins on SQLite or the memory adapter. */
async function instance(kind: Kind, plugins: AnyPlugin[]) {
  let auth: { api: Record<string, Call>; $context: Promise<unknown> };
  if (kind === "sqlite") {
    auth = (await createCrmTestInstance("sqlite", { plugins })).auth as unknown as typeof auth;
  } else {
    const tables: Record<string, Record<string, unknown>[]> = {
      user: [],
      session: [],
      account: [],
      verification: [],
    };
    for (const plugin of plugins) {
      for (const table of Object.keys(plugin.schema ?? {})) tables[table] ??= [];
    }
    auth = betterAuth({
      database: memoryAdapter(tables),
      emailAndPassword: { enabled: true },
      plugins,
    }) as unknown as typeof auth;
  }
  const context = (await auth.$context) as {
    adapter: DBAdapter;
    internalAdapter: { deleteUser: (id: string) => Promise<void> };
  };
  async function signUp(email: string): Promise<User> {
    const response = (await auth.api.signUpEmail?.({
      body: { email, password: "password1234", name: email },
      asResponse: true,
    })) as Response;
    const body = (await response.clone().json()) as { user: { id: string } };
    const headers = new Headers({
      cookie: response.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";")[0])
        .join("; "),
    });
    return { id: body.user.id, headers };
  }
  const call = <T = Row>(name: string, body: Record<string, unknown>, headers: Headers) =>
    (auth.api[name] as Call)({ body, headers }) as Promise<T>;
  const list = (name: string, headers: Headers) =>
    (auth.api[name] as Call)({ query: {}, headers }) as Promise<{ items: Row[] }>;
  return { auth, db: context.adapter, context, signUp, call, list };
}

/**
 * Every public write that stores a user reference, as `(userId) → promise`.
 * Update paths act on a fresh unassigned record. `stored` reads back the
 * field the write targets, to prove nothing was written on rejection.
 */
function writePaths(env: Awaited<ReturnType<typeof instance>>, headers: Headers) {
  const { call, db } = env;
  const read = async (model: string, id: string, field: "ownerUserId" | "linkedUserId") =>
    (await db.findOne<Row>({ model, where: [{ field: "id", value: id }] }))?.[field] ?? null;
  type Path = {
    name: string;
    run: (userId: string) => Promise<unknown>;
    /** Value of the target field after the call; `undefined` for creates. */
    after?: () => Promise<string | null>;
    model: string;
  };
  const updatePath = async (
    name: string,
    model: string,
    create: () => Promise<Row>,
    update: (id: string, userId: string) => Promise<unknown>,
    field: "ownerUserId" | "linkedUserId" = "ownerUserId",
  ): Promise<Path> => {
    const record = await create();
    return {
      name,
      model,
      run: (userId) => update(record.id, userId),
      after: () => read(model, record.id, field),
    };
  };
  return async (): Promise<Path[]> => [
    {
      name: "contact create (owner)",
      model: CRM_MODELS.contact,
      run: (u) => call("crmCreateContact", { firstName: "C", ownerUserId: u }, headers),
    },
    {
      name: "contact create (linked user)",
      model: CRM_MODELS.contact,
      run: (u) => call("crmCreateContact", { firstName: "C", linkedUserId: u }, headers),
    },
    await updatePath(
      "contact update (owner)",
      CRM_MODELS.contact,
      () => call("crmCreateContact", { firstName: "C" }, headers),
      (id, u) => call("crmUpdateContact", { contactId: id, ownerUserId: u }, headers),
    ),
    await updatePath(
      "contact link",
      CRM_MODELS.contact,
      () => call("crmCreateContact", { firstName: "C" }, headers),
      (id, u) => call("crmLinkContactUser", { contactId: id, userId: u }, headers),
      "linkedUserId",
    ),
    {
      name: "company create",
      model: CRM_MODELS.company,
      run: (u) => call("crmCreateCompany", { name: "Co", ownerUserId: u }, headers),
    },
    await updatePath(
      "company update",
      CRM_MODELS.company,
      () => call("crmCreateCompany", { name: "Co" }, headers),
      (id, u) => call("crmUpdateCompany", { companyId: id, ownerUserId: u }, headers),
    ),
    {
      name: "deal create",
      model: CRM_MODELS.deal,
      run: (u) => call("crmCreateDeal", { name: "D", ownerUserId: u }, headers),
    },
    await updatePath(
      "deal update",
      CRM_MODELS.deal,
      () => call("crmCreateDeal", { name: "D" }, headers),
      (id, u) => call("crmUpdateDeal", { dealId: id, ownerUserId: u }, headers),
    ),
    {
      name: "activity create",
      model: CRM_MODELS.activityRecord,
      run: (u) => call("crmCreateActivity", { type: "call", title: "A", ownerUserId: u }, headers),
    },
    await updatePath(
      "activity update",
      CRM_MODELS.activityRecord,
      () => call("crmCreateActivity", { type: "call", title: "A" }, headers),
      (id, u) => call("crmUpdateActivity", { activityId: id, ownerUserId: u }, headers),
    ),
  ];
}

/**
 * Asserts that `userId` is accepted on every path. A user links to at most one
 * contact per scope, so links are cleared between paths.
 */
async function expectAdmittedEverywhere(
  env: Awaited<ReturnType<typeof instance>>,
  headers: Headers,
  userId: string,
) {
  const paths = await writePaths(env, headers)();
  for (const path of paths) {
    await expect(path.run(userId), path.name).resolves.toBeTruthy();
    if (path.after) expect(await path.after(), path.name).toBe(userId);
    await env.db.updateMany({
      model: CRM_MODELS.contact,
      where: [{ field: "linkedUserId", value: userId }],
      update: { linkedUserId: null },
    });
  }
}

/** Asserts that `userId` is rejected on every path without any write. */
async function expectRejectedEverywhere(
  env: Awaited<ReturnType<typeof instance>>,
  headers: Headers,
  userId: string,
  expected: { status: string; code: string; message: string } = INVALID,
) {
  const paths = await writePaths(env, headers)();
  for (const path of paths) {
    const before = await env.db.count({ model: path.model });
    const outcome = await rejection(path.run(userId));
    expect(outcome, path.name).toEqual(expected);
    expect(await env.db.count({ model: path.model }), path.name).toBe(before);
    if (path.after) expect(await path.after(), path.name).toBeNull();
  }
}

describe.each(["sqlite", "memory"] as const)(
  "scope membership of user references on %s",
  (kind) => {
    describe("organization scope (Better Auth organization plugin)", () => {
      async function setup(authorize: CrmAuthorize = allowAll) {
        const env = await instance(kind, [
          organization(),
          crm({ ...modules, lifecycle, authorize, scope: crmOrganizationScope() }),
        ]);
        const { auth, signUp } = env;
        const staff = await signUp("staff@a.example");
        const orgA = (await auth.api.createOrganization?.({
          body: { name: "A", slug: "org-a" },
          headers: staff.headers,
        })) as { id: string };
        const alice = await signUp("alice@a.example");
        await auth.api.addMember?.({
          body: { userId: alice.id, role: "member", organizationId: orgA.id },
        });
        // Bob belongs to organization B only; the outsider to no organization.
        const bob = await signUp("bob@b.example");
        const orgB = (await auth.api.createOrganization?.({
          body: { name: "B", slug: "org-b" },
          headers: bob.headers,
        })) as { id: string };
        const outsider = await signUp("outsider@x.example");
        return { ...env, staff, alice, bob, outsider, orgA, orgB };
      }

      it("assigns and links members of the active organization on every write path", async () => {
        const env = await setup();
        await expectAdmittedEverywhere(env, env.staff.headers, env.alice.id);
        // The caller is a member too.
        await expect(
          env.call(
            "crmCreateContact",
            { firstName: "Me", ownerUserId: env.staff.id },
            env.staff.headers,
          ),
        ).resolves.toMatchObject({ ownerUserId: env.staff.id, scopeId: env.orgA.id });
      });

      it("rejects users of another organization and unknown users identically, writing nothing", async () => {
        const env = await setup();
        for (const userId of [env.bob.id, env.outsider.id, "missing-user"]) {
          await expectRejectedEverywhere(env, env.staff.headers, userId);
        }
      });

      it("checks membership per scope: a member of A cannot be assigned in B", async () => {
        const env = await setup();
        // Bob's active organization is B.
        await expectRejectedEverywhere(env, env.bob.headers, env.alice.id);
        await expect(
          env.call(
            "crmCreateContact",
            { firstName: "B", ownerUserId: env.bob.id },
            env.bob.headers,
          ),
        ).resolves.toMatchObject({ ownerUserId: env.bob.id, scopeId: env.orgB.id });
        // Bob's records stay invisible to organization A.
        const page = await env.list("crmListContacts", env.staff.headers);
        expect(page.items).toEqual([]);
      });

      it("authorizes the action before checking membership", async () => {
        const denyAssign: CrmAuthorize = ({ action }) =>
          !action.endsWith(":assign") && action !== "contact:link";
        const env = await setup(denyAssign);
        for (const userId of [env.alice.id, env.bob.id, "missing-user"]) {
          await expectRejectedEverywhere(env, env.staff.headers, userId, FORBIDDEN);
        }
      });

      it("re-reads membership on every write; unassigning, unlinking and user cleanup are never blocked", async () => {
        const env = await setup();
        const { call, db, staff, alice } = env;
        const h = staff.headers;
        const contact = await call(
          "crmCreateContact",
          { firstName: "C", ownerUserId: alice.id, linkedUserId: alice.id },
          h,
        );
        const company = await call("crmCreateCompany", { name: "Co", ownerUserId: alice.id }, h);
        const deal = await call("crmCreateDeal", { name: "D", ownerUserId: alice.id }, h);
        const activity = await call(
          "crmCreateActivity",
          { type: "task", title: "T", ownerUserId: alice.id },
          h,
        );

        // Alice leaves organization A.
        await db.deleteMany({ model: "member", where: [{ field: "userId", value: alice.id }] });
        await expectRejectedEverywhere(env, h, alice.id);

        // Existing references are not re-validated on reads (no per-row lookups).
        const page = await env.list("crmListContacts", h);
        expect(page.items.map((c) => c.ownerUserId)).toContain(alice.id);
        // Unrelated edits of records she still owns keep working.
        await expect(
          call("crmUpdateContact", { contactId: contact.id, jobTitle: "CTO" }, h),
        ).resolves.toMatchObject({ jobTitle: "CTO", ownerUserId: alice.id });

        // Clearing references needs no membership.
        await expect(
          call("crmUpdateContact", { contactId: contact.id, ownerUserId: null }, h),
        ).resolves.toMatchObject({ ownerUserId: null });
        await expect(
          call("crmUnlinkContactUser", { contactId: contact.id }, h),
        ).resolves.toMatchObject({ linkedUserId: null });
        await expect(
          call("crmUpdateCompany", { companyId: company.id, ownerUserId: null }, h),
        ).resolves.toMatchObject({ ownerUserId: null });
        await expect(
          call("crmUpdateActivity", { activityId: activity.id, ownerUserId: null }, h),
        ).resolves.toMatchObject({ ownerUserId: null });

        // Deleting the (no longer member) user clears the remaining reference.
        await env.context.internalAdapter.deleteUser(alice.id);
        const storedDeal = await db.findOne<Row>({
          model: CRM_MODELS.deal,
          where: [{ field: "id", value: deal.id }],
        });
        expect(storedDeal).toMatchObject({ id: deal.id });
        expect(storedDeal?.ownerUserId ?? null).toBeNull();
      });

      it("records the authenticated caller as actor without a membership check, and keeps it", async () => {
        const env = await setup();
        const { call, db, alice, staff } = env;
        await call("setActiveOrganization", { organizationId: env.orgA.id }, alice.headers);
        const contact = await call("crmCreateContact", { firstName: "Mine" }, alice.headers);
        const entries = () =>
          db.findMany<{ type: string; actorUserId: string | null }>({
            model: CRM_MODELS.activity,
            where: [{ field: "contactId", value: contact.id }],
          });
        expect(await entries()).toEqual([
          expect.objectContaining({
            type: CRM_ACTIVITY_TYPES.contactCreated,
            actorUserId: alice.id,
          }),
        ]);

        // After Alice leaves, she can no longer act in A, but history keeps her as actor.
        await db.deleteMany({ model: "member", where: [{ field: "userId", value: alice.id }] });
        await expect(
          rejection(call("crmCreateContact", { firstName: "x" }, alice.headers)),
        ).resolves.toMatchObject({ code: CRM_ERROR_CODES.SCOPE_NOT_RESOLVED.code });
        await call("crmUpdateContact", { contactId: contact.id, jobTitle: "x" }, staff.headers);
        const actors = (await entries()).map((e) => [e.type, e.actorUserId]);
        expect(actors).toEqual(
          expect.arrayContaining([
            [CRM_ACTIVITY_TYPES.contactCreated, alice.id],
            [CRM_ACTIVITY_TYPES.contactUpdated, staff.id],
          ]),
        );
      });
    });

    describe("custom scope with isUserInScope", () => {
      /** Application tenancy: user → tenant, and customers (not staff) per tenant. */
      async function setup(
        isUserInScope?: (context: CrmScopeUserContext, staff: Map<string, string>) => unknown,
      ) {
        const staffOf = new Map<string, string>();
        const resolver = vi.fn((context: CrmScopeUserContext) =>
          isUserInScope
            ? isUserInScope(context, staffOf)
            : staffOf.get(context.userId) === context.scopeId,
        );
        const scope: CrmScopeOptions = {
          resolve: ({ session }) => staffOf.get(session.user.id) ?? null,
          isUserInScope: resolver as CrmScopeOptions["isUserInScope"],
        };
        const env = await instance(kind, [
          crm({ ...modules, lifecycle, authorize: allowAll, scope }),
        ]);
        const join = async (email: string, tenant: string | null) => {
          const user = await env.signUp(email);
          if (tenant) staffOf.set(user.id, tenant);
          return user;
        };
        const alice = await join("alice@a.example", "tenant-a");
        const alice2 = await join("alice2@a.example", "tenant-a");
        const bob = await join("bob@b.example", "tenant-b");
        const customer = await join("customer@a.example", null);
        return { ...env, resolver, staffOf, alice, alice2, bob, customer };
      }

      it("admits exactly the users the resolver accepts, on every path", async () => {
        const env = await setup();
        await expectAdmittedEverywhere(env, env.alice.headers, env.alice2.id);
        for (const userId of [env.bob.id, env.customer.id, "missing-user"]) {
          await expectRejectedEverywhere(env, env.alice.headers, userId);
        }
      });

      it("passes the target, the scope, the reference kind and the write's adapter", async () => {
        const env = await setup();
        const { call, resolver, alice, alice2 } = env;
        await call(
          "crmCreateContact",
          { firstName: "C", ownerUserId: alice2.id, linkedUserId: alice2.id },
          alice.headers,
        );
        const contexts = resolver.mock.calls.map(([context]) => context);
        // Each reference is checked before the write and again inside its transaction.
        expect(contexts.map((c) => [c.userId, c.scopeId, c.reference])).toEqual([
          [alice2.id, "tenant-a", "owner"],
          [alice2.id, "tenant-a", "linkedUser"],
          [alice2.id, "tenant-a", "owner"],
          [alice2.id, "tenant-a", "linkedUser"],
        ]);
        for (const context of contexts) expect(typeof context.adapter.findOne).toBe("function");
        // Unknown users never reach the resolver: existence is checked first.
        resolver.mockClear();
        await rejection(
          call("crmCreateContact", { firstName: "C", ownerUserId: "nope" }, alice.headers),
        );
        expect(resolver).not.toHaveBeenCalled();
      });

      it("lets a scope treat owners and linked users differently", async () => {
        // Customers of a tenant may be linked to their contact, but never own records.
        const customers = new Map<string, string>();
        const env = await setup(
          ({ userId, scopeId, reference }, staff) =>
            staff.get(userId) === scopeId ||
            (reference === "linkedUser" && customers.get(userId) === scopeId),
        );
        const { call, alice, customer } = env;
        customers.set(customer.id, "tenant-a");
        await expect(
          call("crmCreateContact", { firstName: "C", linkedUserId: customer.id }, alice.headers),
        ).resolves.toMatchObject({ linkedUserId: customer.id });
        const other = await call("crmCreateContact", { firstName: "D" }, alice.headers);
        await expect(
          rejection(
            call(
              "crmUpdateContact",
              { contactId: other.id, ownerUserId: customer.id },
              alice.headers,
            ),
          ),
        ).resolves.toEqual(INVALID);
        await expect(
          rejection(call("crmCreateDeal", { name: "D", ownerUserId: customer.id }, alice.headers)),
        ).resolves.toEqual(INVALID);
      });

      it.each([["yes"], [1], [{}], [null], [undefined], [false]])(
        "fails closed unless the resolver returns exactly true (%j)",
        async (answer) => {
          const env = await setup(() => answer);
          await expectRejectedEverywhere(env, env.alice.headers, env.alice2.id);
        },
      );

      it("re-validates membership at the write boundary (membership removed in between)", async () => {
        let calls = 0;
        // In scope when first checked, gone when re-checked inside the transaction.
        const env = await setup(({ userId, scopeId }, staff) => {
          calls += 1;
          return calls % 2 === 1 && staff.get(userId) === scopeId;
        });
        await expectRejectedEverywhere(env, env.alice.headers, env.alice2.id);
        // Every one of the 10 writes passed the first check and failed the re-check
        // inside its transaction.
        expect(calls).toBe(20);
        const entries = await env.db.findMany<{ type: string }>({ model: CRM_MODELS.activity });
        // Nothing of the rejected writes was recorded (only the update fixtures' creations).
        expect(entries.every((e) => e.type.endsWith(".created"))).toBe(true);
      });

      it("never consults the resolver when a reference is cleared", async () => {
        const env = await setup();
        const { call, resolver, alice, alice2 } = env;
        const contact = await call(
          "crmCreateContact",
          { firstName: "C", ownerUserId: alice2.id, linkedUserId: alice2.id },
          alice.headers,
        );
        resolver.mockClear();
        env.staffOf.delete(alice2.id); // alice2 left the tenant
        await expect(
          call("crmUpdateContact", { contactId: contact.id, ownerUserId: null }, alice.headers),
        ).resolves.toMatchObject({ ownerUserId: null });
        await expect(
          call("crmUnlinkContactUser", { contactId: contact.id }, alice.headers),
        ).resolves.toMatchObject({ linkedUserId: null });
        expect(resolver).not.toHaveBeenCalled();
      });
    });

    describe("custom scope without isUserInScope (fail closed)", () => {
      async function setup() {
        const tenantOf = new Map<string, string>();
        const env = await instance(kind, [
          crm({
            ...modules,
            lifecycle,
            authorize: allowAll,
            scope: { resolve: ({ session }) => tenantOf.get(session.user.id) ?? null },
          }),
        ]);
        const join = async (email: string, tenant: string) => {
          const user = await env.signUp(email);
          tenantOf.set(user.id, tenant);
          return user;
        };
        const alice = await join("alice@a.example", "tenant-a");
        const alice2 = await join("alice2@a.example", "tenant-a");
        const bob = await join("bob@b.example", "tenant-b");
        return { ...env, alice, alice2, bob };
      }

      it("admits only the calling user", async () => {
        const env = await setup();
        await expectAdmittedEverywhere(env, env.alice.headers, env.alice.id);
      });

      it("rejects every other user — same tenant, other tenant or unknown — identically", async () => {
        const env = await setup();
        for (const userId of [env.alice2.id, env.bob.id, "missing-user"]) {
          await expectRejectedEverywhere(env, env.alice.headers, userId);
        }
      });

      it("still allows unassignment", async () => {
        const env = await setup();
        const { call, alice } = env;
        const contact = await call(
          "crmCreateContact",
          { firstName: "C", ownerUserId: alice.id, linkedUserId: alice.id },
          alice.headers,
        );
        await expect(
          call("crmUpdateContact", { contactId: contact.id, ownerUserId: null }, alice.headers),
        ).resolves.toMatchObject({ ownerUserId: null });
        await expect(
          call("crmUnlinkContactUser", { contactId: contact.id }, alice.headers),
        ).resolves.toMatchObject({ linkedUserId: null });
      });
    });

    describe("single-scope mode (no scope option)", () => {
      it("keeps its behavior: every existing user is in the one CRM; unknown users are rejected", async () => {
        const env = await instance(kind, [crm({ ...modules, lifecycle, authorize: allowAll })]);
        const caller = await env.signUp("ceo@corp.example");
        const rep = await env.signUp("rep@corp.example");
        await expectAdmittedEverywhere(env, caller.headers, rep.id);
        await expectRejectedEverywhere(env, caller.headers, "missing-user");
      });
    });
  },
);
