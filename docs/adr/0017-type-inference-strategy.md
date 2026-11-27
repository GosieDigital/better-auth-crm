# 0017. Type inference strategy for lifecycle models

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Stage names must flow from `crm({ lifecycle })` into `auth.api.*` inputs and
results, `$Infer` and events, without `as const`, without `any`, and without
breaking contextual typing of callbacks (`authorize`, `events`). While
building this, four TypeScript and Better Auth interactions surfaced
(verified with probe files):

1. Intersecting the generic parameter with its validation (`M & Validate<M>`)
   at the top level broke callback contextual typing. Applied only to
   `lifecycle.models` and wrapped in `NoInfer`, it does not.
2. Zod v4's `ZodType<Out>` defaults `Input` to `unknown`. Better Auth types
   `body` from the schema **input**, so the input type must be set
   explicitly (`ZodType<T, T>`).
3. `crm()` nested in `betterAuth({ plugins: [...] })` with nothing to infer
   was instantiated with the constraint. Conditional types then resolved to
   **both branches**, which leaked deal endpoints into `auth.api`.
4. Deriving the plugin type as `ReturnType<typeof genericFn<M>>` kept the
   conditional deferred. Better Auth's `infer` over plugin endpoints then saw
   its constraint (`{} | DealEndpoints`).

## Decision

- `crm` has **two overloads**: a non-generic one for options without
  models, and `crm<const M extends LifecycleModelsInput>(options:
  CrmOptions<M>)`. (Since ADR 0024 both also take the literal module
  toggles as `const` type parameters; the options object itself stays
  non-generic.)
- `CrmPlugin<M>` is a **structurally declared interface**, not a
  `ReturnType`. Every use of `M` goes through `KnownModels<M>`, which maps a
  widened index-signature type to "no models".
- `lifecycle.models: M & ValidateLifecycleModels<NoInfer<M>>` gives
  compile-time configuration validation.
- Runtime-built Zod schemas get their static type through one commented
  `as unknown as z.ZodType<In, In>` per schema. Type tests and integration
  tests guard agreement.
- Type tests cover these regressions explicitly:
  - no deal endpoints without pipelines, including inside `betterAuth()`
  - stage correlation per pipeline
  - contextual typing of callbacks
  - event narrowing
  - negative configuration cases

## Consequences

- Precise types for static configurations. Dynamic configurations degrade
  to `string`, which is documented.
- Some configuration errors are reported at the `crm(...)` call
  ("No overload matches").
- The shape of `CrmPlugin` must be kept in sync with the implementation
  manually. `satisfies BetterAuthPlugin` and the return-type annotation make
  drift a compile error.
