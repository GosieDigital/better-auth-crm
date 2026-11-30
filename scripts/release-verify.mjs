#!/usr/bin/env node
// Post-publish verification (and repair) for the Release workflow (task=publish).
//
// Run from the repository root after `changesets/action`:
//
//   node scripts/release-verify.mjs            # verify only (read-only)
//   node scripts/release-verify.mjs --repair   # also create a missing tag / GitHub release
//
// A release is complete only when all of these hold for the version in
// package.json (tag `v<version>`, Changesets' tag name for a single package):
//
//   1. npm serves <name>@<version>;
//   2. its npm provenance names this repository, the release workflow on
//      refs/heads/main, and a source commit C;
//   3. the git tag exists and points at C;
//   4. a published (non-draft) GitHub release exists for the tag, marked as a
//      prerelease exactly when the version is one.
//
// Why this exists: `changesets/action` only logs a warning when it cannot push
// a tag or finds no publish output, and re-running a publish whose npm step
// already succeeded creates neither tag nor release (Changesets skips versions
// already on npm). Without this step a partial release reports success — what
// happened with 0.1.1. See docs/guides/releasing.md.
//
// --repair only ever creates what is missing, at the commit npm's provenance
// names (never HEAD): it never publishes to npm, never moves or deletes a tag,
// and never edits an existing release. Anything it cannot prove fails closed.
//
// Environment: GITHUB_REPOSITORY (owner/repo, required), GITHUB_TOKEN (required
// for --repair writes), GITHUB_API_URL, GITHUB_SERVER_URL, NPM_REGISTRY_URL,
// RELEASE_VERIFY_ATTEMPTS / RELEASE_VERIFY_DELAY_MS (npm propagation retries),
// GITHUB_STEP_SUMMARY. Node built-ins only.

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const WORKFLOW_PATH = ".github/workflows/release.yml";
const RELEASE_REF = "refs/heads/main";
const SLSA_V1 = "https://slsa.dev/provenance/v1";

class ReleaseError extends Error {}

const env = process.env;
const repair = process.argv.slice(2).includes("--repair");
const apiUrl = (env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
const serverUrl = (env.GITHUB_SERVER_URL || "https://github.com").replace(/\/$/, "");
const registryUrl = (env.NPM_REGISTRY_URL || "https://registry.npmjs.org").replace(/\/$/, "");
const attempts = positiveInt(env.RELEASE_VERIFY_ATTEMPTS, 12);
const delayMs = positiveInt(env.RELEASE_VERIFY_DELAY_MS, 10_000);
const summary = [];

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function log(line) {
  console.log(line);
  summary.push(`- ${line}`);
}

function writeSummary(title) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${title}\n\n${summary.join("\n")}\n`);
  } catch {
    // The summary is informational only.
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function http(method, url, { body, auth = true } = {}) {
  const headers = {
    accept: "application/vnd.github+json, application/json",
    "user-agent": "release-verify",
    "x-github-api-version": "2022-11-28",
  };
  if (auth && env.GITHUB_TOKEN && url.startsWith(apiUrl)) {
    headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  }
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, json };
}

/** GET that maps 404 to `undefined` and fails closed on anything but 200. */
async function getJson(url, what) {
  const { status, json } = await http("GET", url);
  if (status === 404) return undefined;
  if (status !== 200 || json === undefined) {
    throw new ReleaseError(`Unexpected HTTP ${status} while reading ${what}.`);
  }
  return json;
}

/** npm can take a moment to serve a version (and its attestations) after publishing. */
async function getJsonEventually(url, what) {
  for (let attempt = 1; ; attempt++) {
    const json = await getJson(url, what);
    if (json !== undefined || attempt >= attempts) return json;
    console.log(`${what} not available yet (attempt ${attempt}/${attempts}); retrying…`);
    await sleep(delayMs);
  }
}

function readPackage() {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  if (typeof pkg?.name !== "string" || typeof pkg?.version !== "string") {
    throw new ReleaseError("package.json has no name or version.");
  }
  return { name: pkg.name, version: pkg.version };
}

/** The body Changesets gives a release: the CHANGELOG section of this version. */
function changelogEntry(version) {
  let text;
  try {
    text = readFileSync(join(process.cwd(), "CHANGELOG.md"), "utf8");
  } catch {
    return undefined;
  }
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## /.test(line));
  const body = (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
  return body || undefined;
}

/** Source commit of the published version, from its SLSA provenance. */
async function provenanceCommit(name, version) {
  const escaped = name.replace("/", "%2f");
  const doc = await getJsonEventually(
    `${registryUrl}/-/npm/v1/attestations/${escaped}@${version}`,
    `npm provenance of ${name}@${version}`,
  );
  const repoUrl = `${serverUrl}/${env.GITHUB_REPOSITORY}`;
  for (const attestation of doc?.attestations ?? []) {
    if (attestation?.predicateType !== SLSA_V1) continue;
    const payload = attestation.bundle?.dsseEnvelope?.payload;
    if (typeof payload !== "string") continue;
    const statement = JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
    const build = statement?.predicate?.buildDefinition;
    const workflow = build?.externalParameters?.workflow;
    if (workflow?.repository !== repoUrl) {
      throw new ReleaseError(
        `${name}@${version} was built from ${workflow?.repository}, not ${repoUrl}.`,
      );
    }
    if (workflow?.path !== WORKFLOW_PATH || workflow?.ref !== RELEASE_REF) {
      throw new ReleaseError(
        `${name}@${version} was built by ${workflow?.path}@${workflow?.ref}, ` +
          `not ${WORKFLOW_PATH}@${RELEASE_REF}.`,
      );
    }
    const commit = build?.resolvedDependencies?.[0]?.digest?.gitCommit;
    if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) {
      throw new ReleaseError(`The provenance of ${name}@${version} names no source commit.`);
    }
    return commit;
  }
  throw new ReleaseError(
    `${name}@${version} has no SLSA provenance on npm; cannot prove which commit it was built from.`,
  );
}

/** Commit a tag points at (peeling an annotated tag), or `undefined` if there is no tag. */
async function tagCommit(repo, tag) {
  const ref = await getJson(`${apiUrl}/repos/${repo}/git/ref/tags/${tag}`, `tag ${tag}`);
  if (ref === undefined) return undefined;
  if (ref.object?.type === "commit") return ref.object.sha;
  if (ref.object?.type === "tag") {
    const obj = await getJson(`${apiUrl}/repos/${repo}/git/tags/${ref.object.sha}`, `tag ${tag}`);
    if (obj?.object?.type === "commit") return obj.object.sha;
  }
  throw new ReleaseError(`Tag ${tag} does not resolve to a commit.`);
}

async function findRelease(repo, tag) {
  const release = await getJson(`${apiUrl}/repos/${repo}/releases/tags/${tag}`, `release ${tag}`);
  if (release !== undefined) return release;
  // Draft releases are not returned by tag; look for one so it is not duplicated.
  const list = await getJson(`${apiUrl}/repos/${repo}/releases?per_page=100`, "releases");
  return (list ?? []).find((r) => r?.tag_name === tag);
}

function requireWrite(what) {
  if (!repair) throw new ReleaseError(`${what} Re-run with --repair (task=publish) to create it.`);
  if (!env.GITHUB_TOKEN) throw new ReleaseError(`${what} GITHUB_TOKEN is required to create it.`);
}

async function main() {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new ReleaseError("GITHUB_REPOSITORY (owner/repo) is not set.");
  }
  const { name, version } = readPackage();
  const tag = `v${version}`;
  const prerelease = version.includes("-");

  // 1. npm serves the version.
  const escaped = name.replace("/", "%2f");
  const published = await getJsonEventually(
    `${registryUrl}/${escaped}/${version}`,
    `${name}@${version} on npm`,
  );
  if (published === undefined) {
    throw new ReleaseError(`${name}@${version} is not on npm. Nothing was released.`);
  }
  log(`npm: ${name}@${version} is published.`);

  // 2. Provenance proves which commit it was built from.
  const commit = await provenanceCommit(name, version);
  log(`provenance: built from ${commit} by ${WORKFLOW_PATH} on ${RELEASE_REF}.`);
  if (env.GITHUB_SHA && env.GITHUB_SHA !== commit) {
    log(`note: this run is at ${env.GITHUB_SHA}; the release belongs to ${commit}.`);
  }

  // Everything a repair needs is checked before anything is written.
  let release = await findRelease(repo, tag);
  const body = changelogEntry(version);
  if (release === undefined && body === undefined) {
    throw new ReleaseError(`CHANGELOG.md has no "## ${version}" entry for the release notes.`);
  }
  if (release?.draft) {
    throw new ReleaseError(
      `A draft release for ${tag} exists. Publish or delete it, then re-run task=publish.`,
    );
  }

  // 3. The tag points at the provenance commit.
  const tagged = await tagCommit(repo, tag);
  if (tagged === undefined) {
    requireWrite(`Tag ${tag} does not exist.`);
    const { status } = await http("POST", `${apiUrl}/repos/${repo}/git/refs`, {
      body: { ref: `refs/tags/${tag}`, sha: commit },
    });
    if (status !== 201) throw new ReleaseError(`Creating tag ${tag} failed (HTTP ${status}).`);
    log(`repaired: created tag ${tag} at ${commit}.`);
  } else if (tagged !== commit) {
    throw new ReleaseError(
      `Tag ${tag} points at ${tagged}, but ${name}@${version} was built from ${commit}. ` +
        "Tags are never moved automatically; resolve this by hand (docs/guides/releasing.md).",
    );
  } else {
    log(`git: tag ${tag} points at ${commit}.`);
  }

  // 4. A published GitHub release exists for the tag.
  if (release === undefined) {
    requireWrite(`GitHub release ${tag} does not exist.`);
    const { status, json } = await http("POST", `${apiUrl}/repos/${repo}/releases`, {
      body: { tag_name: tag, name: tag, body, prerelease, draft: false },
    });
    if (status !== 201) throw new ReleaseError(`Creating release ${tag} failed (HTTP ${status}).`);
    release = json;
    log(`repaired: created GitHub release ${tag} from CHANGELOG.md.`);
  } else {
    log(`github: release ${tag} is published.`);
  }
  if (Boolean(release?.prerelease) !== prerelease) {
    throw new ReleaseError(
      `Release ${tag} is ${release?.prerelease ? "" : "not "}marked as a prerelease, ` +
        `but ${version} is ${prerelease ? "" : "not "}a prerelease version.`,
    );
  }
  if (body !== undefined && typeof release?.body === "string" && !release.body.includes(body)) {
    console.log(
      `::warning::Release ${tag} notes differ from the CHANGELOG.md entry for ${version}.`,
    );
    summary.push(`- warning: release ${tag} notes differ from CHANGELOG.md.`);
  }

  log(`Release ${tag} is complete.`);
}

try {
  await main();
  writeSummary("Release verified");
} catch (error) {
  // Anything unexpected must fail the release, never pass it.
  const message = error instanceof Error ? error.message : String(error);
  console.error(`::error::Release incomplete: ${message}`);
  summary.push(`- **error:** ${message}`);
  writeSummary("Release incomplete");
  process.exit(1);
}
