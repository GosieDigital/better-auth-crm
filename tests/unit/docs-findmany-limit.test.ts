import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * AUD-015-D10: a `findMany` without `limit` returns at most Better Auth's
 * default (`defaultFindManyLimit`, 100 rows) and does not say that more
 * exist. Every `findMany` call in a documentation `ts` block must pass a
 * `limit`, so a recipe that reads "every row" pages.
 */

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return markdownFiles(path);
    return path.endsWith(".md") ? [path] : [];
  });
}

/** The argument text of each `findMany(...)` call, by balanced parentheses. */
function findManyCalls(code: string): string[] {
  const calls: string[] = [];
  for (const match of code.matchAll(/\bfindMany\b(?:<[^()]*?>)?\(/g)) {
    let depth = 0;
    const start = (match.index ?? 0) + match[0].length - 1;
    for (let i = start; i < code.length; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")" && --depth === 0) {
        calls.push(code.slice(start, i + 1));
        break;
      }
    }
  }
  return calls;
}

const FILES = ["README.md", ...markdownFiles("docs")];

describe("documentation findMany calls page (AUD-015-D10)", () => {
  it("finds the guides' findMany calls", () => {
    const count = FILES.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/```ts\n([\s\S]*?)```/g)].flatMap((block) =>
        findManyCalls(block[1] ?? ""),
      ),
    ).length;
    // scope-purge (3) and privacy (3) at least; the guard must see them.
    expect(count).toBeGreaterThanOrEqual(6);
  });

  it("every findMany in a ts block passes a limit", () => {
    const missing: string[] = [];
    for (const file of FILES) {
      for (const block of readFileSync(file, "utf8").matchAll(/```ts\n([\s\S]*?)```/g)) {
        for (const call of findManyCalls(block[1] ?? "")) {
          if (!/\blimit\s*:/.test(call)) missing.push(`${file}: findMany${call.slice(0, 80)}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("rejects a findMany without limit", () => {
    const calls = findManyCalls(
      'await adapter.findMany<{ id: string }>({ model, where: [{ field: "a", value: f(x) }] });',
    );
    expect(calls).toHaveLength(1);
    expect(/\blimit\s*:/.test(calls[0] ?? "")).toBe(false);
  });
});
