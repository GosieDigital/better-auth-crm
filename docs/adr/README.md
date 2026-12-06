# Architecture Decision Records

We record significant decisions as ADRs, using the format in
[template.md](template.md): context, decision, consequences. ADRs are
immutable once accepted. To change a decision, add a new ADR that supersedes
the old one.

| #                                                              | Title                                                                        | Status                                                                                           |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [0001](0001-record-architecture-decisions.md)                  | Record architecture decisions                                                | Accepted                                                                                         |
| [0002](0002-headless.md)                                       | The plugin is headless                                                       | Accepted                                                                                         |
| [0003](0003-framework-agnostic.md)                             | Framework agnosticism                                                        | Accepted                                                                                         |
| [0004](0004-database-agnostic.md)                              | Database agnosticism                                                         | Accepted                                                                                         |
| [0005](0005-prefer-better-auth-abstractions.md)                | Prefer Better Auth's own abstractions                                        | Accepted                                                                                         |
| [0006](0006-standalone-package.md)                             | Start as a standalone npm package                                            | Accepted                                                                                         |
| [0007](0007-modular-architecture.md)                           | Modular architecture with a static module registry                           | Accepted                                                                                         |
| [0008](0008-custom-attribute-storage.md)                       | Custom attribute storage                                                     | Superseded by [0033](0033-custom-attributes-query-model-and-segments.md) (options analysis kept) |
| [0009](0009-mvp-scope.md)                                      | MVP scope and explicit non-goals                                             | Accepted, partially superseded by 0015, 0019                                                     |
| [0010](0010-crm-model-naming-and-subject-references.md)        | CRM model naming and subject references                                      | Accepted, decision 4 superseded by 0019                                                          |
| [0011](0011-secure-by-default-authorization.md)                | Secure-by-default authorization and two API surfaces                         | Accepted                                                                                         |
| [0012](0012-tooling.md)                                        | Tooling choices                                                              | Accepted                                                                                         |
| [0013](0013-better-auth-multi-version-compatibility.md)        | Better Auth multi-version compatibility strategy                             | Accepted                                                                                         |
| [0014](0014-configurable-lifecycle-architecture.md)            | Configurable lifecycle architecture                                          | Accepted                                                                                         |
| [0015](0015-deal-entity-architecture.md)                       | Deal entity architecture                                                     | Accepted                                                                                         |
| [0016](0016-lifecycle-transition-strategy.md)                  | Lifecycle transition strategy                                                | Accepted                                                                                         |
| [0017](0017-type-inference-strategy.md)                        | Type inference strategy for lifecycle models                                 | Accepted                                                                                         |
| [0018](0018-tenant-scoped-access-and-list-contract.md)         | Tenant-scoped record access and the list contract                            | Accepted, decisions 1–2 superseded by 0019                                                       |
| [0019](0019-independent-crm-domain-and-scope.md)               | Independent CRM domain: contacts are not users, scope is not identity        | Accepted                                                                                         |
| [0020](0020-companies-api-and-contact-company-relationship.md) | Companies API and the contact ↔ company relationship                         | Accepted                                                                                         |
| [0021](0021-relationship-architecture.md)                      | Relationship architecture: declared references, portable referential actions | Accepted                                                                                         |
| [0022](0022-deals-http-api.md)                                 | Deals HTTP API and deal relationships                                        | Accepted                                                                                         |
| [0023](0023-activities-api.md)                                 | Activities API: activity records separate from the timeline, kept on delete  | Accepted                                                                                         |
| [0024](0024-tags-api.md)                                       | Tags API: scope-shared tags, one join table per record type                  | Accepted                                                                                         |
| [0025](0025-list-authorization.md)                             | List authorization: lists never expose records the caller cannot read        | Accepted                                                                                         |
| [0026](0026-scope-membership-of-user-references.md)            | Scope membership of user references (owners, linked users)                   | Accepted                                                                                         |
| [0027](0027-configuration-matches-runtime.md)                  | Configuration matches runtime: ineffective settings fail at crm()            | Accepted                                                                                         |
| [0028](0028-server-only-activity-tracking.md)                  | Server-only activity tracking (`crmTrackActivity`) on the timeline           | Accepted                                                                                         |
| [0029](0029-timeline-read-api.md)                              | Timeline read API: one list endpoint per subject, subject's read action      | Accepted                                                                                         |
| [0030](0030-notes-api.md)                                      | Notes API: one subject per note, authored by the caller, removed with it     | Accepted                                                                                         |
| [0031](0031-0-1-0-release-baseline.md)                         | 0.1.0 release baseline: stable names, 0.x versioning, peer range             | Accepted                                                                                         |
| [0032](0032-release-automation-and-trusted-publishing.md)      | Release automation v2, release verification, npm trusted publishing          | Accepted                                                                                         |
| [0033](0033-custom-attributes-query-model-and-segments.md)     | Custom attributes, query model and segments (designed together)              | Accepted                                                                                         |
| [0034](0034-webhooks-transactional-outbox.md)                  | Webhooks through a transactional outbox                                      | Accepted                                                                                         |
| [0035](0035-lifecycle-hooks.md)                                | Type-safe lifecycle hooks in the service layer                               | Accepted; decision 8 superseded by [0037](0037-record-version-counter.md)                        |
| [0037](0037-record-version-counter.md)                         | An integer version counter for optimistic concurrency                        | Accepted                                                                                         |
| [0038](0038-contact-erasure-contract.md)                       | The contact erasure contract                                                 | Accepted                                                                                         |

**Terminology:** ADRs before 0020 call the CRM business entity "account"; it
is named **company** since [ADR 0020](0020-companies-api-and-contact-company-relationship.md).
"Account" in this project now only ever means Better Auth's own `account`
model.
