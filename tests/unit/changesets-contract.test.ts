import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The contract between the installed Changesets CLI and changesets/action v2
 * (.github/workflows/release.yml). The action learns which tags to push and
 * which GitHub releases to create only from the `git-tag` events the CLI
 * appends to the file named by CHANGESETS_OUTPUT. If those events stop
 * arriving, npm publishing still succeeds but tags and releases are skipped —
 * the 0.1.1 failure, where changesets/action v1 looked for a "New tag:" line
 * that CLI v3 does not print. `changeset git-tag` writes events through the
 * same code as `changeset publish`, without touching npm.
 */

const root = join(import.meta.dirname, "..", "..");
const require = createRequire(join(root, "package.json"));
const cliPkgPath = require.resolve("@changesets/cli/package.json");
const cliPkg = JSON.parse(readFileSync(cliPkgPath, "utf8")) as { version: string };
const CLI = join(dirname(cliPkgPath), "bin.js");

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const identity = {
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

function git(cwd: string, ...args: string[]) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...identity },
  });
  expect(result.status, `git ${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result.stdout.trim();
}

describe("Changesets CLI ↔ changesets/action v2 contract", () => {
  it("is Changesets CLI v3, which changesets/action v2 requires", () => {
    expect(cliPkg.version.split(".")[0]).toBe("3");
  });

  // v2 only warns (and creates no tag or release) when a custom publish script
  // does not hand CHANGESETS_OUTPUT on to the CLI; pnpm scripts inherit it.
  it("runs `changeset publish` directly from the workflow's publish script", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.release).toBe("pnpm build && changeset publish");
    const workflow = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    expect(workflow).toContain("publish-script: pnpm release\n");
  });

  it("reports created tags as git-tag events in CHANGESETS_OUTPUT, not as 'New tag:' lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "changesets-contract-"));
    dirs.push(dir);
    mkdirSync(join(dir, ".changeset"));
    cpSync(join(root, ".changeset", "config.json"), join(dir, ".changeset", "config.json"));
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "@gosiedigital/better-auth-crm", version: "1.2.3" }),
    );
    git(dir, "init", "-q");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "init");

    const output = join(dir, "out", "changesets.ndjson");
    const result = spawnSync(process.execPath, [CLI, "git-tag"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, ...identity, CHANGESETS_OUTPUT: output, CI: "true" },
    });
    expect(result.status, result.stderr).toBe(0);

    // What changesets/action v2 reads.
    const events = readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as unknown);
    expect(events).toEqual([
      { type: "git-tag", tag: "v1.2.3", packageName: "@gosiedigital/better-auth-crm" },
    ]);
    // Changesets' tag for a single-package repository, created as an annotated tag.
    expect(git(dir, "tag", "--list")).toBe("v1.2.3");
    expect(git(dir, "cat-file", "-t", "v1.2.3")).toBe("tag");
    // What changesets/action v1 parsed, and why 0.1.1 got no tag or release.
    expect(`${result.stdout}${result.stderr}`).not.toMatch(/New tag:/);
  });
});
