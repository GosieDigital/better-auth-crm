# Releasing

> The package is an unpublished Developer Preview. Nothing is released
> automatically: both steps below are started by a maintainer.

Releases use [Changesets](https://github.com/changesets/changesets). Every PR
that changes the published package adds a changeset (`pnpm changeset`). The
**Release** workflow (`.github/workflows/release.yml`) has no push trigger;
run it from **Actions → Release → Run workflow**, or with
`gh workflow run release.yml -f task=<task>`.

## 1. Version — `task=version`

Dispatch it from `main` (on any other branch the job is skipped). Runs the
full check, then turns the pending changesets into a
**"chore: version packages"** pull request from `changeset-release/main`
(`package.json` version, `CHANGELOG.md`, changesets removed). Running it again
updates that PR. Nothing is published. Review and merge it like any other PR.

## 2. Publish — `task=publish`, `confirm=better-auth-crm`

Publishes the version on `main` to npm (with provenance) and creates the git
tag and GitHub release. It refuses to run:

- from any branch other than `main` (the job is skipped);
- without typing the package name in `confirm`;
- while changesets are still pending — the version PR is not merged yet;
- unless `package.json` has a valid SemVer `version` other than the
  unversioned `0.0.0` (or a `0.0.0-…` prerelease).

The last two checks are `scripts/release-guard.mjs`, which fails closed: a
missing `.changeset/` directory, a missing or unreadable `package.json`, or any
unexpected error also stops the publish. It runs before dependencies are
installed and is covered by `tests/unit/release-guard.test.ts`.

The job runs in the `npm-publish` environment and waits for a reviewer's
approval there.

These checks live in the workflow file, and a dispatch runs the workflow file
**of the selected branch** — someone with write access could dispatch a branch
whose copy drops them. They prevent mistakes; the **environment** is the
security boundary. That is why the environment settings below are required,
not optional.

The environment only admits `main`, so it is only as strong as `main` itself:
anyone who can push to `main` directly can get their commit published after
one approval. Protect `main` (step 2 below). Environment reviewers approve a
**run**, not a diff — before approving, check that the run's commit is the
merged Version Packages commit (or a reviewed commit after it).

## One-time repository setup (admins)

1. **Pull request creation for `task=version`** — either:
   - add a `RELEASE_PR_TOKEN` secret: a GitHub App installation token or a
     fine-grained token with _Contents_ and _Pull requests_ read/write on this
     repository (recommended: CI then also runs on the version PR, which it
     does not for PRs opened with the workflow's own token); or
   - enable _Settings → Actions → General → Allow GitHub Actions to create and
     approve pull requests_ (organization policy may override it).

   Without either, `task=version` pushes `changeset-release/main` but fails to
   open the PR — the failure seen on `main` before this workflow was changed.

   `RELEASE_PR_TOKEN` is a repository secret, so — unlike `NPM_TOKEN` — any
   workflow on any branch can read it. Keep it to _Contents_ and _Pull
   requests_ on this repository only, with an expiry, owned by an identity
   that is **not** an admin and is not on any bypass list of the `main`
   protection (otherwise it could push to `main` directly). It never grants
   publishing.
2. **Protect `main` (required)** — a branch protection rule or ruleset that
   requires a pull request with at least one approving review, blocks force
   pushes and deletion, and requires the CI status checks. Do not allow
   bypass for the `RELEASE_PR_TOKEN` identity or for GitHub Actions.
3. **Environment (required)** — create `npm-publish` (_Settings →
   Environments_) with:
   - _Required reviewers_, with _Prevent self-review_ enabled when at least
     two maintainers can approve (otherwise the only maintainer cannot
     release);
   - _Allow administrators to bypass configured protection rules_ **off**;
   - _Deployment branches and tags_ → _Selected branches and tags_ → the
     branch `main` only (no tag rules, no wildcards).
4. **npm credentials (required)** — add `NPM_TOKEN` as an `npm-publish`
   **environment** secret. Never as a repository or organization secret: those
   are readable by a workflow dispatched from any branch. Use a granular npm
   token limited to this package, with an expiry.

   npm trusted publishing (OIDC, no token) is not wired up or tested in this
   workflow: it needs a newer npm than Node 22 bundles and a trusted-publisher
   entry on npmjs.com. Treat it as a follow-up change, not a drop-in
   alternative.

## Permissions

The workflow defaults to no token permissions and never runs on push, so
merging to `main` (including the Version Packages PR) starts nothing. The
check job is read-only;
only the version job can push and open PRs, and only the publish job can push
tags, create releases and request an OIDC token (`id-token: write`, for
provenance). The version job has no `publish` command at all.

## Known limitations

- Third-party actions (`changesets/action`, `pnpm/action-setup`, …) are
  pinned to major-version tags, not commit SHAs. `changesets/action` runs with
  `NPM_TOKEN` and `contents: write`; pinning it to a reviewed SHA is a
  recommended follow-up.
- None of the GitHub settings above can be verified from the repository; an
  admin has to confirm them before the first `task=publish`.
