# IMP-21: scope purge recipe and MySQL scope ids (AUD-015-D25, D26)

Approved by the maintainer as D-158. The outcomes are Legal §40
(R-40-M1..M5, R-40-S1, R-03/IMP-19). Docs and tests only: no change to
`src/`, and no change to `tests/audit/` (the Auditor inverts its own
probes). The base is the feature tip `1d43c27`, which is after `facd459`.

## Amendment A: conditions of the Auditor's provisional acceptance (D-163) and Legal's advance note

Made locally after the Auditor's provisional rulings, before any push.
Still docs and tests only: no change to `src/` or `tests/audit/`.

| Condition                                                                                                                                                            | Status in this amendment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. `scopeIds` and `scopeRows` filter strictly in JS with `===`                                                                                                       | Met (unchanged since `0b850e8`). Link rows are now read through a new helper `rowsWhereIn`, which also requires each row's id field to be exactly one of the ids asked for                                                                                                                                                                                                                                                                                                                                                                                            |
| 2. Deletes by `id in own`, chunked; step-4 check strict                                                                                                              | Met. New: before the first delete, `purgeScope` reads what each delete will match (`rowsWhereIn` per link model and per scoped model by `id`) and stops on an id that is not exactly one of its own. `checkScopeGone` now keeps only exact ids from its link check (an id that differs only in case is no longer counted as left: R-40-M3)                                                                                                                                                                                                                            |
| 3. Limitations in the release text, `crmPruneWebhookEvents({ scopeId })` named, distinct ids or binary collation advised, no claim that scopes are always kept apart | Met. upgrading.md § "MySQL: scope ids that differ only in case or accents" lists: uniqueness (tag name, attribute key, contact-user link), per-scope limits, `crmPruneWebhookEvents({ scopeId })` (also prunes the other scope's rows matching its age and status options), `crmGetWebhookStats({ scopeId })`, own queries. The changeset bullet names the same. The guide § 6 "What the recipe does not cover" points to it. The likelihood sentence "do not occur in practice" is replaced by "are unlikely; ids derived from names … or your own `generateId` may" |
| 4. `ALTER` docs: all 13 columns listed, does not separate already-mixed rows, index-rebuild warning                                                                  | Met. Guide § 6 lists the 13 tables, warns that the statements rewrite each table and rebuild the two unique indexes (time, writes may wait), and says they do not separate rows already mixed (a cut-off id, a row written into the wrong scope). "cannot fail on existing data" is replaced by the reasoning plus "in our test on MySQL 8.4 … all 13 statements succeeded". The citation of this coordination file from the guide is removed. Index-rebuild evidence: § "Auditor R45 points" (2) below; note on the re-plan count added to the evidence file         |
| 5. D26 fixed in both places                                                                                                                                          | Met in `0b850e8` (upgrading.md and the changeset; also ADR 0038)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 6. Diff against `5f1773d` limited to guide, upgrading.md, changeset, ADR 0038, guide tests                                                                           | Product files changed by DX: exactly these six (`docs/guides/scope-purge.md`, `docs/guides/upgrading.md`, `.changeset/upgrade-notes-0-1-5.md`, `docs/adr/0038-contact-erasure-contract.md`, `tests/integration/scope-purge-guide.test.ts`, `tests/type-tests/scope-purge-guide.test-d.ts`). DX also adds coordination files (this report, the RR-31/RR-33 analysis, evidence). The other files in `5f1773d..` come from the feature branch (Auditor, Legal, Orchestrator), not from DX                                                                                |
| Legal R-40-M2: the case-only limitation needs a stop-and-tell or pre-purge step                                                                                      | Met in code, not only in prose: the id checks above stop with the R-40-M2 message before the first delete. On MySQL (default collation) and MongoDB the case can also not arise: the primary key refuses an id that differs from a stored one only in case (pinned by a test). The pre-purge step on MySQL remains: "Before you start" sends the operator to § 6 before the first run                                                                                                                                                                                 |

**New tests** (`tests/integration/scope-purge-guide.test.ts`, every adapter):

- › "stops before any delete when an id of another scope differs only in
  case": an adapter wrapper adds, to a query by a list of ids, a row whose
  id field differs only in case (once for a link model, once for a scoped
  model by `id`). `purgeScope` rejects with the R-40-M2 message, and
  `scopeRows` for the link case; 0 `deleteMany` calls; unfiltered snapshot
  unchanged.
- › "never deletes a row of another scope whose id differs only in case":
  a real tag of `tenant-b` whose id is `tenant-a`'s tag id with its case
  swapped, plus a link to it. MySQL and MongoDB refuse the insert as a
  duplicate key (pinned; snapshot unchanged). PostgreSQL, SQLite and
  memory accept it, the purge of `tenant-a` succeeds, its step-4 check is
  empty, and the twin tag and its link are still there.

**Verification of the amendment:**

| Check                                                                                                    | Result                                                                                                                    | Evidence                                           |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `biome check .` / `pnpm typecheck`                                                                       | exit 0 / exit 0 (one pre-existing size warning)                                                                           |                                                    |
| Default suite                                                                                            | 3,007 passed, 2 failed, 23 skipped. The 2 are the imp11 probe on sqlite and memory, ruled expected by the Auditor (D-163) | `imp21/default-suite.txt`                          |
| claims-guard + egress-guard                                                                              | 154 passed                                                                                                                | `imp21/guards.txt`                                 |
| `scope-purge-guide`, `docs-examples`, `erasure-contract-docs` on MySQL / PostgreSQL / MongoDB (+ memory) | 226 / 226 each                                                                                                            | `imp21/{mysql,postgres,mongodb}-guide-verbose.txt` |
| Guide tests plus the imp11 and rr33 probes on PostgreSQL / MySQL / MongoDB                               | PG 30/32, MySQL 29/32, MongoDB 30/32. Every failure is one of the two probes ruled expected                               | `imp21/adapter-*.txt`                              |
| Mutation 2: the exact id check in `rowsWhereIn` removed                                                  | SQLite 2 fail, MySQL 2 fail (the new id test, on the adapter and memory). Restored (`cmp` identical)                      | `imp21/mutation.txt`                               |

## Amendment E: keyset test rewritten; memory adapter stated (D-173, D-174)

- **D-173 premise:** mutation 3 of 32b2046's test did fail on PostgreSQL and
  MongoDB (run after 32b2046, reported with 863418f; `imp21/mutation.txt`).
  The test is rewritten anyway, as required.
- **D-174, memory adapter (verified):** `@better-auth/memory-adapter`
  1.7.28 `dist/index.mjs:157` sorts strings with `localeCompare`, `:197`
  compares `gt` by code units. Keyset order therefore does not hold there
  for mixed-case ids. SQLite, PostgreSQL, MySQL and MongoDB use one order
  for `ORDER BY` and `>`.
- **Guide step 4** now says what the tests show: "On SQLite, PostgreSQL,
  MySQL and MongoDB the tests delete a row of another scope while the check
  runs, and the check still finds the remaining row of the purged scope.
  Better Auth's memory adapter sorts ids one way and compares them another,
  so there the check can skip rows: do not rely on it with that adapter."
  No unconditional "cannot skip".
- **Test** › "the step-4 check finds a remaining row when another scope
  deletes during the check", rewritten:
  - SQLite, PostgreSQL, MySQL, MongoDB: ids generated by the database, and
    their order as the database returns them (`sortBy id`). Asserts mixed
    case on the SQL adapters (MongoDB ids are lower-case hex). The first two
    rows are moved to other scopes, the third to the purged scope.
  - Precondition asserted on every adapter: page 1 is exactly the first two
    rows (the deleted one among them), so the remaining row comes after the
    page boundary.
  - Memory: forced ids `000a`, `000b`, `000C` (sorted in that order by
    `localeCompare`, `000C` < `000b` by code units). OBSERVED: the check
    skips the remaining row. Pinned explicitly, not silent. The scenario
    cannot discriminate offset from keyset paging on memory (both skip).
- **Mutation 3, rerun on the new test:** fails on SQLite, MySQL, PostgreSQL
  and MongoDB (`expected undefined to deeply equal [<id>]`); memory passes
  with both, as stated above. Restored (`cmp` identical).
- **Legal, `review` output:** model and record id only
  (`docs/guides/scope-purge.md:276`, `:281`, `:299`; type asserted in the
  type-test; tests compare to exact id lists).

Verification after E: biome and typecheck exit 0; default suite 3,010
passed / 2 failed (imp11 on sqlite and memory) / 23 skipped; guards 154;
guide + docs tests + the two probe files: MySQL 240/243 (exactly the three
expected), PostgreSQL 241/243, MongoDB 241/243 (imp11 only).

## Amendment D: keyset paging in the step-4 check (D-170, R-40-M3)

The Auditor found that step 1 freezes writes to the purged scope only, while
`checkScopeGone` read whole tables with offset paging. A delete in another
scope, of a row sorting before the current offset, shifted the next page by
one and could skip a remaining row of the purged scope: a false "nothing
left". Fix (a), as preferred:

- `checkScopeGone` now pages each scoped model by `id`, with
  `where id > <last id read>`, sorted by `id`, `limit PAGE`. It does not use
  offset. The order and the comparison are the database's own on both sides
  (also on MySQL's collation). `scopeIds` and `scopeRows` keep offset paging:
  their `scopeId` filter confines them to the frozen scope.
- Step 4 text: "The check pages by `id`, continuing after the last id it
  read, so writes and deletes in other scopes while it runs cannot make it
  skip a row of this one."
- New test, every adapter: › "the step-4 check finds a remaining row when
  another scope deletes during the check". Pages of 2 (the test replaces
  `PAGE`). Three tags with the first ids: tenant-b, tenant-b, tenant-a.
  After the first page, tenant-b's first tag is deleted. The tenant-a tag
  must be in `left`. The ids are hexadecimal, so MongoDB accepts them as
  ObjectIds.
- Mutation 3 (offset paging restored): the test fails on every adapter
  (SQLite, MySQL, PostgreSQL, MongoDB, and memory in each run). Restored
  (`cmp` identical). `imp21/mutation.txt`.
- `review` output (Legal, D-171): `checkScopeGone` adds only `row.id` per
  model to `left` and `review` (`docs/guides/scope-purge.md:276`, `:281`,
  `:299`); its type is `Record<string, string[]>` (asserted in the
  type-test), and the tests compare `review` to exact id lists
  (`scope-purge-guide.test.ts:483`, `:486`, `:488`). Step 4 now says: "Both
  lists give only the model and each row's id, never its field values".

Verification after D: biome and typecheck exit 0. Default suite 3,010
passed / 2 failed (imp11 on sqlite and memory, ruled expected) / 23 skipped.
Guards 154 passed. Guide, docs-examples, erasure-contract-docs and the two
probe files: MySQL 240/243 (exactly the three expected), PostgreSQL 241/243,
MongoDB 241/243 (imp11 on the adapter and memory).

## Amendment C: D-167 points (Legal a–c, R-40-M3, R-40-S1; Auditor probe names)

1. **R-40-M6 (retention.md):** in `1e4bd4d` (Amendment B): the effect in one sentence plus a link, not a link alone.
2. **Legal (a), R-40-M2 message:** now says that "an earlier run of this procedure or of an earlier version of it, or other code that queries these tables by scopeId, may already have read or deleted another customer's rows: check this, and consider whether that customer must be informed". It says nothing on whether a breach occurred. It names the model only, with no scope id (asserted by the injection test). Guide § 6 says the same and names the per-scope prune as such other code.
3. **Legal (b):** `scopeRows` applies the same strict check: every scoped row `row.scopeId !== scopeId` → throw before anything is returned; link rows through `rowsWhereIn` (exact record ids). Shown by › "never reads or deletes the rows of a scope whose id differs only in case or accents" (MySQL: `scopeRows` rejects, `:261`), › "stops before any delete when the database returns a row of another scope" and › "stops before any delete when an id of another scope differs only in case" (every adapter).
4. **Legal (c):** guide § 6 now separates record ids from `scopeId` explicitly ("This is about the `id` column of each row, not about `scopeId`") and has a per-database list of what the tests show: PostgreSQL, SQLite and MongoDB compare `scopeId` exactly, and the recipe deletes exactly the scope's rows; MySQL (default collation) returns variant scopes' rows, the recipe stops before its first delete and cannot purge such a scope until the columns compare exactly; on every database a foreign row or non-exact record id stops it; rows written during the purge are not covered.
5. **R-40-M3:** `checkScopeGone` reads every row of each scoped model without a filter, paged by `id`, and compares `scopeId === scopeId` in JavaScript, so it cannot report `left` empty while a row of the scope remains, (Amendment D: keyset paging, so writes in other scopes cannot shift a page). Link rows are checked by the exact ids read in step 2. A link written after step 2 is not seen (stated in step 4).
6. **R-40-S1:** "Before you start" (first bullet) says run on a copy first; § 6 now opens its MySQL steps with "take a backup and try the steps below on a copy of the database first", and the `ALTER` part says "run them on a copy of the database first, and then in a maintenance window".
7. **Auditor, MySQL probe run:** exactly the three expected (`imp21/mysql-guide-verbose.txt`, `--reporter=verbose | grep ×`): rr33-collation-write-probes "OBSERVED scope-purge guide: purging one scope leaves the other scope's rows" on mysql; imp11 "a link written during the purge, after the link phase (OBSERVED per adapter)" on mysql and on memory. PostgreSQL and MongoDB: the imp11 test on the adapter and on memory only.

Verification after C: biome and typecheck exit 0; default suite 3,007 passed / 2 failed (imp11 on sqlite and memory) / 23 skipped; guards 154 passed; guide + docs-examples + erasure-contract-docs + the two probe files: MySQL 237/240, PostgreSQL 238/240, MongoDB 238/240, every failure one of the probes above.

## Amendment B: Auditor pre-push review items 1–5 and Legal §40.6 (R-40-M6, R-40-M7)

| Item                                                                                | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auditor 1 (required) / R-40-M6: prune named as a deletion path, in the release text | `docs/guides/retention.md` (where per-scope pruning is described; accepted into the diff limit by D-165): "With `scopeId`, only that scope is pruned …, except on MySQL with its default collation: there a per-scope prune can also delete old finished, failed or canceled rows of scopes whose ids differ only in case or accents". The same in upgrading.md (MySQL section), the changeset bullet, and guide § 6, which also says that the `scopeId` statements make these comparisons exact too |
| R-40-M7: general note, no separation claim                                          | upgrading.md: "These parts of the CRM compare the scope id only in the database, so their uniqueness checks, limits and statistics may treat such scopes as one"; guide § 6 the same in one sentence. No sentence says scopes are always kept apart on MySQL                                                                                                                                                                                                                                         |
| Auditor 2 (required): `fold` is not complete                                        | Guide code comment and step 4: `review` lists "for example ids that differ only in case, accents or character width … MySQL treats a few more strings as equal (such as `æ` and `ae`), which this check does not list; `left` does not depend on this, and the purge itself compares exactly"                                                                                                                                                                                                        |
| Auditor 3: "cannot fail"                                                            | "They lose no row and cannot fail because of duplicate keys … A statement can still fail for other reasons, such as a lock wait timeout or a full disk"                                                                                                                                                                                                                                                                                                                                              |
| Auditor 4: quantify the id likelihood                                               | upgrading.md: "Ids that Better Auth generates by default … are 32 random letters and digits, so two that differ only in case are practically impossible. Ids derived from names, slugs or domains, or from your own `generateId`, may …"                                                                                                                                                                                                                                                             |
| Auditor 5: keep the coordination citation                                           | Restored in guide § 6 after the test result                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R-40-S2 (risk register under RR-33)                                                 | Owned by the Orchestrator (recorded per its D-164 note); not a DX file                                                                                                                                                                                                                                                                                                                                                                                                                               |

Verification after Amendment B: `biome check .` and typecheck exit 0;
default suite 3,007 passed / 2 failed (the imp11 probe, ruled expected) /
23 skipped; guards 154 passed; guide, docs-examples and erasure-contract-docs
226/226 on MySQL and PostgreSQL, MongoDB in `imp21/mongodb-guide-verbose.txt`.
The guide's code changed only in one comment.

## Changes

| File                                           | Change                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/guides/scope-purge.md`                   | Recipe rewritten (detail below). New line in "Before you start" (R-40-S1). Steps 2–4 rewritten. New § 6 "Rows of another scope" (why it happens, what the recipe does, the MySQL check and the `ALTER` generator, what the change does not undo, conditions not covered). Test citations extended |
| `tests/type-tests/scope-purge-guide.test-d.ts` | The compiled copy of the guide block, regenerated from the guide. Types of `checkScopeGone` asserted                                                                                                                                                                                              |
| `tests/integration/scope-purge-guide.test.ts`  | Case- and accent-variant scopes, `guideFor` (adapter wrapper), `snapshot` (unfiltered, by id), `comparesLoosely`. The main test also runs the step-4 check. Three new tests (below)                                                                                                               |
| `docs/guides/upgrading.md`                     | § "MySQL: `crmOutbox.scopeId` on fresh databases": the length paragraph now distinguishes strict mode from non-strict (D26, R-40-M5). New § "MySQL: scope ids that differ only in case or accents" (R-40-M4)                                                                                      |
| `.changeset/upgrade-notes-0-1-5.md`            | The long-id limitation is reworded per D26, a case/accent limitation bullet is added, and the "Migration" paragraph is qualified by strict mode                                                                                                                                                   |
| `docs/adr/0038-contact-erasure-contract.md`    | One clause: "fail there" is now "with MySQL's default strict SQL mode … without strict mode they are stored cut off" (R-40-M5)                                                                                                                                                                    |

### The recipe

- **`scopeIds` / `scopeRows`** keep the database filter `scopeId = X`, and
  compare every returned row again **exactly** in JavaScript. A row with a
  different `scopeId` throws `foreignScopeRow(model)` and nothing is
  returned. `scopeRows` now finds link rows through the parent ids it has
  already read and checked, instead of a second unchecked read.
- **`purgeScope`** reads the ids of every scoped model first, with the
  exact check. Only then does it delete:
  - the links, by the checked parent ids;
  - the scoped rows, **by those ids** (`id in …`), never by `scopeId`.

  So a foreign row stops the run before its first delete. The order of
  models is unchanged, and a part-way failure is still resumed by a rerun.
- **`checkScopeGone(scopeId, before)`** is new, for step 4. It reads every
  row of the scoped models **without** a scope filter, paged by id, and
  compares in JavaScript.
  - `left` holds the rows with exactly this `scopeId`, plus the link rows
    from `before` that still exist.
  - `review` holds rows of _other_ scope ids that a loose comparison could
    confuse with this one: equal after removing case and accents
    (`NFKD`, marks stripped, `toUpperCase().toLowerCase()`, so `ß` = `ss`),
    or a prefix of it of 191 characters or more, i.e. a cut-off id.

  These rows are not counted as left.
- **The error message** (R-40-M2), verbatim:

  > Scope purge stopped: the database returned a row of another scope
  > (`<model>`). This run deleted nothing and returned nothing. An earlier
  > run of this procedure, or of an earlier version of it, may already have
  > read or deleted another customer's rows: check this, and consider
  > whether that customer must be informed. See "Rows of another scope" in
  > docs/guides/scope-purge.md.

  It names the model only. It contains no scope id and no row data. It
  says nothing about whether a breach occurred, or what notification is
  due.

## Legal §40 outcomes and where each is shown

| Outcome                                                                                                                                                              | Shown by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R-40-M1**: purge and read never delete, return or count a row of a different scopeId, even by case or accents only, on every adapter                               | `scope-purge-guide.test.ts` › "never reads or deletes the rows of a scope whose id differs only in case or accents". It runs on SQLite, PostgreSQL, MySQL (default `utf8mb4_0900_ai_ci`), MongoDB and memory, with variants `Tenant-A` and `tenant-á` of `tenant-a`. It pins the database's looseness per adapter: `expect(loose).toBe(kind === "mysql")`. **MySQL:** `scopeRows` and `purgeScope` throw, and the unfiltered snapshot of every CRM table is unchanged, so nothing of any scope was deleted. **Others:** exactly the rows read for `tenant-a` are gone, every other row is there, and each variant still reads its own contact. The recipe has no count. Ids that differ only in case: superseded by Amendment A (the recipe checks ids exactly and stops; MySQL and MongoDB refuse such ids in one table) |
| **R-40-M2**: stops before any further delete, hands nothing over, tells the operator                                                                                 | › "stops before any delete when the database returns a row of another scope". On every adapter, an adapter wrapper adds a foreign contact row to the scoped contact read. `purgeScope` and `scopeRows` both reject with the message above (asserted phrase by phrase, and asserted to contain no scope id). The number of `deleteMany` calls is 0, and the unfiltered snapshot is unchanged. On MySQL the same path also runs without injection (M1 test)                                                                                                                                                                                                                                                                                                                                                                 |
| **R-40-M3**: the step-4 check never reports "empty" while rows remain, never reports another scope's row as the scope's own, and does not rely on the lenient filter | › "the step-4 check reads without the scope filter". After a purge, three tag rows are inserted directly: one with exactly `tenant-a`, one with `Tenant-A`, and one under the 191-character prefix of a 200-character id. `left` = the `tenant-a` row only; `review` = the `Tenant-A` row only. For the 200-character id, `left` = {} and `review` = the cut-off row. `tenant-b` gets no review rows. In the M1 test on MySQL, `left` counts 1 contact (tenant-a's) while the database's filter returns 3                                                                                                                                                                                                                                                                                                                 |
| **R-40-M4**: tell MySQL deployers, say what to do, don't claim separation                                                                                            | upgrading.md § "MySQL: scope ids that differ only in case or accents"; scope-purge.md § 6; changeset bullet. Each states that the database does not keep such scopes apart, what the CRM's own reads do (a list fails), and what is shared (tag names and attribute keys verified; limits "can count both", from the code). What to do: keep ids distinct regardless of case and accents, or switch the `scopeId` columns to `utf8mb4_0900_bin` (statements in § 6)                                                                                                                                                                                                                                                                                                                                                       |
| **R-40-M5**: D26 not stated as unconditional failure                                                                                                                 | upgrading.md (strict: rejected; without strict: stored cut off at 191, rows become readable by the scope whose id is those 191 characters, tags collide), changeset bullet and "Migration" paragraph, ADR 0038 clause. The 191-character advice is kept, plus "keep strict SQL mode on". Evidence: `rr31-rr33/api-mysql-0900_ai_ci-nonstrict.txt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **R-40-S1**                                                                                                                                                          | scope-purge.md "Before you start", first bullet: wrong-customer deletion or return is a data-protection matter (Art. 5(1)(f), Art. 32); test on a copy first. No claim that the recipe meets Art. 32                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **R-03/IMP-19**                                                                                                                                                      | `git diff -U0 docs .changeset \| grep "^+" \| grep -iE "\bsafe\|guarantee\|compliant\|ensures?\b"` gives no match. claims-guard passes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| "leaves another scope untouched" citation                                                                                                                            | Still cited for the two-scope test, which passes on every adapter. The guide now also cites the three new tests and names the adapters. On MySQL, "untouched" for case variants is shown by the throw path: unchanged snapshot                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## Auditor R45 points

**(1) Existing mixed data.** The guide (§ 6) says what the collation change
does not undo:

- rows an earlier purge deleted stay deleted (restore from a backup);
- a tag or attribute that one scope could not create because the other had
  it was never created.

The check to run before and after, verified in both states
(`imp21/collation-alter-case-variant-data.txt`):

```sql
SELECT scopeId COLLATE utf8mb4_0900_ai_ci AS loose_id,
       COUNT(DISTINCT CAST(scopeId AS BINARY)) AS exact_ids,
       GROUP_CONCAT(DISTINCT scopeId) AS ids
FROM crmContact GROUP BY loose_id HAVING exact_ids > 1;
```

After the `ALTER`, it still lists `Tenant-A, tenant-a, tenant-á` as one
loose group of 3 exact ids, because the `COLLATE` is explicit. A form
without the explicit `COLLATE` would group by the new binary collation and
show nothing. Run it per table with a `scopeId` column.

**(2) Index rebuild, settled with evidence** (MySQL 8.4.13, fresh
database, 0.1.5 tree, Better Auth 1.7.30,
`imp21/collation-alter-case-variant-data.txt`):

- **Unique indexes that include `scopeId`:** exactly two,
  `crmTag_scopeId_slug_uidx (scopeId, slug)` and
  `crmAttributeDefinition_scopeId_entityType_key_uidx (scopeId, entityType, key)`.
  The other unique indexes in the CRM tables are listed in the same file;
  none contains `scopeId`.
- **Seeded under `ai_ci`:** scopes `Tenant-A`, `tenant-a` and `tenant-á`,
  with 3 tags, 2 attribute definitions and 3 contacts. The same slug or
  key in a variant scope is refused (`ERROR 1062`), which is the
  interference.
- **The 13 generated `ALTER`s** (type and NULL-ness copied: `varchar(191)`
  or `varchar(255)`, `NOT NULL`) ran with mysql exit 0. All 13 columns are
  `utf8mb4_0900_bin` afterwards.
- **After the `ALTER`:**
  - `WHERE scopeId='tenant-a'` matches 1 row instead of 3;
  - the slug and key refused before are accepted in the variant scope;
  - the same slug within one scope is still refused;
  - no row was lost.
- **Re-plan:** Better Auth 1.7.30 and 1.6.0 plan nothing (an empty plan).
  The same holds on a 1.6-created database upgraded to 1.7.30
  (`rr31-rr33/migrate-mysql-m-wa.txt`).
  - Better Auth 1.7.0's plan on a database that 1.7.30 created stops at
    Better Auth's own `account_issuer_accountId_uidx`. That is unrelated
    to the CRM and to the collation (RR-31 analysis C2).

Why it cannot fail: rows that are distinct under `ai_ci` stay distinct
under `_bin`, because binary comparison only separates values and never
merges them. A unique index that held under `ai_ci` therefore holds under
`_bin`.

## Verification

| Run                                                                          | Result                                                                                                                                                                                                                                        | Evidence                                                              |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `biome check .`                                                              | exit 0 (one pre-existing size warning on an IMP-15 JSON file)                                                                                                                                                                                 |                                                                       |
| `pnpm typecheck` (`tsc --noEmit`)                                            | exit 0                                                                                                                                                                                                                                        | `imp21/typecheck.txt`                                                 |
| Default suite (`vitest run`, SQLite + memory)                                | 3,001 passed, **2 failed**, 23 skipped. Both failures are the Auditor probe `tests/audit/imp11-scope-purge-probes.test.ts` › "a link written during the purge, after the link phase (OBSERVED per adapter)", on sqlite and memory (see below) | `imp21/default-suite.txt`                                             |
| claims-guard + egress-guard                                                  | 154 passed                                                                                                                                                                                                                                    | `imp21/guards.txt`                                                    |
| Changed files on PostgreSQL / MongoDB (`scope-purge-guide`, `docs-examples`) | 19 / 19 passed each                                                                                                                                                                                                                           | `imp21/postgres-guide-verbose.txt`, `imp21/mongodb-guide-verbose.txt` |
| `scope-purge-guide` on MySQL, verbose                                        | 14 / 14 passed (mysql + memory). The throw path runs                                                                                                                                                                                          | `imp21/mysql-guide-verbose.txt`                                       |
| Changed files plus the affected audit probes on PG / MySQL / MongoDB         | PG 39 / 41, MySQL 38 / 41, MongoDB 39 / 41. Every failure is in `tests/audit/` (below)                                                                                                                                                        | `imp21/adapter-*.txt`                                                 |
| Mutation: the two exact-match checks removed from the guide                  | MySQL: 3 tests fail (the variant test, and the injection test on mysql and memory). SQLite: 2 fail (the injection test). Restored afterwards (`cmp` identical)                                                                                | `imp21/mutation.txt`                                                  |

**Auditor probes affected (not edited; for the Auditor to invert or adjust):**

1. `tests/audit/rr33-collation-write-probes.test.ts` › "OBSERVED
   scope-purge guide: purging one scope leaves the other scope's rows", on
   MySQL. It pinned D25 as "to invert once the guide is fixed". The fixed
   `scopeRows` now throws the R-40-M2 error at `:72`, so that pin fails as
   intended.
2. `tests/audit/imp11-scope-purge-probes.test.ts` › "a link written during
   the purge, after the link phase", on every adapter (`:218`,
   `expect(injected).toBe(true)`). This is a **precondition** of the probe,
   not a recipe property. The probe injects its late link from the
   `deleteMany` of `crmWebhookDelivery`. Its setup creates no webhook, so
   the scope has no delivery rows, and the new recipe issues no delete for
   a model with no rows of the scope. Previously it called
   `deleteMany where scopeId` on every model, even when the model was
   empty. Hooking a model with rows (for example `crmDeal`) would restore
   the simulation. The guide's statements about such a late link (steps 1
   and 4) are unchanged.

The other imp11 probes (paging AUD-015-D10, part-way failure and rerun,
disabled modules) pass on every adapter.
