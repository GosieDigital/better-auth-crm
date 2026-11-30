# 0032. Release automation: changesets/action v2, release verification, npm trusted publishing

- **Status:** Accepted
- **Date:** 2026-11-30
- **Refines:** [0012](0012-tooling.md) (tooling: Changesets and `changesets/action`)

## Context

The 0.1.1 publish run (Release run 46390795896, attempt 3) published
`@gosiedigital/better-auth-crm@0.1.1` with provenance and reported success,
but created no git tag and no GitHub release; both were added by hand later.

Cause, from the run log and the sources: the workflow used
`changesets/action@v1`, which finds published packages by matching
`New tag:` in the output of `changeset publish`. The repository uses
Changesets CLI v3 (3.0.3), which creates the tags locally but prints a
progress line (`Created git tags.`) instead, and reports them as `git-tag`
events in the file named by `CHANGESETS_OUTPUT`. v1 found nothing, so it
pushed no tag, created no release, and exited 0. `changesets/action` v2 reads
that file and refuses CLI v2.

Two gaps remain with v2: it only warns when a tag push fails or the output
file is missing, and re-running a publish whose npm step already succeeded
creates nothing — Changesets drops versions that are already on npm from its
plan. A partial release can still look green and cannot be completed by a
re-run.

Publishing used an npm token with publish rights and 2FA bypass, stored in the
`npm-publish` environment. npm trusted publishing (OIDC) needs npm ≥ 11.5.1;
Node 22 bundles npm 10, and pnpm 10 publishes by calling the `npm` on `PATH`.

## Decision

1. Use `changesets/action` v2 for both jobs, pinned to a commit SHA, with the
   v2 inputs; tags and releases come from `CHANGESETS_OUTPUT`.
2. After publishing, `scripts/release-verify.mjs --repair` makes success
   mean "npm version, tag and release all exist and agree". The source commit
   is taken from the npm provenance (which must name this repository's
   `release.yml` on `main`); the script creates a missing tag at that commit
   and a missing release from `CHANGELOG.md`, and otherwise fails. It never
   publishes, moves a tag or edits a release, and runs even when the publish
   step fails.
3. Publish with npm trusted publishing: `id-token: write`, npm 11 installed
   in the job, and no npm token anywhere in the workflow, so a missing
   trusted-publisher entry fails instead of falling back to a long-lived
   credential. The npm-side configuration is an owner step
   ([releasing.md](../guides/releasing.md#owner-setup)).
4. Require the CI checks that run on every pull request in the `main`
   ruleset (owner step), with the list kept in sync with `ci.yml` by a test.

## Alternatives considered

- **Downgrade to Changesets CLI v2 to keep `changesets/action@v1`.**
  Rejected: v1 relies on undocumented console output, and v2 is the supported
  combination for CLI v3.
- **Replace `changesets/action` with custom shell steps.** Rejected: more
  code to own; the verification step covers only what the action cannot.
- **Keep the npm token as a fallback next to OIDC.** Rejected: npm silently
  falls back to a configured token when the OIDC exchange fails, so the
  long-lived credential would stay in use unnoticed. A documented,
  temporary token fallback exists for emergencies.
- **Tag the run's HEAD when repairing.** Rejected: `main` may have moved
  since the publish; provenance names the commit that was actually built.

## Consequences

- A release is green only when npm, the tag and the GitHub release agree; a
  partial release is completed by re-running `task=publish`.
- Until the owner adds the npm trusted-publisher entry, publishing fails
  without publishing anything. Trusted publishing is proven only by the first
  real publish.
- Pinned action SHAs must be bumped deliberately.
