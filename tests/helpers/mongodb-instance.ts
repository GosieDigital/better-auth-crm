import { randomUUID } from "node:crypto";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { bearer } from "better-auth/plugins";
import type { DBAdapter } from "better-auth/types";
import { MongoClient } from "mongodb";
import { onTestFinished } from "vitest";

/**
 * MongoDB test instance, shaped like the parts of Better Auth's
 * `getTestInstance` the suite uses (`auth`, `db`, `testUser`,
 * `signInWithUser`, `signInWithTestUser`).
 *
 * Better Auth's own MongoDB test path is not usable for the CRM suite:
 * - it shares one database between every instance of a test file, so the
 *   seeded test user of the second instance already exists and its cleanup
 *   drops the database under the other instances;
 * - it passes no `client` to `mongodbAdapter`, so `adapter.transaction()`
 *   runs without a transaction — the CRM's in-transaction re-checks would
 *   not be exercised the way applications configure MongoDB.
 *
 * Here every instance gets its own database, and the adapter gets the client,
 * so transactions are real. That needs a replica set (a standalone `mongod`
 * rejects transactions); CI starts a single-node one. Set
 * `CRM_TEST_MONGODB_URL` to point elsewhere (default
 * `mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true`).
 * MongoDB needs no migration: collections are created on first write.
 */

const MONGODB_URL =
  process.env.CRM_TEST_MONGODB_URL ??
  "mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true";

const TEST_USER = { email: "test@test.com", password: "test123456", name: "test user" };

let shared: Promise<MongoClient> | undefined;

/** One client per test worker; each instance uses its own database. */
function mongoClient(): Promise<MongoClient> {
  shared ??= new MongoClient(MONGODB_URL, {
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 5_000,
  }).connect();
  return shared;
}

function sessionCookie(response: Response): Headers {
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

export async function createCrmMongoTestInstance<O extends Partial<BetterAuthOptions>>(options: O) {
  const client = await mongoClient();
  const db = client.db(`crm_test_${randomUUID().replaceAll("-", "")}`);
  // Every instance has its own database: drop it when the test ends, or the
  // suite leaves thousands of collections (and their files) on the server.
  try {
    onTestFinished(async () => {
      await db.dropDatabase();
    });
  } catch {
    // Created outside a running test (e.g. in beforeAll): left to the server.
  }
  const auth = betterAuth({
    ...options,
    secret: "better-auth-secret-that-is-long-enough-for-validation-test",
    database: mongodbAdapter(db, { client }),
    emailAndPassword: { enabled: true, ...options.emailAndPassword },
    // Off by default, as in Better Auth's getTestInstance; a test's own
    // `rateLimit` (tests/integration/rate-limit.test.ts) takes precedence.
    rateLimit: { enabled: false, ...options.rateLimit },
    plugins: [bearer(), ...(options.plugins ?? [])],
  } as BetterAuthOptions);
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
