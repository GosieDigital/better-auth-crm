# Releasing

> The package is an unpublished Developer Preview. Nothing is released
> automatically: both steps below are started by a maintainer.

Releases use [Changesets](https://github.com/changesets/changesets). Every PR
that changes the published package adds a changeset (`pnpm changeset`). The
**Release** workflow (`.github/workflows/release.yml`) has no push trigger;
run it from **Actions → Release → Run workflow**, or with
`gh workflow run release.yml -f task=<task>`.

## 1. Version — `task=version`

Runs the full check, then turns the pending changesets into a
**"chore: version packages"** pull request from `changeset-release/main`
(`package.json` version, `CHANGELOG.md`, changesets removed). Running it again
updates that PR. Nothing is published. Review and merge it like any other PR.

## 2. Publish — `task=publish`, `confirm=better-auth-crm`

Publishes the version on `main` to npm (with provenance) and creates the git
tag and GitHub release. It refuses to run:

- from any branch other than `main`;
- without typing the package name in `confirm`;
- while changesets are still pending — the version PR is not merged yet, and
  publishing would release the unversioned `package.json` (e.g. `0.0.0`).

The job runs in the `npm-publish` environment, so it can require an approval.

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
2. **Environment** — create `npm-publish` (_Settings → Environments_), add
   required reviewers and restrict it to the `main` branch.
3. **npm credentials** — add `NPM_TOKEN` as an `npm-publish` environment
   secret (not a repository secret), or configure npm trusted publishing for
   this repository and workflow.

## Permissions

The workflow defaults to no token permissions. The check job is read-only;
only the version job can push and open PRs, and only the publish job can push
tags, create releases and request an OIDC token (`id-token: write`, for
provenance). The version job has no `publish` command at all.
