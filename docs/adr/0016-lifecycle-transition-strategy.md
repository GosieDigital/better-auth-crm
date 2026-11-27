# 0016. Lifecycle transition strategy

- **Status:** Accepted
- **Date:** 2026-11-27

## Decision

- Transition rules are **optional**. Without `transitions`, any move to a
  non-final stage is allowed.
- With `transitions`, the map is an **allow-list**. Stages that are not
  listed have no outgoing moves.
- `final: true` blocks outgoing moves. Combining `final` with explicit
  outgoing transitions is a configuration error.
- **One decision point:** `checkTransition(model, from, to)`, a pure
  function that returns `{ allowed } | { allowed: false, reason }`.
  Endpoints map reasons to error codes. Moving to the current stage is a
  no-op, not an error.
- Initial placement on create is not a transition.
- Type-level mirror: `AllowedTransitionOf<M, K, From>`. Compile-time
  validation rejects unknown stages in `transitions`.
- Every applied transition is written together with its activities in one
  adapter transaction. Events fire after the write.

## Alternatives considered

- **Deny-list semantics.** Easy to leave holes in.
- **Guards as arbitrary callbacks now.** Powerful, but they make rules
  untestable without context. They are planned as an optional, additive
  `guards` option next to `checkTransition`.
- **Database-enforced transitions.** Not portable.

## Consequences

- Simple lifecycles need no rules. Strict pipelines are fully declarative
  and testable as pure data.
- The legality of a move can only be checked at runtime when the current
  stage is runtime data.
