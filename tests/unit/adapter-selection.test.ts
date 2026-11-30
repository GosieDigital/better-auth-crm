import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Integration suites must take their database adapter from
 * `CRM_TEST_ADAPTERS` (`getTestAdapters()`, `getTestKinds()`,
 * `getDefaultTestAdapter()` in tests/helpers/test-instance.ts). A suite that
 * names a database itself silently keeps running on that database in the
 * PostgreSQL CI job, while the job stays green. The job's
 * transaction-count guard only catches a complete fallback, so this test
 * catches a partial one.
 */

const DIR = join(import.meta.dirname, "..", "integration");
const DATABASES = ["sqlite", "postgres", "mysql", "mongodb"];

/** Ways a suite could pin a database instead of following CRM_TEST_ADAPTERS. */
const PINNED: { pattern: RegExp; what: string }[] = [
  {
    pattern: new RegExp(
      `(?:createCrmTestInstance|createCrmWorld)(?:<[^(]*>)?\\(\\s*["'\`](${DATABASES.join("|")})["'\`]`,
    ),
    what: "createCrmTestInstance / createCrmWorld with a literal adapter",
  },
  {
    pattern: new RegExp(
      `(?:describe|it|test)\\.each\\(\\s*\\[[^\\]]*["'\`](${DATABASES.join("|")})["'\`]`,
    ),
    what: "a .each over a literal adapter list",
  },
  {
    pattern: new RegExp(`testWith:\\s*["'\`](${DATABASES.join("|")})["'\`]`),
    what: "getTestInstance with a literal testWith",
  },
];

function integrationFiles(): string[] {
  return readdirSync(DIR).filter((name) => name.endsWith(".test.ts"));
}

describe("integration suites follow CRM_TEST_ADAPTERS", () => {
  it("finds the integration suites", () => {
    expect(integrationFiles().length).toBeGreaterThan(10);
  });

  it.each(integrationFiles())("%s does not pin a database adapter", (file) => {
    const source = readFileSync(join(DIR, file), "utf8");
    const pinned = PINNED.filter(({ pattern }) => pattern.test(source)).map(({ what }) => what);
    expect(pinned).toEqual([]);
  });

  it("detects a pinned adapter", () => {
    const samples = [
      'await createCrmTestInstance("sqlite", { plugins })',
      'await createCrmWorld<Auth>("mysql", plugin)',
      'createCrmWorld<ReturnType<typeof typed>>(\n  "postgres",\n  plugin,\n)',
      'describe.each(["sqlite", "memory"] as const)("x on %s", () => {})',
      "getTestInstance(options, { testWith: 'postgres' })",
    ];
    for (const sample of samples) {
      expect(
        PINNED.some(({ pattern }) => pattern.test(sample)),
        sample,
      ).toBe(true);
    }
    expect(PINNED.some(({ pattern }) => pattern.test("createCrmTestInstance(kind, {"))).toBe(false);
    // The memory adapter is not a database: suites may always add it.
    expect(PINNED.some(({ pattern }) => pattern.test('createCrmWorld<Auth>("memory", p)'))).toBe(
      false,
    );
  });
});
