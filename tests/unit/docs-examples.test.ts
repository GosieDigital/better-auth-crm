import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Documentation examples must compile. The examples of these guides are
 * copied into type tests, which `vitest --typecheck` compiles; this test
 * fails when a guide's example no longer matches its compiled copy.
 * Comparison ignores whitespace, `import` lines and `export` keywords.
 */
const GUIDES: [guide: string, compiled: string, select?: (block: string) => boolean][] = [
  ["docs/guides/integration.md", "tests/type-tests/integration-guide.test-d.ts"],
  ["docs/guides/retention.md", "tests/type-tests/retention-guide.test-d.ts"],
  ["docs/guides/privacy.md", "tests/type-tests/privacy-guide.test-d.ts"],
  ["docs/guides/scope-purge.md", "tests/type-tests/scope-purge-guide.test-d.ts"],
  // The README's hooks example.
  [
    "README.md",
    "tests/type-tests/integration-guide.test-d.ts",
    (block) => block.includes("hooks: {"),
  ],
];

const normalize = (code: string) =>
  code
    .split("\n")
    .filter((line) => !/^\s*import\s/.test(line) && !/^\s*}\s*from\s/.test(line))
    .join("\n")
    .replace(/\bexport\s+/g, "")
    .replace(/\s+/g, "");

function codeBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
}

describe("documentation examples", () => {
  for (const [guide, compiled, select = () => true] of GUIDES) {
    it(`${guide}: its TypeScript examples are compiled by ${compiled}`, () => {
      const blocks = codeBlocks(readFileSync(guide, "utf8")).filter(select);
      expect(blocks.length).toBeGreaterThan(0);
      const source = normalize(readFileSync(compiled, "utf8"));
      for (const block of blocks) {
        expect(source, block).toContain(normalize(block));
      }
    });
  }
});
