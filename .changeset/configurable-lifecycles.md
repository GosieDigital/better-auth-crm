---
"better-auth-crm": minor
---

Configurable lifecycle models, deals, and Better Auth 1.6–1.8 beta support.

- **Breaking (pre-release):** `lifecycle: { stages, defaultStage }` is replaced
  by `lifecycle: { models: { contact, company, <pipeline> } }`. There are no
  built-in stages anymore. `DEFAULT_LIFECYCLE_STAGES` was removed, and the
  `$Infer` keys are now `CrmContact`, `CrmCompany`, `CrmDeal` and
  `CrmLifecycleStages`.
- New: stage labels, descriptions, metadata, outcomes, final stages, and
  optional transition allow-lists, with compile-time validation.
- New: deals module (`crmDeal`, `crmDealContact`, `crmDealTag`) with the
  server-only `crmCreateDeal` and `crmMoveDealStage` endpoints, lifecycle
  activities and typed events.
- Peer range is now `>=1.6.0 <1.8.0 || >=1.8.0-beta.11 <1.8.0`. Tested
  against 1.6.0, 1.6.35, 1.7.0, 1.7.28 and 1.8.0-beta.11.
