import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// Black-box tests of the pre-publish guard, run exactly as the Release
// workflow runs it: `node scripts/release-guard.mjs` in a checkout.
const GUARD = fileURLToPath(new URL("../../scripts/release-guard.mjs", import.meta.url));
const WORKFLOW = fileURLToPath(new URL("../../.github/workflows/release.yml", import.meta.url));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Fixture {
  /** Raw package.json text; `null` omits the file. */
  packageJson?: string | null;
  /** Changeset files besides README.md; `null` omits `.changeset/`. */
  changesets?: string[] | null;
}

function runGuard({ packageJson = '{"version":"1.0.0"}', changesets = [] }: Fixture = {}) {
  const dir = mkdtempSync(join(tmpdir(), "release-guard-"));
  dirs.push(dir);
  if (packageJson !== null) writeFileSync(join(dir, "package.json"), packageJson);
  if (changesets !== null) {
    mkdirSync(join(dir, ".changeset"));
    writeFileSync(join(dir, ".changeset", "README.md"), "# Changesets\n");
    writeFileSync(join(dir, ".changeset", "config.json"), "{}\n");
    for (const name of changesets) writeFileSync(join(dir, ".changeset", name), "---\n---\n");
  }
  const result = spawnSync(process.execPath, [GUARD], { cwd: dir, encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const pkg = (version: unknown) => JSON.stringify({ name: "better-auth-crm", version });

describe("release guard (scripts/release-guard.mjs)", () => {
  it("passes a versioned package with no pending changesets", () => {
    const { status, output } = runGuard({ packageJson: pkg("1.0.0") });
    expect(output).toContain("Release guard passed");
    expect(status).toBe(0);
  });

  it.each(["0.1.0", "1.2.3", "2.0.0-beta.1", "1.0.0+build.5"])("passes valid version %s", (v) => {
    expect(runGuard({ packageJson: pkg(v) }).status).toBe(0);
  });

  it("refuses the unversioned 0.0.0", () => {
    const { status, output } = runGuard({ packageJson: pkg("0.0.0") });
    expect(status).toBe(1);
    expect(output).toContain("unversioned 0.0.0");
  });

  it.each(["0.0.0-beta.1", "0.0.0+build"])("refuses a 0.0.0 variant (%s)", (v) => {
    expect(runGuard({ packageJson: pkg(v) }).status).toBe(1);
  });

  it("refuses a versioned package while changesets are pending", () => {
    const { status, output } = runGuard({ packageJson: pkg("1.0.0"), changesets: ["a.md"] });
    expect(status).toBe(1);
    expect(output).toContain("1 changeset(s) are pending");
  });

  it("refuses 0.0.0 with pending changesets", () => {
    expect(runGuard({ packageJson: pkg("0.0.0"), changesets: ["a.md"] }).status).toBe(1);
  });

  it.each([
    ["missing version", JSON.stringify({ name: "better-auth-crm" })],
    ["empty string", pkg("")],
    ["null", pkg(null)],
    ["number", pkg(1)],
    ["object", pkg({ major: 1 })],
    ["dist-tag", pkg("latest")],
    ["two-part", pkg("1.0")],
    ["leading v", pkg("v1.0.0")],
    ["whitespace", pkg(" 0.0.0")],
    ["leading zero", pkg("01.0.0")],
    ["range", pkg("^1.0.0")],
    ["injection attempt", pkg("1.0.0; rm -rf /")],
    ["malformed JSON", "{"],
    ["JSON null", "null"],
  ])("fails closed on an invalid version: %s", (_label, packageJson) => {
    const { status, output } = runGuard({ packageJson });
    expect(status).toBe(1);
    expect(output).toContain("::error::");
  });

  it("fails closed without package.json", () => {
    expect(runGuard({ packageJson: null }).status).toBe(1);
  });

  it("fails closed without a .changeset directory", () => {
    const { status, output } = runGuard({ changesets: null });
    expect(status).toBe(1);
    expect(output).toContain(".changeset/ is missing");
  });

  it("ignores non-markdown files in .changeset (config.json)", () => {
    expect(runGuard({ changesets: ["notes.txt"] }).status).toBe(0);
  });
});

// Structural checks of release.yml so the protections cannot silently regress.
describe("release workflow (.github/workflows/release.yml)", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");

  /** Text of one job block, from `  <name>:` to the next top-level job. */
  function job(name: string): string {
    const start = workflow.indexOf(`\n  ${name}:\n`);
    expect(start, `job ${name}`).toBeGreaterThan(-1);
    const rest = workflow.slice(start + 1);
    const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
    return next === -1 ? rest : rest.slice(0, next + 1);
  }

  it("only runs on manual dispatch and defaults to no token permissions", () => {
    const on = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
    expect(on).toContain("workflow_dispatch:");
    expect(on).not.toMatch(/\n {2}(push|pull_request|pull_request_target|schedule|workflow_run):/);
    expect(workflow).toMatch(/\npermissions: \{\}\n/);
  });

  it("restricts the version job to main", () => {
    expect(job("version")).toContain(
      "if: inputs.task == 'version' && github.ref == 'refs/heads/main'",
    );
  });

  it("restricts the publish job to main, in the npm-publish environment", () => {
    const publish = job("publish");
    expect(publish).toContain("if: inputs.task == 'publish' && github.ref == 'refs/heads/main'");
    expect(publish).toMatch(/\n {4}environment: npm-publish\n/);
    expect(publish).toContain('if [ "$GITHUB_REF" != "refs/heads/main" ]');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub expression, not JS
    expect(publish).toContain("CONFIRM: ${{ inputs.confirm }}");
  });

  it("runs the release guard before installing dependencies or publishing", () => {
    const publish = job("publish");
    const guard = publish.indexOf("run: node scripts/release-guard.mjs");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(publish.indexOf("pnpm install"));
    expect(guard).toBeLessThan(publish.indexOf("publish: pnpm release"));
  });

  it("exposes NPM_TOKEN and id-token only to the publish job", () => {
    for (const name of ["check", "version"]) {
      expect(job(name)).not.toContain("NPM_TOKEN");
      expect(job(name)).not.toContain("id-token");
      expect(job(name)).not.toMatch(/\bpublish:/);
    }
    expect(job("publish")).toContain("id-token: write");
  });

  it("never interpolates workflow inputs directly into shell scripts", () => {
    const runBlocks = workflow.match(/run: \|?[^\n]*(\n {10,}[^\n]*)*/g) ?? [];
    for (const block of runBlocks) expect(block).not.toContain("${{");
  });
});
