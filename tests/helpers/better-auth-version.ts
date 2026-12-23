import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * Version of the Better Auth package actually installed. `better-auth` does
 * not export `./package.json`, so it is located from the resolved entry.
 */
export function installedBetterAuthVersion(): string {
  const require = createRequire(import.meta.url);
  let dir = dirname(require.resolve("better-auth"));
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === "better-auth" && pkg.version) return pkg.version;
    } catch {
      // keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error("better-auth package.json not found");
    dir = parent;
  }
}

const [major = 0, minor = 0, patch = 0] = installedBetterAuthVersion().split(/[.-]/).map(Number);
/** Better Auth 1.7.`from` or newer. */
const since17 = (from: number) =>
  major > 1 || (major === 1 && (minor > 7 || (minor === 7 && patch >= from)));

/**
 * Capabilities that differ between supported Better Auth versions.
 * Tests branch on these — never on raw version strings.
 */
export const betterAuthCapabilities = {
  /**
   * The Kysely adapter writes a list in a `json` field to PostgreSQL as JSON:
   * ≥ 1.7.23. Before, `pg` gets the array and PostgreSQL refuses it (22P02).
   */
  postgresJsonLists: since17(23),
};
