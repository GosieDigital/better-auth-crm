# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

This is an open-source library that contributors will join over time. Decisions
such as "why no ORM" or "why `crm`-prefixed tables" are easy to forget and
costly to re-litigate.

## Decision

Record every significant architectural decision as an ADR in `docs/adr/`,
using `template.md`. Number ADRs sequentially. Accepted ADRs are not edited.
They are superseded by new ADRs.

## Consequences

- PRs that change architecture include an ADR.
- Reviewers can point to ADRs instead of repeating rationale.
