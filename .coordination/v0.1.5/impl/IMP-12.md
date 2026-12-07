# IMP-12: special categories, user-id residue, issue templates, cascades

Orchestrator D-83 (narrowed by D-63). Docs and tests only; no `src` change,
no exported API.

## (a) Special categories (LEG-015, R-11)

`docs/guides/privacy.md` §2, first bullet: special categories (Art. 9)
and data about children get no special handling (no separate storage,
protection or marking); do not store them without a basis under Art. 9(2)
(for children: without having assessed that you may). Where free text
lives, from the schemas (`src/modules/*/schema.ts`): notes `content`,
activity record `title`/`description`, the `description` of contacts,
companies, deals, tags and segments, contact `jobTitle`, deal and tag
names, custom attribute values and definitions, `crmTrackActivity`
properties, and their copies in stored webhook events. T-CLAIMS passes.

## (b) H-4 residue (LEG-013, R-12, R-16)

| Item                                       | Where                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Residue documented                         | privacy.md §10: ids in timeline `properties` and stored events are kept; the built-in types holding one: `crm.contact.linked`/`unlinked` (`userId`), `crm.{contact,company,deal}.owner_changed` (`from`, `to`), from `src/core/activity-log.ts`; custom properties                                                                              |
| Every field referencing a Better Auth user | security.md "References to Better Auth users": the table gains a "Declared in" column citing each `src/modules/*/schema.ts` (checked by the evidence checker); the "set null" is applied by the `user.delete.after` hook (`src/plugin.ts`, verified)                                                                                            |
| Scrub recipe                               | privacy.md §10 `scrubUserIdFromTimeline(userId)`: replaces the id in every timeline entry's properties (deep, any key) with `"[deleted user]"` (a string, so built-in types still hold); label "Reads and updates stored rows directly; the shape may change in a minor release." Stored events: not rewritten, pruned                          |
| Runtime test, verbatim                     | `tests/integration/privacy-guide-recipes.test.ts` › "the user-id scrub removes a deleted user's id from every timeline entry and keeps the entries": owner change, link and a `crmTrackActivity` entry naming the user; user deleted; residue asserted; after the scrub the id is gone, other ids and text kept, entries kept, repeat changes 0 |

## (c) R-17: issue templates and SECURITY.md

There were no issue templates (`.github/` had only the PR template).
Added `.github/ISSUE_TEMPLATE/bug_report.yml` and `feature_request.yml`
(GitHub issue forms; Markdown templates were rejected because Biome
reformats their front matter) with the warning, a required "no real
personal data" checkbox on bug reports, and `config.yml` linking private
security advisories. SECURITY.md gains one paragraph: do not paste real
personal data into a report, issue or pull request.

## (d) IMP-09-F1: cascades on a restricted contact

privacy.md §5 "not stopped" list, each verified by the new test ›
"deleting a company, tag, deal, user or the attribute still changes a
restricted contact" (with the guide's restriction hooks active):

- company deleted → contact `companyId` cleared (`contacts/schema.ts`,
  `set null`);
- tag deleted → `crmContactTag` row gone (cascade);
- deal deleted → `crmDealContact` row gone (cascade);
- linked and owning users deleted → `linkedUserId`, `ownerUserId` cleared;
- `processing_restricted` definition deleted → the mark's value row gone
  (`attributeValue.definitionId` cascade): the contact is no longer marked.

## Mutation checks

- Scrub recipe in the guide returning the id unchanged → the scrub test
  fails on every kind; restored → green.
- The cascade test asserts the stored state after each delete; it is a
  statement of current behaviour, not a guard.

## Tests and type test

The scrub block is compiled in `tests/type-tests/privacy-guide.test-d.ts`
(docs-examples). The recipes test now has 7 tests per kind.

## R1 draft (D-87, Legal §30), committed as `a6944d0`; approved (R25.9, D-92)

- I-12-M1: privacy §5, bold-led paragraph after the cascade list. Legal's
  text, with the segment sentence made precise (pending Legal): a send
  check such as `mayEmailMarketing` lets them through at once; a saved
  segment fails with `409 SEGMENT_INVALID` until its filter changes or the
  flag is defined again, then includes them. Asserted by the cascade test
  (guide blocks run verbatim).
- Should (a) Art. 10 data in §2; (b) when to run the scrub in §10;
  (c) `blank_issues_enabled: false`.
- `mayEmailMarketing` and `processing_restricted`: fixed as IMP-09-F3 in
  `fd5f304`.

## R1 final (D-91; Auditor R25, AUD-015-D12, D13, nits)

- **D13 (R25.2), privacy §10.**
  - The text now says the recipe replaces only values that are exactly
    the id, at any depth. An id inside longer text, or used as a property
    name, is kept, and the reader is told to search their own entry types
    for it.
  - The recipe compares the replaced properties with the stored ones and
    writes and counts only entries that change. The old pre-check
    (quoted id anywhere, keys included) is gone. A rerun returns 0.
  - The type-test copy is updated.
  - New test: `privacy-guide-recipes.test.ts` › "the user-id scrub keeps
    an id inside longer text or used as a property name, and a repeat
    changes nothing". It covers one entry with a whole value, in-text and
    key-named ids, and one entry with only a key-named id. It expects
    first run = 1, the in-text and key ids kept, and rerun = 0. §10 cites
    it.
  - Auditor probe (`imp12-user-scrub-probes.test.ts`): the logged second
    run now also asserts 0 ("inverted after IMP-12-R1"). The rest is
    unchanged.
- **D12 (R25.3), security.md table.** New
  `tests/unit/user-reference-table.test.ts`:
  - the table rows (`crmModel.field`) must equal
    `crmReferencesTo(<all modules on>, "user")`, so a missing or extra row
    fails; each reference must be `set null`;
  - each row's "Declared in" file must contain that field with
    `references: { model: "user", …, onDelete: "set null" }` (field block
    found by balanced braces);
  - a negative case for the matcher.
- **Nits.**
  - privacy §2: segment names (with the "patients on X" example) and a
    contact's `role` on a deal.
  - `feature_request.yml`: the note now lists what not to paste, as the
    bug form does. `blank_issues_enabled: false` has been there since
    `a6944d0`.
- **Mutations** (restored afterwards, then green):

| Mutation                                                     | Result                                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| security.md segments row cites `src/modules/notes/schema.ts` | "each row's file declares…" fails                                                         |
| security.md `crmWebhook.createdByUserId` row removed         | "lists exactly the CRM's references…" fails                                               |
| scrub back to the old quoted-id pre-check                    | new recipes test and the Auditor's inverted probe fail on both default kinds (4 failures) |
