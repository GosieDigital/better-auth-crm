#!/usr/bin/env node
// Pre-publish guard for the Release workflow (task=publish).
//
// Run from the repository root: `node scripts/release-guard.mjs`.
// Exits 0 only when the checkout is safe to publish; any other outcome —
// including an unexpected error — exits non-zero (fail closed).
//
// It refuses when:
//   - `.changeset/` is missing or unreadable (cannot prove nothing is pending);
//   - any changeset is pending (the Version Packages PR is not merged yet);
//   - `package.json` is missing, unreadable or not valid JSON;
//   - `version` is missing, not a string, or not strict SemVer 2.0.0;
//   - `version` is the unversioned placeholder 0.0.0 (or a 0.0.0 prerelease).
//
// Uses Node built-ins only, so it can run before `pnpm install`.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// SemVer 2.0.0 (https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string)
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function checkChangesets(root) {
  const dir = join(root, ".changeset");
  let entries;
  try {
    if (!statSync(dir).isDirectory()) fail(".changeset is not a directory.");
    entries = readdirSync(dir);
  } catch {
    fail(".changeset/ is missing or unreadable; cannot verify that no changesets are pending.");
  }
  const pending = entries.filter((name) => name.endsWith(".md") && name !== "README.md");
  if (pending.length > 0) {
    fail(
      `${pending.length} changeset(s) are pending (${pending.join(", ")}). ` +
        "Run task=version and merge the Version Packages PR first.",
    );
  }
}

function checkVersion(root) {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    fail("package.json is missing, unreadable or not valid JSON.");
  }
  const version = pkg?.version;
  if (typeof version !== "string" || !SEMVER.test(version)) {
    fail(`package.json version ${JSON.stringify(version)} is not a valid SemVer version.`);
  }
  if (/^0\.0\.0(?:[-+]|$)/.test(version)) {
    fail(
      `package.json is still at the unversioned ${version}. ` +
        "Version the package (task=version) before publishing.",
    );
  }
  return version;
}

try {
  const root = process.cwd();
  checkChangesets(root);
  const version = checkVersion(root);
  console.log(`Release guard passed: no pending changesets, version ${version}.`);
} catch (error) {
  // Anything unexpected must stop the publish, never let it through.
  fail(`Release guard failed unexpectedly: ${error instanceof Error ? error.message : error}`);
}
