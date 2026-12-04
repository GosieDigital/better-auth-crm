import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // MongoDB test instances create a database and its indexes per test
    // (tests/helpers/mongodb-instance.ts), which takes longer than the 5 s
    // default allows on a busy runner.
    ...(process.env.CRM_TEST_ADAPTERS?.includes("mongodb") ? { testTimeout: 30_000 } : {}),
    // Better Auth's test helper drops every PostgreSQL schema and MySQL
    // database a file created in one `afterAll`: one per test instance, so
    // hundreds in the largest suites, which outlasts the 10 s default.
    ...(/postgres|mysql/.test(process.env.CRM_TEST_ADAPTERS ?? "") ? { hookTimeout: 120_000 } : {}),
    typecheck: {
      enabled: true,
      include: ["tests/type-tests/**/*.test-d.ts"],
      tsconfig: "./tsconfig.json",
    },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
    },
  },
});
