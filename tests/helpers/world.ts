import type { BetterAuthPlugin } from "better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { DBAdapter } from "better-auth/types";
import { createCrmTestInstance, type TestKind } from "./test-instance";

const PASSWORD = "password1234";

/** A signed-up user and the headers of their session. */
export interface WorldUser {
  id: string;
  headers: Headers;
}

/**
 * One Better Auth instance with `plugin`, on a configured database (`kind`)
 * or on the in-process memory adapter (no foreign keys, no transactions), so
 * suites run the same test code on both. `Auth` is the caller's type carrier
 * for `auth.api` (the instance is created from `plugin`, which matches it).
 *
 * - `signUp(email)`: creates a user with a session; returns its id and headers.
 * - `deleteUser(id)`: deletes a user through Better Auth (runs its hooks).
 */
export async function createCrmWorld<Auth>(
  kind: TestKind,
  plugin: BetterAuthPlugin,
): Promise<{
  auth: Auth;
  db: DBAdapter;
  signUp: (email: string) => Promise<WorldUser>;
  deleteUser: (id: string) => Promise<void>;
}> {
  if (kind !== "memory") {
    const instance = await createCrmTestInstance(kind, { plugins: [plugin] });
    const ctx = await instance.auth.$context;
    const api = instance.auth.api as unknown as {
      signUpEmail: (input: { body: Record<string, string> }) => Promise<unknown>;
    };
    return {
      auth: instance.auth as unknown as Auth,
      db: instance.db as unknown as DBAdapter,
      signUp: async (email) => {
        await api.signUpEmail({ body: { email, password: PASSWORD, name: email } });
        const { headers, res } = await instance.signInWithUser(email, PASSWORD);
        return { id: res.user.id, headers };
      },
      deleteUser: (id) => ctx.internalAdapter.deleteUser(id),
    };
  }
  const tables: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  for (const table of Object.keys(plugin.schema ?? {})) tables[table] = [];
  const auth = betterAuth({
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    plugins: [plugin],
  });
  const ctx = await auth.$context;
  return {
    auth: auth as unknown as Auth,
    db: ctx.adapter as unknown as DBAdapter,
    signUp: async (email) => {
      const response = await auth.api.signUpEmail({
        body: { email, password: PASSWORD, name: email },
        asResponse: true,
      });
      const { user } = (await response.json()) as { user: { id: string } };
      const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      return { id: user.id, headers: new Headers({ cookie }) };
    },
    deleteUser: (id) => ctx.internalAdapter.deleteUser(id),
  };
}

/**
 * The status and CRM error code of a call expected to fail (fails the test
 * if it resolves). Better Auth reports schema validation failures with a
 * numeric status; they are normalized to `"BAD_REQUEST"`.
 */
export async function rejection(
  promise: Promise<unknown>,
): Promise<{ status: unknown; code: string | undefined }> {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { status?: unknown; body?: { code?: string } },
  );
  const status = typeof error.status === "number" ? "BAD_REQUEST" : error.status;
  return { status, code: error.body?.code };
}
