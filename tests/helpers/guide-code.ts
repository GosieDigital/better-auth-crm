import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { repoRoot } from "./repo-files";

/**
 * Runs a guide's TypeScript example as written (AUD-015-D08, R21.4): the
 * block is read from the Markdown file, transpiled, and evaluated with the
 * names it uses (`auth`, `CRM_MODELS`, `crm`, `APIError`, …) passed in. So a
 * runtime test exercises the guide's own code, not a copy that can drift.
 */
export function guideBlock(guide: string, marker: string): string {
  const text = readFileSync(join(repoRoot, guide), "utf8");
  const blocks = [...text.matchAll(/```ts\n([\s\S]*?)```/g)]
    .map((m) => m[1] as string)
    .filter((block) => block.includes(marker));
  if (blocks.length !== 1) {
    throw new Error(`${guide}: expected one ts block containing ${marker}, found ${blocks.length}`);
  }
  return blocks[0] as string;
}

/**
 * Evaluates `code` with `scope` as its free names and returns the values of
 * `names` (functions or constants the block declares).
 */
export function runGuideCode(
  code: string,
  scope: Record<string, unknown>,
  names: string[],
): Record<string, unknown> {
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const keys = Object.keys(scope);
  const result = `return { ${names.map((n) => `${JSON.stringify(n)}: ${n}`).join(", ")} };`;
  const run = new Function(...keys, `"use strict";\n${js}\n${result}`) as (
    ...args: unknown[]
  ) => Record<string, unknown>;
  return run(...keys.map((key) => scope[key]));
}
