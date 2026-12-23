# 0013. Better Auth multi-version compatibility strategy

- **Status:** Accepted; the supported versions were changed in 0.1.5: the minimum is
  now Better Auth 1.7.16 ([compatibility](../architecture/better-auth-compatibility.md#minimum-version-1716))
- **Date:** 2026-11-27

## Context

The plugin targets Better Auth 1.6.x, 1.7.x and the 1.8 beta. Installing
1.6.0, 1.6.35, 1.7.0, 1.7.28 and 1.8.0-beta.11 and diffing their
declarations showed that the APIs are not identical:

- Table-level `indexes` exist only from 1.7.
- `createAuthEndpoint.serverOnly` is missing in 1.6.0.
- The client `$InferServerPlugin` type changed after 1.6.0.
- 1.8 adds runtime schema checks and `onPasswordReset`.

Running the existing suite against each version confirmed the first
difference: it broke typechecking on both 1.6 versions.

## Decision

1. **Single implementation and build.** No version-specific entry points or
   packages.
2. **A minimal compatibility module** (`src/core/compat.ts`):
   - structural `CrmTableIndex` / `CrmSchema` types that are assignable to
     every version's `BetterAuthPluginDBSchema`;
   - `SERVER_ONLY_METADATA`, used with the path-less `createAuthEndpoint`
     overload that exists in all versions.
3. **Use only public entry points present in every target version.** Never
   use `@better-auth/core`.
4. **Peer range** `>=1.6.0 <1.8.0 || >=1.8.0-beta.11 <1.8.0`. The range is
   bounded by what was tested. Prereleases are admitted through an explicit
   comparator, and 1.8.0 stable is excluded until tested.
5. **Empirical verification** by `scripts/compat.sh`: the full typecheck and
   test suite per version, in an isolated copy. CI runs 1.6.0, `release-1.6`,
   1.7.0, `latest` and `beta` (non-blocking), on every PR and weekly.
6. **Tests branch on capabilities** (`betterAuthCapabilities.tableIndexes`),
   not on version numbers.

## Alternatives considered

- **`^1.6.0`**: excludes every 1.8 beta (semver prerelease rules) and
  admits untested future minors.
- **Version-specific builds or `typesVersions`**: these solve type
  differences that structural typing already covers, at a large maintenance
  cost.
- **Dropping 1.6**: simpler, but the only real gap (compound indexes) is a
  documented, mitigable limitation.

## Consequences

- On 1.6, compound unique indexes are not enforced by the database. Services
  must deduplicate.
- Each Better Auth minor needs a matrix run and an explicit range change.
- Supporting 1.6 should be reconsidered at the 1.8.0 release or at 0.1.0.
