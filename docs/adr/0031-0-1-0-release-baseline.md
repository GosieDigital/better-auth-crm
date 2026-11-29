# 0031. 0.1.0 release baseline: stable names, 0.x versioning, peer range

- **Status:** Accepted
- **Date:** 2026-11-28
- **Refines:** [0009](0009-mvp-scope.md) (MVP scope),
  [0013](0013-better-auth-multi-version-compatibility.md) (Better Auth
  versions and beta policy)

## Context

`0.1.0` is the first version published to npm. Until now the package was
`0.0.0` and unpublished, so changes could rename endpoints, reshape the
schema or change policy behavior without affecting anyone. Several questions
were deliberately left open "before 0.1": endpoint naming
([api-design.md](../api/api-design.md#unresolved-design-questions-), question
5), whether to wait for Better Auth 1.8.0, and what "schema freeze" means.
The pending changesets describe the development history (intermediate
designs, "breaking" changes against unpublished states), not the release.

## Decision

1. **Names are public API from 0.1.0 on.** Endpoint keys (`crmVerbNoun`,
   for example `crmGetContact`), HTTP paths (`/crm/<resource>/<action>`),
   error codes (`CRM_ERROR_CODES`), event names, permission statements
   (`crmStatements`), exported types and the table and field names of the
   plugin schema. The prefix form is kept: it sorts and greps well, and
   nothing argues for a rename.
2. **0.x versioning.** While the version is `0.x`, a **minor** release may
   break: endpoint input or output, schema changes that need a migration,
   stricter validation or authorization. Each such change has a changeset
   marked **Breaking** with upgrade steps. A **patch** release does not
   break and does not change the schema.
3. **Schema baseline.** The `0.1.0` schema is the baseline for migrations:
   later schema changes are migrations of it and are announced in the
   changelog. Databases created from pre-release (`0.0.0`) builds are not
   supported upgrade paths; recreate them.
4. **Better Auth peer range unchanged:**
   `>=1.6.0 <1.8.0 || >=1.8.0-beta.11 <1.8.0`. The release does not wait
   for Better Auth 1.8.0, which is not released (on 2026-11-28 `latest` is
   1.7.29 and `beta` is 1.8.0-beta.12). 1.8.0 stable is admitted in a later
   release once the full suite passes against it (ADR 0013 beta policy).
5. **One changelog entry for 0.1.0.** The development changesets are
   replaced by a single changeset that describes what `0.1.0` contains, so
   the first `CHANGELOG.md` entry is accurate for new users. The history
   stays in git, the PRs and the ADRs.
6. **Tested databases** are what the README states: SQLite, PostgreSQL 16
   and MySQL 8.4 (full suite in CI) and Better Auth's memory adapter.
   MongoDB is not tested.
7. **Package name `@gosiedigital/better-auth-crm`**, published with public
   access. The scoped name ties the package to its publisher on npm; the
   GitHub repository keeps its name. Imports are
   `@gosiedigital/better-auth-crm` and `@gosiedigital/better-auth-crm/client`,
   and module augmentation targets `"@gosiedigital/better-auth-crm"`. This
   amends ADR 0006, which named the unscoped `better-auth-crm`.

## Alternatives considered

- **Keep the 21 development changesets.** Rejected: the generated changelog
  would describe removed designs (server-only deal endpoints, schema-only
  notes, removed events) and "breaking" changes nobody could have depended
  on.
- **Wait for Better Auth 1.8.0.** Rejected: its release date is unknown,
  and the supported range covers every current stable release.
- **The unscoped name `better-auth-crm`.** It was free on npm, but an
  unscoped name says nothing about its publisher, and the owner chose the
  `@gosiedigital` scope.
- **Start at 1.0.0.** Rejected: the API has not been used outside this
  repository yet; `0.x` signals that minor releases may still break.

## Consequences

- Renaming an endpoint, error code or event is now a breaking change.
- Publishing needs write access to the `@gosiedigital` npm scope and a public
  source repository for provenance ([releasing.md](../guides/releasing.md#before-the-first-publish)).
- Schema changes need migration notes in their changeset.
- Deferred until after 0.1.0: the getting-started walkthrough and example
  app (roadmap B-06), the renamed-models integration suite (B-08), Better
  Auth 1.8.0 stable, MongoDB testing, custom attributes and segments.
