import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

// Black-box tests of the post-publish verification, run exactly as the
// Release workflow runs it (`node scripts/release-verify.mjs [--repair]`),
// against a fake GitHub API and npm registry. Nothing touches the network.
const SCRIPT = fileURLToPath(new URL("../../scripts/release-verify.mjs", import.meta.url));
const run = promisify(execFile);

const REPO = "GosieDigital/better-auth-crm";
const NAME = "@gosiedigital/better-auth-crm";
const BUILT = "a".repeat(40); // commit named by the npm provenance
const HEAD = "b".repeat(40); // a later commit on main
const OTHER = "c".repeat(40);
const NOTES = "### Patch Changes\n\n- abc1234: Fix things.";

interface State {
  version: string;
  onNpm: boolean;
  provenance: Record<string, unknown> | null;
  /** Tag name → commit (lightweight) or { annotated: commit }. */
  tags: Map<string, string | { annotated: string }>;
  releases: { tag_name: string; draft: boolean; prerelease: boolean; body: string }[];
  failGitHub: boolean;
  writes: { method: string; path: string; body: unknown }[];
  authHeaders: (string | undefined)[];
}

let state: State;
let server: Server;
let base = "";

function provenance(overrides: { repository?: string; path?: string; ref?: string } = {}) {
  const statement = {
    predicate: {
      buildDefinition: {
        externalParameters: {
          workflow: {
            repository: overrides.repository ?? `https://github.com/${REPO}`,
            path: overrides.path ?? ".github/workflows/release.yml",
            ref: overrides.ref ?? "refs/heads/main",
          },
        },
        resolvedDependencies: [{ digest: { gitCommit: BUILT } }],
      },
    },
  };
  return {
    attestations: [
      { predicateType: "https://github.com/npm/attestation/tree/main/specs/publish/v0.1" },
      {
        predicateType: "https://slsa.dev/provenance/v1",
        bundle: {
          dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") },
        },
      },
    ],
  };
}

function complete(version = "1.2.3"): State {
  return {
    version,
    onNpm: true,
    provenance: provenance(),
    tags: new Map([[`v${version}`, BUILT]]),
    releases: [
      { tag_name: `v${version}`, draft: false, prerelease: version.includes("-"), body: NOTES },
    ],
    failGitHub: false,
    writes: [],
    authHeaders: [],
  };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname;
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };
      const escaped = NAME.replace("/", "%2f");
      // npm registry
      if (path === `/npm/${escaped}/${state.version}`) {
        return state.onNpm ? send(200, { name: NAME, version: state.version }) : send(404);
      }
      if (path === `/npm/-/npm/v1/attestations/${escaped}@${state.version}`) {
        return state.onNpm && state.provenance ? send(200, state.provenance) : send(404);
      }
      // GitHub API
      if (!path.startsWith(`/gh/repos/${REPO}/`)) return send(404);
      state.authHeaders.push(req.headers.authorization);
      if (state.failGitHub) return send(500, { message: "boom" });
      const rest = path.slice(`/gh/repos/${REPO}/`.length);
      if (req.method === "POST") {
        const body = JSON.parse(raw) as Record<string, unknown>;
        state.writes.push({ method: "POST", path: rest, body });
        if (rest === "git/refs") {
          state.tags.set(String(body.ref).replace("refs/tags/", ""), String(body.sha));
          return send(201, { ref: body.ref });
        }
        if (rest === "releases") {
          const release = {
            tag_name: String(body.tag_name),
            draft: Boolean(body.draft),
            prerelease: Boolean(body.prerelease),
            body: String(body.body),
          };
          state.releases.push(release);
          return send(201, release);
        }
        return send(404);
      }
      const tagRef = rest.match(/^git\/ref\/tags\/(.+)$/);
      if (tagRef) {
        const tag = state.tags.get(tagRef[1] ?? "");
        if (tag === undefined) return send(404);
        return typeof tag === "string"
          ? send(200, { object: { type: "commit", sha: tag } })
          : send(200, { object: { type: "tag", sha: "f".repeat(40) } });
      }
      if (rest === `git/tags/${"f".repeat(40)}`) {
        const annotated = [...state.tags.values()].find((t) => typeof t !== "string");
        return annotated && typeof annotated !== "string"
          ? send(200, { object: { type: "commit", sha: annotated.annotated } })
          : send(404);
      }
      const byTag = rest.match(/^releases\/tags\/(.+)$/);
      if (byTag) {
        const release = state.releases.find((r) => r.tag_name === byTag[1] && !r.draft);
        return release ? send(200, release) : send(404);
      }
      if (rest === "releases") return send(200, state.releases);
      return send(404);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Options {
  repair?: boolean;
  token?: string | null;
  changelog?: string | null;
}

async function verify({ repair = false, token = "test-token", changelog }: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "release-verify-"));
  dirs.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: NAME, version: state.version }));
  const log =
    changelog === undefined
      ? `# x\n\n## ${state.version}\n\n${NOTES}\n\n## 0.0.1\n\nOld.\n`
      : changelog;
  if (log !== null) writeFileSync(join(dir, "CHANGELOG.md"), log);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    GITHUB_REPOSITORY: REPO,
    GITHUB_SHA: HEAD,
    GITHUB_API_URL: `${base}/gh`,
    GITHUB_SERVER_URL: "https://github.com",
    NPM_REGISTRY_URL: `${base}/npm`,
    RELEASE_VERIFY_ATTEMPTS: "2",
    RELEASE_VERIFY_DELAY_MS: "1",
  };
  if (token !== null) env.GITHUB_TOKEN = token;
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [SCRIPT, ...(repair ? ["--repair"] : [])],
      {
        cwd: dir,
        env,
      },
    );
    return { status: 0, output: `${stdout}${stderr}` };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { status: e.code ?? -1, output: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

describe("release verification (scripts/release-verify.mjs)", () => {
  it("passes a complete release without writing anything", async () => {
    state = complete();
    const { status, output } = await verify({ repair: true });
    expect(output).toContain("Release v1.2.3 is complete.");
    expect(status).toBe(0);
    expect(state.writes).toEqual([]);
  });

  it("authenticates to the GitHub API only, with the given token", async () => {
    state = complete();
    await verify();
    expect(state.authHeaders.length).toBeGreaterThan(0);
    expect(new Set(state.authHeaders)).toEqual(new Set(["Bearer test-token"]));
  });

  it("follows an annotated tag to its commit", async () => {
    state = complete();
    state.tags.set("v1.2.3", { annotated: BUILT });
    expect((await verify()).status).toBe(0);
  });

  it("fails when the version never reached npm, and writes nothing", async () => {
    state = complete();
    state.onNpm = false;
    state.tags.clear();
    state.releases = [];
    const { status, output } = await verify({ repair: true });
    expect(status).toBe(1);
    expect(output).toContain("is not on npm");
    expect(state.writes).toEqual([]);
  });

  // The 0.1.1 failure: npm published, tag and release silently skipped.
  it("fails a partial release (npm only) in verify mode", async () => {
    state = complete();
    state.tags.clear();
    state.releases = [];
    const { status, output } = await verify();
    expect(status).toBe(1);
    expect(output).toContain("Tag v1.2.3 does not exist");
    expect(state.writes).toEqual([]);
  });

  it("repairs a partial release at the provenance commit, not the run's HEAD", async () => {
    state = complete();
    state.tags.clear();
    state.releases = [];
    const { status, output } = await verify({ repair: true });
    expect(output).toContain("Release v1.2.3 is complete.");
    expect(status).toBe(0);
    expect(state.writes).toEqual([
      { method: "POST", path: "git/refs", body: { ref: "refs/tags/v1.2.3", sha: BUILT } },
      {
        method: "POST",
        path: "releases",
        body: { tag_name: "v1.2.3", name: "v1.2.3", body: NOTES, prerelease: false, draft: false },
      },
    ]);
  });

  it("creates only the missing release when the tag exists", async () => {
    state = complete();
    state.releases = [];
    expect((await verify({ repair: true })).status).toBe(0);
    expect(state.writes.map((w) => w.path)).toEqual(["releases"]);
  });

  it("marks a prerelease version's release as a prerelease", async () => {
    state = complete("2.0.0-beta.1");
    state.tags.clear();
    state.releases = [];
    expect((await verify({ repair: true })).status).toBe(0);
    expect(state.writes[1]?.body).toMatchObject({ prerelease: true });
  });

  it("never moves a tag that points at another commit", async () => {
    state = complete();
    state.tags.set("v1.2.3", OTHER);
    const { status, output } = await verify({ repair: true });
    expect(status).toBe(1);
    expect(output).toContain(`points at ${OTHER}`);
    expect(state.writes).toEqual([]);
  });

  it("refuses to duplicate a draft release", async () => {
    state = complete();
    state.releases = [{ tag_name: "v1.2.3", draft: true, prerelease: false, body: "" }];
    const { status, output } = await verify({ repair: true });
    expect(status).toBe(1);
    expect(output).toContain("draft release");
    expect(state.writes).toEqual([]);
  });

  it("writes nothing when the CHANGELOG entry needed for the notes is missing", async () => {
    state = complete();
    state.tags.clear();
    state.releases = [];
    const { status, output } = await verify({
      repair: true,
      changelog: "# x\n\n## 0.0.1\n\nOld.\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('no "## 1.2.3" entry');
    expect(state.writes).toEqual([]);
  });

  it("needs a token to repair", async () => {
    state = complete();
    state.releases = [];
    const { status, output } = await verify({ repair: true, token: null });
    expect(status).toBe(1);
    expect(output).toContain("GITHUB_TOKEN is required");
  });

  it("rejects a release whose prerelease flag contradicts the version", async () => {
    state = complete();
    state.releases = [{ tag_name: "v1.2.3", draft: false, prerelease: true, body: NOTES }];
    const { status, output } = await verify();
    expect(status).toBe(1);
    expect(output).toContain("marked as a prerelease");
  });

  it("only warns when existing release notes differ from the CHANGELOG", async () => {
    state = complete();
    state.releases = [{ tag_name: "v1.2.3", draft: false, prerelease: false, body: "Other." }];
    const { status, output } = await verify();
    expect(status).toBe(0);
    expect(output).toContain("::warning::Release v1.2.3 notes differ");
  });

  it.each([
    ["no provenance", null],
    ["another repository", provenance({ repository: "https://github.com/evil/fork" })],
    ["another workflow", provenance({ path: ".github/workflows/other.yml" })],
    ["another branch", provenance({ ref: "refs/heads/feature" })],
  ])("fails closed on untrusted provenance: %s", async (_label, prov) => {
    state = complete();
    state.provenance = prov;
    state.tags.clear();
    state.releases = [];
    const { status, output } = await verify({ repair: true });
    expect(status).toBe(1);
    expect(output).toContain("::error::Release incomplete");
    expect(state.writes).toEqual([]);
  });

  it("fails closed on GitHub API errors", async () => {
    state = complete();
    state.failGitHub = true;
    const { status, output } = await verify({ repair: true });
    expect(status).toBe(1);
    expect(output).toContain("Unexpected HTTP 500");
  });
});
