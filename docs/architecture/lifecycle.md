# Lifecycle architecture

## Design principles

1. **No built-in lifecycle.** The plugin ships no stage names. "Lead →
   Customer → Churned" and "Discovery → Won" appear only in examples.
2. **Definitions in configuration, values in the database.** Stage lists,
   labels, metadata and transitions come from `crm({ lifecycle })` and are
   never persisted. Rows store only a stage id, plus the pipeline key for
   deals.
3. **One generic state machine, bound to entities by key.** The same
   `LifecycleModelInput` shape describes a contact lifecycle and a deal
   pipeline.
4. **Transitions are optional and centralized.** An unrestricted lifecycle
   needs no transition config. When rules exist, a single pure function
   decides (`checkTransition`).
5. **Changes are history.** Each stage change can produce an activity and a
   typed event.
6. **Types follow the configuration** and are not loosened to `string` when
   the configuration is static.

## Configuration

```ts
crm({
  deals: true,
  companies: true,
  activities: true, // stores the timeline that recordTransitions writes to
  lifecycle: {
    recordTransitions: true, // default; an explicit `true` without activities throws
    models: {
      contact: {
        stages: ["lead", "qualified", "customer", "churned"],
        defaultStage: "lead",
      },
      company: { stages: ["prospect", "active", "at_risk", "churned"] },
      deal: {
        label: "New business",
        description: "Inbound and outbound sales",
        stages: [
          "discovery",
          {
            id: "proposal",
            label: "Proposal sent",
            description: "Quote delivered",
            meta: { probability: 0.4 },
          },
          "negotiation",
          { id: "won", outcome: "won", final: true },
          { id: "lost", outcome: "lost", final: true },
        ],
        transitions: {
          discovery: ["proposal", "lost"],
          proposal: ["negotiation", "won", "lost"],
          negotiation: ["won", "lost"],
        },
      },
      renewals: {
        stages: [
          "upcoming",
          "negotiating",
          { id: "renewed", outcome: "won" },
          { id: "churned", outcome: "lost" },
        ],
      },
    },
  },
});
```

### Model keys → entities

| Key       | Entity        | Persisted as                              | Requires                     |
| --------- | ------------- | ----------------------------------------- | ---------------------------- |
| `contact` | contact       | `crmContact.lifecycleStage`               | contacts module (default on) |
| `company` | company       | `crmCompany.lifecycleStage`               | `companies: true`            |
| any other | deal pipeline | `crmDeal.pipeline` = key, `crmDeal.stage` | `deals: true`                |

`entity: "deal"` may be written explicitly on non-reserved keys. It is the
only value accepted today. The field is reserved for future custom entities,
such as projects or subscriptions with their own tables. Until those exist,
non-sales workflows can be modeled as additional deal pipelines. A
"renewals" or "onboarding projects" pipeline gets every deal feature: amount,
owner, contacts, notes, tags and activities.

### Stage options

| Field         | Type                       | Meaning                                                                                                 |
| ------------- | -------------------------- | ------------------------------------------------------------------------------------------------------- |
| `id`          | `string`                   | Persisted id. `[a-zA-Z0-9][a-zA-Z0-9_-]*`, max 64 characters. A plain string is shorthand for `{ id }`. |
| `label`       | `string?`                  | Display label, defaults to `id`.                                                                        |
| `description` | `string?`                  | Free text.                                                                                              |
| `final`       | `boolean?`                 | No outgoing transitions.                                                                                |
| `outcome`     | `"won" \| "lost"?`         | Semantic outcome. Deals derive `status` from it and emit `deal.won`/`deal.lost`.                        |
| `meta`        | `Record<string, unknown>?` | App-defined (colors, probabilities, SLA hints…). Not persisted, not interpreted.                        |

**Ordering** is the array order. `compareStages(model, a, b)` compares two
stages, and `ResolvedStage.order` exposes the index.

### Model options

| Field                  | Default                 | Meaning                     |
| ---------------------- | ----------------------- | --------------------------- |
| `stages`               | — (required, non-empty) | Ordered stage list          |
| `defaultStage`         | first stage             | Stage for new records       |
| `transitions`          | none (unrestricted)     | Allow-list `{ from: to[] }` |
| `label`, `description` | key / none              | Display                     |

### Validation

The configuration is validated twice:

- **At compile time,** through `ValidateLifecycleModels`. This catches an
  unknown `defaultStage`, unknown transition sources or targets, and `entity`
  on a reserved key.
- **At startup,** through `resolveLifecycleModel`, which throws
  `CrmConfigurationError`. This catches everything above, plus empty or
  duplicate stages, invalid ids, self-transitions, final stages with
  outgoing transitions, models bound to a disabled module, and deals enabled
  without a pipeline.

## Transition rules

`src/core/lifecycle/transitions.ts` is the **only** place that decides
whether a move is allowed:

1. Both stages must exist (`unknown_stage`).
2. `from === to` returns `same_stage`. Callers treat this as an idempotent
   no-op.
3. Final stages have no outgoing moves (`final_stage`).
4. With `transitions`, only listed moves are allowed. Stages without an
   entry have no outgoing moves (`not_allowed`).
5. Without `transitions`, any other move is allowed.

**Initial placement is not a transition.** A record created directly in
`proposal` or `won` is allowed. Restricting entry stages (`initialStages`) is
a possible future option.

Type-level mirror: `AllowedTransitionOf<Models, "deal", "discovery">` gives
`"proposal" | "lost"`. Runtime helper: `getAllowedTransitions(model, from)`,
for example to render the buttons in an app UI.

**Status:** enforced by `crmMoveDealStage`, `crmUpdateContact` and
`crmUpdateCompany`, all through the same function.

## Lifecycle events and activities

| Trigger                        | Activity type (persisted, needs activities)                                  | Event (in-process)                                      |
| ------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| Deal created                   | `crm.deal.created` `{ pipeline, stage }`                                     | `deal.created`, `lifecycle.stageChanged` (`from: null`) |
| Stage changed                  | `crm.lifecycle.stage_changed` `{ model, from, to }` (if `recordTransitions`) | `lifecycle.stageChanged`                                |
| Entered a `won` / `lost` stage | `crm.deal.won` / `crm.deal.lost`                                             | `deal.won` / `deal.lost`                                |

Conventions:

- **The `crm.` prefix is reserved** for built-in activity types. User types
  (`feature_used`, `billing.invoice_paid`) are validated to not use it.
- **Custom activity types are open strings.** They are typed by augmenting
  `CrmActivityTypeRegistry`:

  ```ts
  declare module "@gosiedigital/better-auth-crm" {
    interface CrmActivityTypeRegistry {
      feature_used: { feature: string };
    }
  }
  ```

- **`lifecycle.stageChanged` is one generic event**, not one event per entity.
  It is a union discriminated by `model`, so `from` and `to` narrow to that
  model's stages.
- **Ordering:** the record update and its activities are written in one
  adapter transaction. Events fire after the commit, and a failing handler
  never fails the write.
- **Retention:** activities are append-only rows with no TTL. Retention and
  archival are application concerns for now; a future option may add pruning
  by `occurredAt`. When a deal, contact or company is deleted, its activities
  cascade-delete with it.

## Type inference strategy

See [ADR 0017](../adr/0017-type-inference-strategy.md) for the full reasoning.

- `crm<const M>(options)` infers `M` from `lifecycle.models`, **without**
  `as const` on inline configuration.
- `StageOf<M, K>`, `StagesByModel<M>`, `PipelineStagePair<M>`, `DealStageOf<M>`,
  `ContactStageOf<M>` and `AllowedTransitionOf<M, K, From>` derive everything
  else.
- `auth.$Infer.CrmLifecycleStages`, `CrmContact`, `CrmCompany` and `CrmDeal`
  expose the results.
- Deal endpoint inputs:
  - **Create:** with several pipelines, `pipeline` is required and `stage` is
    correlated with it. With one pipeline, `pipeline` is optional.
  - **Move:** `stage` is the union of all pipelines' stages, because the
    deal's pipeline is only known at runtime. Passing `pipeline` narrows
    `stage`, and the server verifies the pairing either way.
- Results: `CrmDeal<PipelineStagePair<M>>`, so `if (deal.pipeline === "renewals")`
  narrows `deal.stage`.
- Contacts without a contact model have **no** `lifecycleStage` property in
  their type, and no column.

### Limits (stated honestly)

| Limit                                                                                                                                      | Why                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Dynamic configuration (stages loaded from a database or environment at runtime) degrades to `string`.                                      | Types need static literals. Runtime validation still applies.                                                                       |
| Moving a deal by id cannot be statically checked against its pipeline.                                                                     | The pipeline is runtime data. Runtime validation returns `INVALID_STAGE` or `PIPELINE_MISMATCH`.                                    |
| Transition legality is not checked at compile time for `crmMoveDealStage`.                                                                 | The current stage is runtime data. Use `AllowedTransitionOf` in app code where the stage is known.                                  |
| Some config errors appear on the `crm(...)` call ("No overload matches") instead of the offending line.                                    | Overload resolution reports at the call site. `defaultStage` errors do point at the model.                                          |
| The Zod schemas for deal input are built at runtime. One documented `as unknown as z.ZodType<In, In>` per schema attaches the static type. | TypeScript cannot follow a runtime loop over configuration. Type tests and integration tests guard that the two agree.              |
| `crmClient()` does not infer models from the server automatically.                                                                         | Pass them explicitly with `crmClient<typeof models>()`; without them `authClient.crm.deal.*` does not exist and stages are untyped. |

## Database persistence

- Stage ids are `string` columns, indexed. Deals are additionally indexed on
  `(pipeline, stage)` (Better Auth ≥ 1.7).
- Deal `status` is denormalized from the stage outcome, so "open deals"
  queries use a plain `where status = 'open'`. Deal `closedAt` is set when a
  deal enters an outcome stage and cleared when it is reopened.
- No configuration is stored. No JSON queries, enums or CHECK constraints are
  used.
- `defaultValue` from the configuration is applied by Better Auth's adapter on
  every create, and is also emitted as a SQL column default for static
  strings.

## Extensibility

- **New entity kinds** extend `LifecycleEntity` and the key binding in
  `configuration.ts`. Each entity owns its persistence. The lifecycle core
  never touches the database.
- **Per-stage behavior** (SLAs, probabilities, required fields) can grow from
  `meta` into typed options without a schema change.
- **Guards/hooks** (for example "require an amount before `proposal`") would
  slot in next to `checkTransition` as an optional `guards` config, keeping
  rule evaluation in one place.

## Known limitations

1. **Removing or renaming a stage id** leaves existing rows with the old id.
   The model then reports `unknown_stage` for moves out of it. A migration
   helper (`remapStages`) is planned. For now, update rows with an
   adapter-level script.
2. **Removing a pipeline** leaves its deals in place. Moves on them fail with
   `PIPELINE_NOT_CONFIGURED`.
3. **Adding a contact or company lifecycle later** adds a `NOT NULL` column
   with a SQL default, which existing rows receive. Changing `defaultStage`
   later does not rewrite the SQL default (Better Auth's migration only adds
   missing columns). That only affects rows inserted outside Better Auth.
4. **Better Auth 1.6** does not create compound indexes
   ([compatibility](better-auth-compatibility.md#16-limitations)).
5. **Transactions** depend on the adapter. Adapters without transaction
   support run the deal update and its activity sequentially.
