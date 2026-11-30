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

const [major = 0, minor = 0] = installedBetterAuthVersion().split(".").map(Number);

/**
 * Capabilities that differ between supported Better Auth versions.
 * Tests branch on these — never on raw version strings.
 */
export const betterAuthCapabilities = {
  /** Table-level (compound) indexes in plugin schemas: Better Auth ≥ 1.7. */
  tableIndexes: major > 1 || (major === 1 && minor >= 7),
  /**
   * Kysely-based adapters given a raw database handle (`node:sqlite`, a `pg`
   * Pool, a `mysql2` pool) run `adapter.transaction()` in a real transaction
   * automatically: Better Auth ≥ 1.7. On 1.6 only `{ db, type, transaction:
   * true }` does (docs/architecture/better-auth-compatibility.md).
   */
  autoTransactions: major > 1 || (major === 1 && minor >= 7),
};
