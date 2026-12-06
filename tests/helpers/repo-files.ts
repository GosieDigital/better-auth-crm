import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

export const repoRoot = join(import.meta.dirname, "..", "..");

/** Repository-relative paths (forward slashes) of files under `dir` whose name matches. */
export function listRepoFiles(dir: string, accept: (name: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (absolute: string) => {
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".git")) continue;
      const path = join(absolute, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && accept(entry.name)) {
        out.push(relative(repoRoot, path).replaceAll("\\", "/"));
      }
    }
  };
  walk(join(repoRoot, dir));
  return out.sort();
}
