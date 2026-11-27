# 0004. Database agnosticism

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Better Auth supports Kysely dialects (Postgres, MySQL, SQLite, MSSQL, D1),
Prisma, Drizzle, MongoDB and an in-memory adapter. A CRM that is tied to one
database, or that uses raw SQL, would exclude most of these users.

## Decision

- Tables are declared through the plugin `schema`, using portable field types
  only. The user's Better Auth tooling generates migrations.
- All data access goes through Better Auth's `DBAdapter`, using only its
  `where` operators.
- No database drivers are dependencies of the package.
- Invariants that need constraints the abstraction cannot express (for example
  CHECK) are enforced in the validation layer.

## Alternatives considered

- **Postgres-first with JSONB queries.** Richer querying, but it excludes
  MongoDB, SQLite and D1 users.
- **Raw Kysely access.** It would not work with the Prisma, Drizzle or Mongo
  adapters.

## Consequences

- Some features need schema design instead of query power. Examples: custom
  attribute filtering (ADR 0008) and segment evaluation.
- Integration tests run the same suite across adapters.
