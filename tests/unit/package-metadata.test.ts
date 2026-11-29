import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Release metadata that must agree for a publish to succeed (ADR 0031,
 * docs/guides/releasing.md): the npm package name, its public access and
 * provenance, the repository URL that provenance compares case-sensitively,
 * the release workflow's confirmation, and the changesets' package keys.
 */

const root = join(import.meta.dirname, "..", "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  name: string;
  repository: { type: string; url: string };
  publishConfig: { access?: string; provenance?: boolean };
};
const PACKAGE_NAME = "@gosiedigital/better-auth-crm";

describe("package metadata", () => {
  it("publishes the scoped package publicly, with provenance", () => {
    expect(pkg.name).toBe(PACKAGE_NAME);
    expect(pkg.publishConfig).toEqual({ access: "public", provenance: true });
  });

  it("names the source repository exactly as GitHub does (provenance is case-sensitive)", () => {
    expect(pkg.repository).toEqual({
      type: "git",
      url: "git+https://github.com/GosieDigital/better-auth-crm.git",
    });
  });

  it("asks for the package name as the release workflow's publish confirmation", () => {
    const workflow = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    expect(workflow).toContain(`if [ "$CONFIRM" != "${PACKAGE_NAME}" ]; then`);
  });

  it("references only this package in pending changesets", () => {
    const dir = join(root, ".changeset");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md")) {
      const frontmatter = readFileSync(join(dir, file), "utf8").split("---")[1] ?? "";
      const keys = [...frontmatter.matchAll(/^"([^"]+)":/gm)].map((match) => match[1]);
      expect(keys, file).toEqual([PACKAGE_NAME]);
    }
  });
});
