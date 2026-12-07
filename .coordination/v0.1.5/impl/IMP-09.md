# IMP-09 — Integrator privacy guide (R-13)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (docs + doc
tests) · submitted for **Legal review** (R-13, F-5, F-6, F-10, M-8,
LEG-016).

Requirement ids: R-13, LEG-001…016, F-5, F-6, F-10, M-8, §14.3, §16 point
3, A04-M1, R-16, D-21, D-47 d, D-63. Implementation id: TECH-180. No `src/`
change; no changeset (D-24).

## Outline item → line (`docs/guides/privacy.md`)

| Item                                                                       | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 not legal advice; `[u]` explained; links instead of repetition (D-47 d) | intro: links to erasure.md, retention.md, export section, data inventory; "This guide is not legal advice" paragraph explains `[u]`                                                                                                                                                                                                                                                                                                                                         |
| P1 role statement                                                          | §1 Roles: deployer is the controller; maintainers do not receive or process the data; hosting, database, receivers may be processors or recipients                                                                                                                                                                                                                                                                                                                          |
| P2 inventory, special categories, R-16 pointer                             | §2                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P3 Legal §5 checklist, Legal's wording                                     | §3 items 1–11, text taken from register §5 with its `[u]` markers; only "COND" written out as "conditional" and the library link appended to each item                                                                                                                                                                                                                                                                                                                      |
| P4 F-5 MUST                                                                | §4 first paragraph (identity, server-only, never behind an unauthenticated route)                                                                                                                                                                                                                                                                                                                                                                                           |
| P4 F-10 MUST export first                                                  | §4 bold sentence after the table                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| P4 F-10 SHOULD recipients after erasure                                    | §4 "Which webhooks received the data, after an erasure": compiled recipe labelled "Reads stored rows directly; the shape may change in a minor release"; no helper or API added; RR-20 cost, background job, "500 or timeout means repeat"; webhook-delete cascade + F-11                                                                                                                                                                                                   |
| P4 A04-M1                                                                  | §4 "learns of an erasure only if its webhook subscribes …" (guard test passes)                                                                                                                                                                                                                                                                                                                                                                                              |
| P5 F-6 1–4, D-21, PENDING                                                  | §5 with `<!-- PENDING: Q-03 -->` + "Pending maintainer confirmation"; three-way separation (lawful basis / marketing permission with `[u]` / preferences); opt-in default and CCPA note; consent evidence (purpose, channel, timestamp, source, text version) as `crmTrackActivity` entries; withdrawal recorded the same way; objection as suppression flag; restriction recipe (attribute + `beforeUpdate` veto) with its scope stated; "not legal advice" for the recipe |
| P6 retention                                                               | §6 D-19 sentence + link to B                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| P7 recipients, transfers, permissions                                      | §7; permission names checked in `src/modules/webhooks/service.ts`: `webhook:create`, `webhook:update`, `webhook:rotate`, `webhook:delete`                                                                                                                                                                                                                                                                                                                                   |
| P8 segment filters (§16 point 3)                                           | §8                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P9 security split                                                          | §9 link                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| P10 operators                                                              | §10, cites `relationships.test.ts` › "deleting a Better Auth user clears every CRM reference to it and deletes no CRM data"                                                                                                                                                                                                                                                                                                                                                 |
| P11 LEG-016                                                                | §11, LEG-016 Obligation and Applicability wording                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P12 "What this library does not claim"                                     | §12, the only `claims-allowlist` pair; lists the §14.3 statements                                                                                                                                                                                                                                                                                                                                                                                                           |
| links                                                                      | `README.md` documentation list; `docs/README.md` Guides table (privacy, erasure, retention)                                                                                                                                                                                                                                                                                                                                                                                 |

## Legal §27 (D-64) → line

| Point                             | Where                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MUST (a) applicability            | §1 paragraph "Which laws apply depends on you": establishment, targeting/monitoring, CCPA thresholds; GDPR, BDSG[u], DSG-AT, DSG-CH[u], CCPA as examples; "Do not assume that any of them applies, or that none does"                                                                                                                                                                           |
| MUST (b) F-6 point 5              | §5 block "Consent is evidence, not a lawful basis by itself" (verbatim)                                                                                                                                                                                                                                                                                                                         |
| MUST (c) F-6 point 6              | §5: `createOutreachSegment` excludes objection and restriction flags; restriction paragraph says storage and export stay allowed (Art. 18(2)); runtime test `tests/integration/privacy-guide-recipes.test.ts` (segment members exclude flagged contacts, set or unset; restricted contact refuses changes except lifting, stays readable and exportable); compiled in `privacy-guide.test-d.ts` |
| MUST (d) links                    | `README.md`, `docs/README.md` (done in c6d1341)                                                                                                                                                                                                                                                                                                                                                 |
| SHOULD SaaS processor             | §1 paragraph "If you run the CRM for your own customers …"                                                                                                                                                                                                                                                                                                                                      |
| SHOULD F-10 lookup limits         | §4 "It shows recipients only while the delivery rows are not pruned and the webhook is not deleted."                                                                                                                                                                                                                                                                                            |
| SHOULD P7 adequacy, CCPA contract | §7 bullets (DPF appeal C-703/25 P; service-provider or contractor contract[u])                                                                                                                                                                                                                                                                                                                  |
| P5 three blocks verbatim          | §5 "Marketing permission", "Consent is evidence …", "Objection to direct marketing" as quotes, text unchanged, `[u]` kept                                                                                                                                                                                                                                                                       |
| P5 PENDING                        | `<!-- PENDING: Q-03 -->` + "Pending maintainer confirmation"                                                                                                                                                                                                                                                                                                                                    |

## R1 (D-68, D-69; Legal §27, §27.1)

The §27 items (D-68 message) landed in `e06fa04` (table above). §27.1:

| Point                            | Where                                                                                                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MUST P1 role sentence            | §1: Legal's text verbatim, plus "The library's only network access is the webhook transport, to URLs you configure" citing `tests/unit/egress-guard.test.ts` › "finds no network access outside the transport" (checked by the evidence checker) |
| MUST P12 scope                   | §12: "For the library, the maintainers are not your processor and do not offer a DPA."                                                                                                                                                           |
| P11 (no `[u]`), SHOULD wording   | §11: "The wording of § 1 was checked; how far it protects legal persons is not settled, and the account of the 2018 amendment below was not checked against an official source:"; "ask counsel" kept; no `[u]`                                   |
| SHOULD P4 recipient naming       | §4 lookup paragraph: "name the recipient by organization or category, not by URL: a URL can carry a receiver's credential"                                                                                                                       |
| SHOULD P3 item 10                | "Usually not triggered by an ordinary B2B CRM"                                                                                                                                                                                                   |
| SHOULD P5 proof after erasure    | §5 after the timeline sentence: "If proof of consent must outlive an erasure (for example for legal claims), keep a minimal record outside the contact, under a retention exception you have assessed."                                          |
| D-68 (c) "not enough on its own" | §5: "The attribute and the hook alone are not enough: also exclude restricted contacts from every outreach segment and query (the segment above)."                                                                                               |

**Found while testing (F-6 point 6):** an attribute `isNull` is accepted
only at the top level of a filter (`400 INVALID_QUERY` inside an `or`), so a
"not flagged" condition written as `or: [isNull, eq false]` is rejected. The
recipe therefore stores the flags as `true` or cleared (`null`), never
`false`, and uses top-level `isNull`. `docs/architecture/query.md` says
"To include them, add `{ field, op: "isNull" }` in an `or`" without saying
that this does not work for attributes (its later section "How a query
runs" does say it). Fixed in the IMP-09-R1 commit as an incidental docs
accuracy fix (Orchestrator: not an IMP-09 scope change).

| Point                          | Where                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IMP-09-R1 incidental: query.md | null-semantics bullet: `isNull` in an `or` for standard fields; on a custom attribute only at the top level (`400 INVALID_QUERY` inside an `or`), per `src/core/query/engine.ts` `evaluate` |
| F-13 first half (Legal §26.2)  | ADR 0038, last Decision paragraph: "those with a delivery still pending are erased by the next dispatcher run; all others only by repeating the call (or by pruning)"                       |

## Legal §27.2 (D-72)

| Point                           | Where                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Should 1 restriction wording    | §5: "the contact remains technically readable and exportable, for example to answer the person's own request"; the Art. 18(2) sentence is kept |
| Should 2 line break             | §5: the "not enough" sentence is now its own paragraph                                                                                         |
| (c) ADR 0038 F-13, (d) query.md | already in `5fd372a`                                                                                                                           |

## R2 (D-73; Auditor R21, AUD-015-D08, D09, nits)

| Point                                     | Where                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D08 recipe unwraps `{ json }`             | §4 `recipientsAfterErasure`: the Auditor's two lines, with a comment naming the wrapper; no exported helper (D-63)                                                                                                                                                                                                                      |
| D08 label names the wrapper               | "Reads stored rows directly. Their shape, including the `{ json: "…" }` wrapper around each stored payload, may change in a minor release."                                                                                                                                                                                             |
| D08 runtime test, verbatim                | `tests/integration/privacy-guide-recipes.test.ts` › "the recipient lookup finds the webhook that received an erased contact's event": the block is read from privacy.md and run (`tests/helpers/guide-code.ts`: `typescript.transpileModule`, free names passed in). Cited in §4                                                        |
| D09 six veto hooks                        | §5: `beforeLinkUser`/`beforeUnlinkUser` (contact attributes), tag `beforeAssign`/`beforeUnassign` and deal `beforeLinkContact`/`beforeUnlinkContact` (these get only the id, so `isRestricted` reads the stored mark, labelled like the F-10 recipe). Existing hooks only; no `src` change                                              |
| D09 delete/erase not vetoed (Legal check) | §5: "**Deleting and erasing are deliberately not vetoed**: the person may still ask for erasure while processing is restricted, so `crmDeleteContact` and `crmEraseContact` must keep working."                                                                                                                                         |
| D09 runtime test                          | › "links, tags and deal links of a restricted contact are refused; delete and erase stay possible": all six calls refused with `CONTACT_RESTRICTED`, storage unchanged; the same calls work for an unrestricted contact and for a tag on a deal; delete and erase succeed                                                               |
| Nit: query.md "top level"                 | "as the whole filter, or in its top-level `and` (also in `and` groups nested in it), never under an `or`" (`engine.ts` `conjuncts` flattens nested `and`s); same wording, short, in privacy.md §5                                                                                                                                       |
| Nit: §4 "server-only"                     | now names `crmExportContactData` and `crmEraseContact` as the server-only calls; "The ordinary update calls have HTTP routes and run under your `authorize` policy"                                                                                                                                                                     |
| Nit: test copies                          | the recipes test runs the guide's own blocks (recipient lookup, outreach segment, restriction hooks); no copy left. The type test still compiles the same blocks (docs-examples)                                                                                                                                                        |
| Probes inverted (not deleted)             | `tests/audit/imp09-privacy-guide-probes.test.ts`: probe 1 now expects the corrected recipe to return exactly the stored deliveries, incl. `succeeded`; probe 2 expects the three calls refused and no rows written. Its `as never` on the whole options (which broke `pnpm typecheck`/`test:types` at `d035c33`) is now only on `hooks` |

Mutations: the old recipe line (`const payload = stored`) in the guide → the
recipient test fails on every kind; `entityType === "contact"` changed in
the guide's `beforeAssign` → the D09 test fails on every kind. Restored →
green.

## Note on `[u]` in §11

LEG-016 cites "DSG-AT § 1" **without** `[u]` (the register marks only
texts not retrieved; DSG-AT is not marked anywhere in it). The guide
follows the register exactly and states the uncertainty in words
("This is unverified …", from LEG-016 Applicability). If Legal wants `[u]`
added there, it is a one-character change.

## Tests

- `tests/type-tests/privacy-guide.test-d.ts`: compiles every `ts` block of
  the guide (attribute definitions, consent recording, suppression check,
  restriction hook, recipients-after-erasure recipe); registered in
  `tests/unit/docs-examples.test.ts`.
- `tests/unit/erasure-contract-docs.test.ts`: privacy.md added to the
  citation checker; the A04-M1 guard covers it.
- T-CLAIMS passes with the allowlist pair in §12 only.

## Commands run

| Command                                | Result                  |
| -------------------------------------- | ----------------------- |
| `pnpm test`                            | 2714 passed, 21 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test` | 2714 passed, 21 skipped |
| `pnpm test:types`                      | 101 passed              |
| `pnpm lint` / `pnpm typecheck`         | exit 0 / exit 0         |

## R2b (D-74, D-76, D-77; Legal §27.3, §28; Auditor R22)

- Legal §27.3 MUST: §5 delete/erase paragraph replaced by Legal's text
  verbatim (bold lead on its first clause). The `beforeDelete` hard stop is
  backed by the new `tests/integration/privacy-guide-recipes.test.ts` ›
  "a contact beforeDelete veto stops both crmDeleteContact and
  crmEraseContact" (no earlier test showed a contact veto stopping
  `crmEraseContact`; `service.ts` runs `crmBeforeDelete` for both). The
  following paragraph ("The hooks cover only the calls named above…") is
  kept.
- The §4 heading is unchanged, so the
  `#4-requests-from-the-people-in-your-crm` anchor is stable
  (changeset-citations checks it).

## F2 (D-88; Auditor R24.2, AUD-015-D10) and F3 (D-90; Legal §30.1)

- **F2.** §4 `recipientsAfterErasure`: the delivery read now pages inside
  each chunk of erased event ids (`sortBy: id`, `limit`, `offset`, until a
  short page). Without `limit`, Better Auth's `defaultFindManyLimit ?? 100`
  cut it to 100 rows. The outbox read already paged. The guide says why
  every read pages. The IMP-12 scrub (§10) already paged.
  - Test: `privacy-guide-recipes.test.ts` › "the recipient lookup pages:
    more than 100 deliveries of one chunk of events are all found
    (AUD-015-D10)". It uses 2 webhooks × 61 events = 122 delivery rows,
    asserts that every stored row is listed, and expects 2 webhooks. It is
    cited in §4.
  - Auditor probe inverted: `found.length` must equal the stored deliveries.
- **F3.** §5 `mayEmailMarketing` returns `false` when
  `processing_restricted === true`, whatever the consent (Art. 18(2)). The
  type-test copy is updated.
  - Test: › "the send check refuses an objection or a restriction, whatever
    the consent" covers four cases: consent → true; consent + restricted →
    false; consent + objection → false; no consent → false. It is cited
    before the block.
  - The cascade test still holds: after the objection definition is
    deleted, the objector is not restricted and is allowed.
- **Mutations** (restored afterwards, then green):
  - delivery read back to one unpaged `findMany` → the paging test fails
    on both default kinds;
  - restriction line removed → the send-check test fails on both kinds.
