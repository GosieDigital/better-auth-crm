# IMP-11: scope purge procedure (R-08, LEG-011)

Orchestrator D-83. Docs and tests only; no `src` change, no exported API.

**Placement:** new `docs/guides/scope-purge.md`, linked from
`docs/guides/privacy.md` §6 (Retention), `docs/guides/retention.md`
(Other data) and `docs/README.md`.

## Brief → where

| Brief item                                      | Where                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deletion order over every model in `CRM_MODELS` | §3 `purgeScope`: link tables first (no `scopeId`; found through tags, contacts, companies, deals, activity records, both sides of each link), then deliveries, outbox, webhooks, attribute values, definitions, notes, timeline, activity records, segments, deals, contacts, companies, tags. Models of disabled modules skipped via `$context.tables` |
| Outbox and deliveries                           | first in `SCOPED_MODELS`; §1 "Disable its webhooks … let any running dispatcher finish"                                                                                                                                                                                                                                                                 |
| Export before delete                            | §2 `scopeRows`: every row of the scope per model, raw; names the `{ json }` wrapper and the erasure marker                                                                                                                                                                                                                                              |
| Webhooks and their stored events                | §1, §3: deleted with the scope; no hooks, no events, receivers get no `contact.deleted`                                                                                                                                                                                                                                                                 |
| What remains outside the CRM                    | §5: Better Auth users/sessions/accounts, delivered data and other copies, backups and replicas, the deployer's own tables                                                                                                                                                                                                                               |
| Art. 28(3)(g) as information                    | intro: "If you run the CRM for that customer as a processor, the contract may require this at the end of the service (GDPR Art. 28(3)(g)). … It is information, not legal advice." T-CLAIMS passes                                                                                                                                                      |
| Label                                           | "Reads and deletes stored rows directly; the shape may change in a minor release."                                                                                                                                                                                                                                                                      |
| Partial failure                                 | §3: not one transaction; rerun continues. §4: re-check with `scopeRows`                                                                                                                                                                                                                                                                                 |

## Tests

- `tests/integration/scope-purge-guide.test.ts` runs the guide's block
  verbatim (`tests/helpers/guide-code.ts`) on the default adapters and
  PostgreSQL. Two scopes (resolved scope mode) each hold rows in all 18 CRM
  models, including an erased contact, deliveries and a timeline entry from
  `crmTrackActivity`.
  - "names every CRM model": `SCOPED_MODELS` ∪ link models = `CRM_MODELS`,
    so a new model breaks the test.
  - "purges every CRM model of the scope and leaves another scope
    untouched": before the purge every model has rows of the scope; after it,
    zero rows by `scopeId` and zero rows by the ids read before (link
    tables included); the other scope is unchanged id for id; a second purge
    is harmless.
  - "reads the scope's rows before the purge, for returning them": only the
    scope's rows, the erased marker decodable through the wrapper, link rows
    not repeated.
- `tests/type-tests/scope-purge-guide.test-d.ts` compiles the block;
  `docs-examples` checks it matches the guide. The guide is in the
  evidence checker's GUIDES.

## Mutation checks

| Mutation in the guide                                     | Result                    |
| --------------------------------------------------------- | ------------------------- |
| `CRM_MODELS.webhookDelivery` removed from `SCOPED_MODELS` | 4 of 6 fail               |
| both `dealContact` link entries removed                   | 4 of 6 fail               |
| scoped `deleteMany` without the `scopeId` condition       | 2 of 6 fail (other scope) |

Restored → 6 of 6 pass.

## Environment note

The local PostgreSQL had stopped and lost its `user` role and `better_auth`
database, apparently after a container restart. I restarted the server and
recreated both to match the agreed URL
`postgres://user:password@localhost:5432/better_auth`. The env
`DATABASE_URL` is not used. The fresh cluster's default
`max_connections` (100) made the full suite fail with "too many clients";
I set it to 500. With that, the PostgreSQL run is green.

## F1 (D-85, Legal §29 Shoulds)

1. Intro: Legal's processor sentence verbatim (Art. 28(3)(g)).
2. §1: give the customer the list of webhook receivers (webhooks and
   delivery rows read in step 2) before purging; Art. 19 notification is
   the controller's duty.
3. §5 users: as processor, end-of-service deletion usually also covers
   Better Auth users who belong only to that customer.
4. §5 backups: "State in your contract how long backups keep the data."

Code block unchanged; the guide test, docs-examples and T-CLAIMS pass.
