# Releasing

> Nothing is released automatically: both steps below are started by a
> maintainer. Before the **first** publish, complete
> [Before the first publish](#before-the-first-publish).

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

## 2. Publish — `task=publish`, `confirm=@gosiedigital/better-auth-crm`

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

## Before the first publish

The workflow cannot check these. Confirm each before the first
`task=publish`:

1. **The repository is public.** `publishConfig.provenance` is `true`.
   npm requires "a public `repository` that matches (case-sensitive) where
   you are publishing with provenance from"; packages built in a private
   repository are rejected at the registry and nothing is published. Make
   the repository public, or decide to publish without provenance (remove
   `provenance` from `package.json` and `id-token: write` from the publish
   job); that is a supply-chain decision, not a workaround.
2. **`repository.url` in `package.json` matches the repository exactly,
   including case** (`GosieDigital/better-auth-crm`). It does.
3. **The npm scope `@gosiedigital` is yours.** The package is published as
   `@gosiedigital/better-auth-crm` (public). The scope exists on npm; confirm that it is your npm user
   or organization, and that the account behind `NPM_TOKEN` may publish new
   packages to it. A scope cannot be published to by anyone else's token.
4. **The one-time setup below is done:** `main` protection, the
   `npm-publish` environment with reviewers, `NPM_TOKEN` as an environment
   secret, and PR creation for `task=version`.

Then:

1. Close any open "chore: version packages" PR that was generated before the
   current `main` (its base is an older commit), then run `task=version` on
   `main`. It force-pushes `changeset-release/main` from the current
   changesets and opens a fresh version PR (it would otherwise update the
   open one in place). Never merge a version PR generated from an older
   `main`: it sets the version without consuming the current changesets, so
   the next `task=version` would skip to the following minor.
2. Review the PR: `package.json` is `0.1.0` and `CHANGELOG.md` describes the
   release. Merge it once CI is green.
3. Run `task=publish` with `confirm=@gosiedigital/better-auth-crm` and approve the
   `npm-publish` deployment for the merged version commit.
4. Check the result: `npm view @gosiedigital/better-auth-crm version` reports the new
   version with provenance on npmjs.com, and the git tag and GitHub release
   for it exist (Changesets tags a single-package repository `v0.1.0`).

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
   token with read and write access and an expiry. A token cannot be limited
   to a package that does not exist yet: for the first publish, limit it to
   the `@gosiedigital` scope; afterwards, replace it with one limited to
   `@gosiedigital/better-auth-crm`.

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
