import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The `main` ruleset must require exactly the CI checks that run on every pull
 * request (docs/guides/releasing.md). A required check that no job produces
 * blocks every merge; a job missing from the list can fail unnoticed. This
 * derives the check names from ci.yml and compares them with the documented
 * list the owner configures.
 */

const root = join(import.meta.dirname, "..", "..");
const ci = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");
const guide = readFileSync(join(root, "docs", "guides", "releasing.md"), "utf8");

/** Text of one top-level job block of ci.yml. */
function job(name: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name}`).toBeGreaterThan(-1);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

/** Check-run names of a job: its `name:` with `${{ matrix.<key> }}` expanded. */
function checkNames(name: string): { required: string[]; informational: string[] } {
  const block = job(name);
  const template = block.match(/\n {4}name: (.+)\n/)?.[1];
  expect(template, `name of ${name}`).toBeDefined();
  const key = template?.match(/\$\{\{ matrix\.([\w-]+) \}\}/)?.[1];
  if (key === undefined) return { required: [template ?? ""], informational: [] };
  const expand = (value: string) => (template ?? "").replace(/\$\{\{ matrix\.[\w-]+ \}\}/, value);

  const list = block.match(new RegExp(`\\n {8}${key}: \\[([^\\]]+)\\]`));
  if (list) {
    const values = (list[1] ?? "").split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
    return { required: values.map(expand), informational: [] };
  }
  const required: string[] = [];
  const informational: string[] = [];
  const entries = block.split(new RegExp(`\\n {10}- ${key}: `)).slice(1);
  expect(entries.length, `matrix of ${name}`).toBeGreaterThan(0);
  for (const entry of entries) {
    const value = entry.match(/^"([^"]+)"/)?.[1] ?? "";
    const experimental = /^\s+experimental: true$/m.test(entry.split(/\n {10}- /)[0] ?? "");
    (experimental ? informational : required).push(expand(value));
  }
  // Only experimental entries may be allowed to fail.
  if (informational.length > 0) {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub expression, not JS
    expect(block).toContain("continue-on-error: ${{ matrix.experimental == true }}");
  }
  return { required, informational };
}

const documented = (() => {
  const section = guide.slice(guide.indexOf("### `main` branch ruleset"));
  const fence = section.match(/```text\n([\s\S]*?)\n```/);
  expect(fence, "required checks list in releasing.md").not.toBeNull();
  return (fence?.[1] ?? "").split("\n").filter(Boolean);
})();

describe("required status checks for main", () => {
  const jobs = ["check", "postgres", "mysql", "mongodb", "better-auth-compat"];
  // Runs on every pull request and must pass, but is not in the ruleset yet:
  // adding a required check is a repository setting, which the owner changes
  // (docs/guides/releasing.md). Then it moves to `jobs`.
  const notYetRequired = ["postgres-lowest"];
  const results = jobs.map(checkNames);
  const required = results.flatMap((r) => r.required);
  const informational = results.flatMap((r) => r.informational);

  it("runs CI on every pull request, without path filters", () => {
    const on = ci.slice(ci.indexOf("\non:"), ci.indexOf("\npermissions:"));
    expect(on).toMatch(/\n {2}pull_request:\n/);
    expect(on).not.toMatch(/paths(-ignore)?:|branches-ignore:/);
    expect(ci.match(/\n {2}[a-z][\w-]*:\n {4}(?:#[^\n]*\n {4})*name:/g)).toHaveLength(
      jobs.length + notYetRequired.length,
    );
  });

  it("documents exactly the CI checks that must pass", () => {
    expect(documented).toEqual(required);
    expect(required).toEqual([
      "Lint, typecheck, test, build (Node 22)",
      "Lint, typecheck, test, build (Node 24)",
      "PostgreSQL 16 (full test suite)",
      "MySQL 8.4 (full test suite)",
      "MongoDB 7 (full test suite)",
      "Better Auth 1.7.16",
      "Better Auth latest",
    ]);
  });

  it("names the checks that are not required yet in the guide, and lets none of them fail unnoticed", () => {
    for (const name of notYetRequired) {
      expect(job(name)).not.toContain("continue-on-error");
      for (const check of checkNames(name).required) {
        expect(documented).not.toContain(check);
        expect(guide).toContain(`\`${check}\``);
      }
    }
  });

  it("never requires the informational Better Auth beta check", () => {
    expect(informational).toEqual(["Better Auth beta"]);
    for (const name of informational) expect(documented).not.toContain(name);
  });
});
