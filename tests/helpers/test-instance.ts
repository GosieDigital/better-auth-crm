import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthClientOptions } from "better-auth/client";
import { getTestInstance } from "better-auth/test";
import { createCrmMongoTestInstance } from "./mongodb-instance";
import { createCrmMysqlTestInstance } from "./mysql-instance";

/**
 * Database adapters to run integration tests against.
 *
 * Uses Better Auth's own `getTestInstance` (MySQL and MongoDB: helpers of the
 * same shape), which creates an isolated database per call and runs Better Auth's migrations — so the CRM schema is exercised
 * exactly as users' migrations would see it.
 *
 * Defaults to `sqlite` (Node's built-in `node:sqlite`, no extra dependencies).
 * Set `CRM_TEST_ADAPTERS=sqlite,postgres,mysql,mongodb` to widen the matrix;
 * non-sqlite adapters need their driver installed and a reachable server
 * configured the way Better Auth's test utilities expect.
 */
export type TestAdapter = "sqlite" | "postgres" | "mysql" | "mongodb";

const SUPPORTED: readonly TestAdapter[] = ["sqlite", "postgres", "mysql", "mongodb"];

export function getTestAdapters(): TestAdapter[] {
  const raw = process.env.CRM_TEST_ADAPTERS;
  if (!raw) return ["sqlite"];
  const adapters = raw.split(",").map((value) => value.trim());
  for (const adapter of adapters) {
    if (!SUPPORTED.includes(adapter as TestAdapter)) {
      throw new Error(`Unsupported CRM_TEST_ADAPTERS entry: "${adapter}"`);
    }
  }
  return adapters as TestAdapter[];
}

/**
 * The database adapter for tests that need exactly one database: the first
 * entry of `CRM_TEST_ADAPTERS` (`sqlite` by default).
 */
export function getDefaultTestAdapter(): TestAdapter {
  return getTestAdapters()[0] ?? "sqlite";
}

/** A configured database adapter, or Better Auth's in-process memory adapter. */
export type TestKind = TestAdapter | "memory";

/**
 * The configured database adapters plus the memory adapter, for suites that
 * check behavior on a real database and on an adapter without foreign keys
 * or transactions. Default: `["sqlite", "memory"]`.
 */
export function getTestKinds(): TestKind[] {
  return [...getTestAdapters(), "memory"];
}

/**
 * The return type is spelled out: inferred, it references a module path that
 * is internal to Better Auth 1.6 (`dist/cookies/cookie-utils`) and fails
 * declaration checks there (TS2883).
 */
export function createCrmTestInstance<O extends Partial<BetterAuthOptions>>(
  adapter: TestAdapter,
  options: O,
): ReturnType<typeof getTestInstance<O, BetterAuthClientOptions>> {
  if (adapter === "mongodb") {
    // Own instance (see mongodb-instance.ts): Better Auth's MongoDB test path
    // shares one database between instances and runs without transactions.
    // It provides only the members the suite uses (`auth`, `db`, `testUser`,
    // `signInWithUser`, `signInWithTestUser`); the cast hides the rest.
    return createCrmMongoTestInstance(options) as unknown as ReturnType<
      typeof getTestInstance<O, BetterAuthClientOptions>
    >;
  }
  if (adapter === "mysql") {
    // Own instance (see mysql-instance.ts): Better Auth's MySQL test path
    // keeps every pool open until the file ends, and shares one database
    // before 1.7.18. The cast hides the members the suite does not use.
    return createCrmMysqlTestInstance(options) as unknown as ReturnType<
      typeof getTestInstance<O, BetterAuthClientOptions>
    >;
  }
  return getTestInstance<O, BetterAuthClientOptions>(options, {
    testWith: adapter,
    // Better Auth's test utilities pass a Kysely instance for Postgres, and
    // its Kysely adapter then runs `adapter.transaction()` without a database
    // transaction unless told otherwise. Applications passing a `pg` Pool get
    // real transactions, so the tests do too.
    ...(adapter === "postgres" ? { transaction: true } : {}),
  });
}
