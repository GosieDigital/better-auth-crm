# Type system strategy

> Lifecycle-specific inference (stages, pipelines, transitions, events) is
> covered in [lifecycle.md](lifecycle.md#type-inference-strategy) and
> [ADR 0017](../adr/0017-type-inference-strategy.md).

## Goals

1. Configuration errors should surface **in the editor**, not at runtime.
2. Everything a consumer touches is inferred. No manual generics in the common case.
3. The public API contains no `any`. Biome enforces `noExplicitAny: error`.

## Techniques in use

| Technique                                                | Where                                                       | Example                                                                                                                 |
| -------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `const` type parameters                                  | `crm()`                                                     | `crm({ lifecycle: { models: { deal: { stages: ["open", "won"] } } } })` infers `"open" \| "won"`, with no `as const`.   |
| Validation by intersection                               | `lifecycle.models`                                          | `M & ValidateLifecycleModels<NoInfer<M>>` rejects unknown `defaultStage` and transition stages.                         |
| `$Infer`                                                 | `CrmLifecycleStages`, `CrmContact`, `CrmCompany`, `CrmDeal` | Available as `auth.$Infer.CrmLifecycleStages`.                                                                          |
| `satisfies BetterAuthPlugin` + structural `CrmPlugin<M>` | `src/plugin.ts`                                             | The implementation is checked against both Better Auth's contract and the declared plugin type.                         |
| Type-only server reference                               | `crmClient()`                                               | `$InferServerPlugin: {} as CrmPlugin<M>`. Zero runtime cost.                                                            |
| Template literal unions                                  | `CrmAction`                                                 | `"note:create" \| "tag:assign" \| …`, derived from `crmStatements`.                                                     |
| Mapped registry                                          | `CRM_MODULES`                                               | `satisfies { [K in CrmModuleId]: CrmModuleDefinition & { id: K } }` makes a missing or mismatched module a build error. |
| Typed event map                                          | `CrmEventMap`                                               | Handler payloads are inferred per event name.                                                                           |
| Error-code key validation                                | `defineCrmErrorCodes`                                       | Keys are constrained to `Uppercase<string>`.                                                                            |

## Rules

- **Do not widen for convenience.** Prefer `unknown` plus narrowing over `any`.
  `as` casts are allowed only at the boundaries of Better Auth's type system,
  such as `$Infer` placeholders, and must be commented.
- **Inference-preserving signatures.** Avoid intersecting a generic parameter
  with a computed type (`O & Validate<O>`). It breaks contextual typing of
  callbacks such as `authorize`. A regression type test covers this.
- **Hand-written entity types must match schemas.** `tests/type-tests` asserts
  that the schema field keys equal the interface keys.
- **Client entry stays type-only** with respect to server code.

## Open questions ❓

- **Conditional endpoint types: resolved.** Deal endpoints appear in
  `auth.api` only when a pipeline is configured (derived from the lifecycle
  models). Contact, company, activity and tag endpoints follow literal
  module toggles: `contacts: false` removes the contact endpoints;
  `companies: true`, `activities: true` and `tags: true` add theirs. `crm()`
  infers only the four toggle values as `const` type parameters and maps them
  with `CrmToggle` (`CrmPlugin<M, C, Co, A, T>`); a non-literal boolean falls
  back to the defaults. The rest of the options stays non-generic, so
  callbacks keep their contextual types. The client takes the same toggles:
  `crmClient<M, { companies: true, tags: true }>()`. See
  [ADR 0017](../adr/0017-type-inference-strategy.md) and
  [ADR 0024](../adr/0024-tags-api.md) (decision 10) for the technique.
  Explicit type arguments (`crm<typeof models>(…)`) turn that inference off,
  so the toggles fall back to their defaults. Pass the options without type
  arguments.
- **Custom attribute typing.** Can attribute definitions given in options be
  inferred into a typed `attributes` object on `CrmContact`? That depends on
  ADR 0008.
- **Client model sync.** `crmClient<typeof models>()` needs the models type
  passed in. An `InferCrmClient<typeof auth>` helper would remove the
  repetition.
