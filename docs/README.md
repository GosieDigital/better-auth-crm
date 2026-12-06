# Documentation

| Area         | Document                                                                  | Purpose                                                                                            |
| ------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Architecture | [overview.md](architecture/overview.md)                                   | Layers, plugin structure, module boundaries, request flow                                          |
|              | [better-auth-integration.md](architecture/better-auth-integration.md)     | Which Better Auth APIs are used (verified), database abstraction strategy, risks                   |
|              | [lifecycle.md](architecture/lifecycle.md)                                 | Configurable lifecycle models, stages, transitions, events, inference                              |
|              | [contacts.md](architecture/contacts.md)                                   | Contacts API: endpoints, filters, lifecycle, authorization, events, deletion                       |
|              | [companies.md](architecture/companies.md)                                 | Companies API, ownership, contacts ↔ companies, deletion                                           |
|              | [relationships.md](architecture/relationships.md)                         | Relationship model, referential actions, rules for relationship writes                             |
|              | [deals.md](architecture/deals.md)                                         | Deal model, relationships, API, roadmap                                                            |
|              | [activities.md](architecture/activities.md)                               | Activities API: calls, meetings, emails, tasks; task status; history on delete                     |
|              | [notes.md](architecture/notes.md)                                         | Notes API: one subject per note, author, permissions, deletion                                     |
|              | [custom-attributes.md](architecture/custom-attributes.md)                 | Custom attributes: runtime-defined fields, values, limits, adapters                                |
|              | [query.md](architecture/query.md)                                         | Query model: filters, operators, null semantics, limits, execution                                 |
|              | [segments.md](architecture/segments.md)                                   | Segments: saved filters, live membership, stale filters, authorization                             |
|              | [tags.md](architecture/tags.md)                                           | Tags API: scope-shared tags, name uniqueness, assignments, permissions                             |
|              | [better-auth-compatibility.md](architecture/better-auth-compatibility.md) | Supported and tested Better Auth versions, API differences, peer range                             |
|              | [data-model.md](architecture/data-model.md)                               | Conceptual and current physical model                                                              |
|              | [module-conventions.md](architecture/module-conventions.md)               | How a module is laid out, where each concern lives                                                 |
|              | [type-system.md](architecture/type-system.md)                             | Inference strategy and type-safety rules                                                           |
|              | [extensibility.md](architecture/extensibility.md)                         | Domain events, event metadata, hooks, automations/integrations                                     |
|              | [webhooks.md](architecture/webhooks.md)                                   | Webhooks: transactional outbox, dispatcher, retries, signing, SSRF, adapters                       |
|              | [crm-api-foundation.md](architecture/crm-api-foundation.md)               | Endpoint contract: authorization, CRM scope, validation, errors, lists                             |
|              | [multi-tenancy.md](architecture/multi-tenancy.md)                         | Tenancy model and isolation rules                                                                  |
|              | [security.md](architecture/security.md)                                   | Authorization and security principles                                                              |
|              | [testing.md](architecture/testing.md)                                     | Test layers, adapter matrix, conventions                                                           |
| API          | [api-design.md](api/api-design.md)                                        | API reference: every endpoint, conventions, open questions                                         |
|              | [webhooks.md](api/webhooks.md)                                            | Webhook endpoints, validation, error codes                                                         |
| Guides       | [getting-started.md](guides/getting-started.md)                           | Walkthrough of the main modules                                                                    |
|              | [webhooks.md](guides/webhooks.md)                                         | Webhooks: setup, verification, dispatcher integrations, monitoring, pruning                        |
|              | [hooks.md](guides/hooks.md)                                               | Lifecycle hooks: veto/rewrite input, after-commit reactions, concurrency                           |
|              | [integration.md](guides/integration.md)                                   | Hooks vs events vs webhooks, with compiled examples                                                |
|              | [privacy.md](guides/privacy.md)                                           | Privacy guide for integrators: roles, requests from data subjects, consent and restriction recipes |
|              | [erasure.md](guides/erasure.md)                                           | Erasing a person: what is deleted, kept and left to you                                            |
|              | [retention.md](guides/retention.md)                                       | Retention and scheduled pruning                                                                    |
|              | [scope-purge.md](guides/scope-purge.md)                                   | Deleting or returning all CRM data of one scope                                                    |
|              | [releasing.md](guides/releasing.md)                                       | Manual release process and one-time repository setup                                               |
| Roadmap      | [mvp-completion-plan.md](roadmap/mvp-completion-plan.md)                  | MVP gap analysis and PR sequence to 0.1.0 (historical, completed)                                  |
|              | [0.1.2-quality-plan.md](roadmap/0.1.2-quality-plan.md)                    | 0.1.2 audit findings, hypotheses and work packages                                                 |
| Legal        | [privacy-requirements-v0.1.5.md](legal/privacy-requirements-v0.1.5.md)    | Privacy law applicability, requirements, veto and risks for 0.1.5 (not legal advice)               |
|              | [data-inventory.md](legal/data-inventory.md)                              | Every stored field, its category, and what contact and user deletion do to it                      |
| Decisions    | [adr/](adr/README.md)                                                     | Architecture Decision Records                                                                      |

Status markers used throughout: ✅ implemented · 🧱 types/scaffold only · ⏳ planned · ❓ open question.
