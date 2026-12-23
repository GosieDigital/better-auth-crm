# Releasing

> Nothing is released automatically: both steps below are started by a
> maintainer. Some setup can only be done by the repository and npm package
> owner — see [Owner setup](#owner-setup).

Releases use [Changesets](https://github.com/changesets/changesets) (CLI v3)
and [`changesets/action`](https://github.com/changesets/action) v2. Every PR
that changes the published package adds a changeset (`pnpm changeset`). The
**Release** workflow (`.github/workflows/release.yml`) has no push trigger;
run it from **Actions → Release → Run workflow**, or with
`gh workflow run release.yml -f task=<task>`. Background:
[ADR 0032](../adr/0032-release-automation-and-trusted-publishing.md).

## 1. Version — `task=version`

Dispatch it from `main` (on any other branch the job is skipped). Runs the
full check, then turns the pending changesets into a
**"chore: version packages"** pull request from `changeset-release/main`
(`package.json` version, `CHANGELOG.md`, changesets removed). Running it again
updates that PR. Nothing is published. Review it and merge it once the
required CI checks pass.

Never merge a version PR generated from an older `main`: it sets the version
without consuming the current changesets. If `main` moved, run `task=version`
again (the required "up to date" check enforces this).

## 2. Publish — `task=publish`, `confirm=@gosiedigital/better-auth-crm`

Dispatch from `main` after the version PR is merged, and approve the
`npm-publish` deployment for the merged version commit. The publish job:

1. **Refuses** to run from any branch but `main`, without the package name in
   `confirm`, while changesets are pending, or unless `package.json` has a
   valid SemVer version other than `0.0.0` (`scripts/release-guard.mjs`,
   tested in `tests/unit/release-guard.test.ts`).
2. **Publishes to npm** with `pnpm release` (`pnpm build && changeset
   publish`), authenticated by **npm trusted publishing** (OIDC — no npm token
   exists in the workflow) and with provenance. A version already on npm is
   skipped, never published twice.
3. **Creates the git tag `v<version>` and the GitHub release** — the release
   notes are the version's `CHANGELOG.md` section. `changesets/action` learns
   what was published from the `CHANGESETS_OUTPUT` file Changesets CLI v3
   writes (`tests/unit/changesets-contract.test.ts`).
4. **Verifies the release** (`scripts/release-verify.mjs --repair`, tested in
   `tests/unit/release-verify.test.ts`). The job fails unless npm serves the
   version, its npm provenance names this repository's `release.yml` on
   `main`, the tag points at the commit that provenance names, and a published
   GitHub release exists for the tag. If the tag or release is missing it
   creates it — at the provenance commit, never at the run's HEAD. It never
   publishes, moves a tag, or edits an existing release.

The `if:` and guard steps stop honest mistakes; a dispatch runs the workflow
file of the selected branch, so a branch could drop them. The security
boundary is the `npm-publish` environment (main only, required reviewers) plus
the npm trusted-publisher entry, which only accepts `release.yml` in that
environment. Environment reviewers approve a **run**, not a diff: check that
the run's commit is the merged version commit.

## Verify a release

The publish job's summary lists each check. To check by hand:

```sh
npm view @gosiedigital/better-auth-crm@<version> version dist.attestations.provenance
git ls-remote --tags origin v<version>          # must be the released commit
gh release view v<version>                      # notes = CHANGELOG.md section
```

The read-only form of the workflow's check:
`GITHUB_REPOSITORY=GosieDigital/better-auth-crm node scripts/release-verify.mjs`
(run in a checkout at the release commit; no token needed).

## Recover from a partial release

**npm has the version, but the tag or GitHub release is missing** (the 0.1.1
case): re-run `task=publish` from `main`. Changesets skips the already
published version, and the verification step creates the missing tag and/or
release at the commit npm's provenance names. This works even if `main` has
moved on, as long as `package.json` on `main` still has that version and no
changesets are pending (the release guard refuses otherwise).

**The npm publish failed:** nothing was released. Fix the cause (usually
authentication — see below) and re-run `task=publish`.

**The job fails with "Tag v… points at …":** a tag exists at a different
commit than the published package. The workflow never moves tags. Find out
how the tag was created; only if it is wrong, delete it
(`git push origin :refs/tags/v<version>`) and re-run `task=publish`.

**A draft release exists for the tag:** publish or delete the draft, then
re-run `task=publish`.

**`package.json` on `main` is already at a newer version:** create the old
release by hand at the provenance commit
(`npm view …@<version> dist.attestations`, then
`gh release create v<version> --target <commit> --notes-file <section>`).

A published npm version can never be overwritten; a broken release is fixed
by publishing a new patch version (`npm deprecate` the broken one if needed).

## Owner setup

These settings cannot be made or checked from the repository.

### npm trusted publishing (package owner, on npmjs.com)

Trusted publishing replaces the npm token: npm accepts a short-lived OIDC
token that GitHub issues to this workflow only. It needs npm ≥ 11.5.1 (the job
installs it; pnpm hands the tarball to that npm), a GitHub-hosted runner, a
public repository and `id-token: write` (the publish job has it).

1. **npmjs.com → `@gosiedigital/better-auth-crm` → Settings → Trusted
   publishing → GitHub Actions**, all fields case-sensitive:
   - Organization or user: `GosieDigital`
   - Repository: `better-auth-crm`
   - Workflow filename: `release.yml`
   - Environment name: `npm-publish`
2. Publish the next release with `task=publish`. npm's documentation says a
   new trusted-publisher entry expires unless it completes its first publish
   within 2 days, so add it shortly before releasing. Until it exists, publishing fails with
   `ENEEDAUTH`/`E404` and nothing is published.
3. **After that publish succeeded**, and only then:
   - delete the `NPM_TOKEN` secret from the `npm-publish` environment (the
     workflow no longer reads it);
   - revoke that token on npmjs.com (**Access Tokens**);
   - set **Settings → Publishing access → Require two-factor authentication
     and disallow tokens**. Trusted publishing keeps working; tokens can no
     longer publish.

**Emergency token fallback** (only if trusted publishing is unavailable):
create a granular token on npmjs.com with _Read and write_ on **only**
`@gosiedigital/better-auth-crm`, the shortest practical expiry, and _bypass
2FA_ (required for non-interactive publishing). Store it only as the
`npm-publish` **environment** secret `NPM_TOKEN`, and add `registry-url:
https://registry.npmjs.org` to `setup-node` and
`env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` to the changesets step of the
publish job, in a reviewed PR. Revert that PR and revoke the token afterwards.
Rotate by creating the new token, replacing the secret, then revoking the old
one.

### `main` branch ruleset (repository admin)

`main` is protected by the repository ruleset **`main`** (Settings → Rules →
Rulesets; there is no classic branch protection). It requires a pull request
with one approval, blocks force pushes and deletion, and has no bypass list.
Its **Require status checks to pass** rule must list these checks, with
_Require branches to be up to date before merging_ on and the source set to
**GitHub Actions**:

```text
Lint, typecheck, test, build (Node 22)
Lint, typecheck, test, build (Node 24)
PostgreSQL 16 (full test suite)
MySQL 8.4 (full test suite)
MongoDB 7 (full test suite)
Better Auth 1.7.16
Better Auth latest
```

These are the CI jobs that run on every pull request
(`tests/unit/required-checks.test.ts` keeps this list in sync with `ci.yml`).
One more check runs on every pull request but is not in the rule yet; adding it
is the owner's decision: `PostgreSQL 16, Better Auth 1.7.16 (full test suite)`.
`Better Auth beta` is informational (`continue-on-error`) and must **not** be
required. The Release workflow pushes only tags and the
`changeset-release/main` branch, so the ruleset does not block releasing.

Keep the bypass list empty — in particular, no bypass for the
`RELEASE_PR_TOKEN` identity or GitHub Actions. With a single maintainer, one
required approval means nobody can merge (authors cannot approve their own
PRs); lower it to 0 rather than adding a bypass, and keep the status checks.

### `npm-publish` environment (repository admin)

Settings → Environments → `npm-publish`:

- _Required reviewers_, with _Prevent self-review_ when at least two
  maintainers can approve;
- _Allow administrators to bypass configured protection rules_ **off**;
- _Deployment branches and tags_ → _Selected branches and tags_ → `main`
  only.

### Version PR creation (repository admin)

Either add a `RELEASE_PR_TOKEN` repository secret — a GitHub App token or a
fine-grained token with _Contents_ and _Pull requests_ read/write on this
repository only, with an expiry (recommended: CI then runs on the version PR,
which the required checks need) — or enable _Settings → Actions → General →
Allow GitHub Actions to create and approve pull requests_. A PR opened with the
workflow's own token gets no CI run, so it cannot satisfy the required checks
until someone pushes to it. `RELEASE_PR_TOKEN` is readable by any workflow on
any branch: give it to an identity that is not an admin and has no ruleset
bypass. It never grants publishing.

## Permissions

The workflow defaults to no token permissions and never runs on push. The
check job is read-only. Only the version job can push (the
`changeset-release/main` branch) and open PRs; it has no publish script. Only
the publish job can create tags and releases (`contents: write`) and request
an OIDC token (`id-token: write`, for npm trusted publishing and provenance).
No checkout persists git credentials; `changesets/action` and the
verification step use the job token explicitly.

## Known limitations

- Trusted publishing is configured in the workflow but proven only by the first
  real publish after the owner adds the npm trusted-publisher entry.
- Third-party actions are pinned to commit SHAs (with the version in a
  comment) and are not updated automatically; bump them deliberately.
- The 0.1.1 GitHub release was created by hand with GitHub's generated notes,
  not the `CHANGELOG.md` entry; the verification step reports this as a
  warning only.
