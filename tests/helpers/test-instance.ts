import type { BetterAuthOptions } from "better-auth";
import { getTestInstance } from "better-auth/test";

/**
 * Database adapters to run integration tests against.
 *
 * Uses Better Auth's own `getTestInstance`, which creates an isolated database
 * per call and runs Better Auth's migrations — so the CRM schema is exercised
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

export function createCrmTestInstance<O extends Partial<BetterAuthOptions>>(
  adapter: TestAdapter,
  options: O,
) {
  return getTestInstance(options, { testWith: adapter });
}
