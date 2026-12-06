import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../helpers/repo-files";

/**
 * IMP-08 (R-02, M-4; acceptance "every statement backed by a test or code
 * reference"): the erasure and retention guides cite their evidence as
 * `` `tests/…` › "test name" `` or `` `src/…` ``. Each cited test file must
 * exist and still contain a test of exactly that name, so renaming or
 * removing a test breaks this test instead of silently orphaning the doc.
 */

const GUIDES = [
  "docs/guides/erasure.md",
  "docs/guides/retention.md",
  "docs/architecture/security.md",
  "docs/adr/0038-contact-erasure-contract.md",
];

/** Joins soft-wrapped lines so a citation split over lines is still found. */
function flatten(text: string): string {
  return text.replace(/\s*\n\s*/g, " ");
}

function citations(text: string) {
  const flat = flatten(text);
  const tests: { file: string; name: string }[] = [];
  // `file` › "name"; further names may follow as › "name" or ; › "name".
  for (const match of flat.matchAll(/`(tests\/[^`]+\.ts)`((?:\s*;?\s*›\s*"[^"]+")+)/g)) {
    const file = match[1] as string;
    for (const name of (match[2] as string).matchAll(/›\s*"([^"]+)"/g)) {
      tests.push({ file, name: name[1] as string });
    }
  }
  const sources = [...flat.matchAll(/`(src\/[^`]+\.ts)`/g)].map((m) => m[1] as string);
  return { tests, sources };
}

/** The test titles a file declares (it/describe with a string literal). */
function titles(file: string): Set<string> {
  const source = readFileSync(join(repoRoot, file), "utf8");
  const found = new Set<string>();
  for (const m of source.matchAll(
    /\b(?:it|test|describe)(?:\.(?:each|for)\([^)]*\))?(?:\.\w+)?\(\s*\n?\s*(["'`])((?:\\.|(?!\1).)*)\1/gs,
  )) {
    found.add((m[2] as string).replace(/\\(.)/g, "$1"));
  }
  return found;
}

describe.each(GUIDES.filter((guide) => existsSync(join(repoRoot, guide))))(
  "IMP-08 evidence in %s",
  (guide) => {
    const text = readFileSync(join(repoRoot, guide), "utf8");
    const { tests, sources } = citations(text);

    it("cites evidence", () => {
      expect(tests.length + sources.length).toBeGreaterThan(0);
    });

    it.each(tests.map((t) => [t.file, t.name]))("%s › %s exists", (file, name) => {
      expect(existsSync(join(repoRoot, file)), file).toBe(true);
      expect([...titles(file)]).toContain(name);
    });

    it.each(sources.map((s) => [s]))("%s exists", (file) => {
      expect(existsSync(join(repoRoot, file)), file).toBe(true);
    });
  },
);

describe("IMP-08 evidence checker", () => {
  it("finds citations split over lines and several names per file", () => {
    const { tests } = citations(
      '(`tests/a.test.ts` › "one\ntwo"; › "three") and `tests/b.test.ts`\n› "four"',
    );
    expect(tests).toEqual([
      { file: "tests/a.test.ts", name: "one two" },
      { file: "tests/a.test.ts", name: "three" },
      { file: "tests/b.test.ts", name: "four" },
    ]);
  });

  it("reads test titles, including it.each and describe", () => {
    const set = titles("tests/integration/contact-erasure-activity-records.test.ts");
    expect(set.has("a %s veto fails the whole call before anything is written")).toBe(true);
    expect(set.has("hooks (AQ-04)")).toBe(true);
  });
});
