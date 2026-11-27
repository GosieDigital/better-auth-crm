# Type system strategy

## Goals

1. Configuration errors should surface **in the editor**, not at runtime.
2. Everything a consumer touches is inferred. No manual generics in the common case.
3. The public API contains no `any`. Biome enforces `noExplicitAny: error`.

## Techniques in use

| Technique                    | Where                                                  | Example                                                                                                                 |
| ---------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `const` type parameters      | `crm()`                                                | `crm({ lifecycle: { stages: ["lead", "customer"] } })` infers `"lead" \| "customer"`.                                   |
| Constrained defaults         | `CrmLifecycleOptions<Stages>`                          | `defaultStage` must be one of `stages`, which is a compile error otherwise.                                             |
| `$Infer`                     | `plugin.$Infer.Contact`, `.Account`, `.LifecycleStage` | Available as `auth.$Infer.LifecycleStage`.                                                                              |
| `satisfies BetterAuthPlugin` | `src/plugin.ts`                                        | Checks the contract without widening the inferred return type.                                                          |
| Type-only server reference   | `crmClient()`                                          | `$InferServerPlugin: {} as CrmPlugin<Stages>`. Zero runtime cost.                                                       |
| Template literal unions      | `CrmAction`                                            | `"note:create" \| "tag:assign" \| …`, derived from `crmStatements`.                                                     |
| Mapped registry              | `CRM_MODULES`                                          | `satisfies { [K in CrmModuleId]: CrmModuleDefinition & { id: K } }` makes a missing or mismatched module a build error. |
| Typed event map              | `CrmEventMap`                                          | Handler payloads are inferred per event name.                                                                           |
| Error-code key validation    | `defineCrmErrorCodes`                                  | Keys are constrained to `Uppercase<string>`.                                                                            |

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

- **Conditional endpoint types.** Should `auth.api` expose only the endpoints
  of enabled modules? This requires carrying module toggles as generic
  parameters (`crm<Stages, Modules>()`). It is feasible, but adds generic
  complexity, so it will be decided when the first endpoints land.
- **Custom attribute typing.** Can attribute definitions given in options be
  inferred into a typed `attributes` object on `CrmContact`? That depends on
  ADR 0008.
- **Client stage sync.** `crmClient<["lead", "customer"]>()` repeats the stage
  list. An `InferCrmClient<typeof auth>` helper would remove the repetition.
