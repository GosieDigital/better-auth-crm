import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { bearer } from "better-auth/plugins";
import type { DBAdapter } from "better-auth/types";
import { createConnection, createPool } from "mysql2/promise";
import { afterAll, onTestFinished } from "vitest";

/**
 * MySQL test instance, shaped like the parts of Better Auth's
 * `getTestInstance` the suite uses (`auth`, `db`, `testUser`,
 * `signInWithUser`, `signInWithTestUser`).
 *
 * Better Auth's own MySQL test path does not fit the CRM suite:
 * - it keeps the connection pool of every instance open until the test file
 *   ends, so parallel files hold hundreds of idle connections and can reach
 *   the server's `max_connections`;
 * - before Better Auth 1.7.18 it connects every instance to one shared
 *   `better_auth` database, which cannot isolate parallel files.
 *
 * Here every instance gets its own database, dropped, with its pool closed,
 * when its test finishes, whether the test passed or failed. Better Auth turns
 * the pool into its Kysely instance the way it does for applications, so
 * transactions are real. `options.database` holds that instance as `db`, the
 * shape `getTestInstance` uses, because tests run raw SQL through it.
 */

/**
 * Better Auth's Kysely adapter, resolved from Better Auth itself: it is the
 * installed version's own code, and no dependency of this repository.
 */
const { createKyselyAdapter } = createRequire(
  createRequire(import.meta.url).resolve("better-auth"),
)("@better-auth/kysely-adapter") as {
  createKyselyAdapter: (options: { database: unknown }) => Promise<{
    kysely: unknown;
    databaseType: "mysql";
    transaction: boolean | undefined;
  }>;
};

const MYSQL_SERVER_URL = "mysql://root:root_password@127.0.0.1:3306";

const TEST_USER = { email: "test@test.com", password: "test123456", name: "test user" };

/** Closes the instances of this file that no test has closed yet. */
const openInstances = new Set<() => Promise<void>>();

afterAll(async () => {
  const results = await Promise.allSettled([...openInstances].map((close) => close()));
  const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  if (errors.length > 0) throw new AggregateError(errors, "Failed to close MySQL test instances");
});

/** Creates a database of its own and a pool on it, both released after the test. */
async function createDatabasePool() {
  const name = `crm_test_${randomUUID().replaceAll("-", "")}`;
  const admin = await createConnection(MYSQL_SERVER_URL);
  try {
    await admin.query(`CREATE DATABASE \`${name}\``);
  } finally {
    await admin.end();
  }
  const pool = createPool(`${MYSQL_SERVER_URL}/${name}`);
  const close = async () => {
    openInstances.delete(close);
    try {
      await pool.query(`DROP DATABASE \`${name}\``);
    } finally {
      await pool.end();
    }
  };
  openInstances.add(close);
  try {
    onTestFinished(close);
  } catch {
    // Created outside a running test (e.g. in beforeAll): `afterAll` closes it.
  }
  return pool;
}

function sessionCookie(response: Response): Headers {
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

export async function createCrmMysqlTestInstance<O extends Partial<BetterAuthOptions>>(options: O) {
  const { kysely, databaseType, transaction } = await createKyselyAdapter({
    database: await createDatabasePool(),
  });
  const authOptions = {
    baseURL: "http://localhost:3000",
    ...options,
    secret: "better-auth-secret-that-is-long-enough-for-validation-test",
    database: { db: kysely, type: databaseType, transaction },
    emailAndPassword: { enabled: true, ...options.emailAndPassword },
    // Off by default, as in Better Auth's getTestInstance; a test's own
    // `rateLimit` takes precedence.
    rateLimit: { enabled: false, ...options.rateLimit },
    plugins: [bearer(), ...(options.plugins ?? [])],
  } as BetterAuthOptions;
  const { runMigrations } = await getMigrations(authOptions);
  await runMigrations();
  const auth = betterAuth(authOptions);
  const ctx = await auth.$context;

  await auth.api.signUpEmail({ body: TEST_USER });

  async function signInWithUser(email: string, password: string) {
    const response = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    if (!response.ok) throw new Error(`sign-in failed for ${email}: ${response.status}`);
    const res = (await response.json()) as { user: { id: string; email: string } };
    return { res, headers: sessionCookie(response) };
  }

  async function signInWithTestUser() {
    const { res, headers } = await signInWithUser(TEST_USER.email, TEST_USER.password);
    return { user: res.user, headers };
  }

  return {
    auth,
    db: ctx.adapter as DBAdapter,
    testUser: TEST_USER,
    signInWithUser,
    signInWithTestUser,
  };
}
