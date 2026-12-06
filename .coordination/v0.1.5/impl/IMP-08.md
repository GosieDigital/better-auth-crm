# IMP-08 — Erasure contract, retention, recipients, security split (docs)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (docs + doc tests)
· submitted for **Legal review** (wording) and audit (evidence checker).

Requirement ids: LEG-001, 003, 004, 005, 006, 009, 012, 013; R-02, R-07,
R-09, R-15, R-16 · TGAP-07, 12, 15, 18, 19, 20, 21, 24, 25, 31, 32 ·
D01, P05, P06, RR-05, RR-10, RR-11, RR-17, RR-18, RR-19 · F-2, D-19, O-1.
Implementation id: TECH-170. No code change in `src/`; no changeset (D-24).

## Page map

A = `docs/guides/erasure.md` (A1 = §1 Which call, A2 = §2 stores + §5
find yourself, A3 = §3 stored events, A4 = §4 receivers, A5 = §6 activity
records, A6 = §8 legacy, A7 = §7 failures + §9 cost, A8 = §10 flow).
B = `docs/guides/retention.md`. ADR = `docs/adr/0038-contact-erasure-contract.md`.

## Backlog §2.5 items → line

| #   | Item                                              | Where it is satisfied                                                                                                                                                          |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | M-4 list; every store with a test                 | A2 table (Evidence column, checked by `tests/unit/erasure-contract-docs.test.ts`); A2 §5 list                                                                                  |
| 2   | §16.2 pt 6; §16.6 classes; segment residue        | pt 6: A3 "Erasure takes precedence over at-least-once delivery", ADR decision 2, `webhooks.md` at-least-once paragraph; §16.6: A3 list; segment: A2 row + §5 + A8 step 5       |
| 3   | recommend `"transactional"`                       | A3 "Outbox modes: use `"transactional"`"                                                                                                                                       |
| 4   | §17.6 legacy rows                                 | A6                                                                                                                                                                             |
| 5   | AQ-02 window                                      | A3 "The check-to-send window"; ADR decision 2 (condition 3)                                                                                                                    |
| 6   | D-19; 30 d / ≤ 90 d (Q-03)                        | B top section "Nothing is pruned unless you schedule it"; values with `<!-- PENDING: Q-03 -->` and "pending maintainer confirmation"; linked from A2 and A7                    |
| 7   | loop while `hasMore`                              | B "Prune the outbox on a schedule" + code (compiled in `tests/type-tests/retention-guide.test-d.ts`); A5 cost                                                                  |
| 8   | `failedOlderThanSeconds` ≥ `olderThanSeconds`     | B bullet (cites `tests/audit/imp07-prune-probes.test.ts`)                                                                                                                      |
| 9   | A04-M1                                            | A4 bullets (subscribed only; disabled/deleted/re-subscribed get none; deployer informs others); no unqualified "notifies recipients"                                           |
| 10  | cost; prune advice; index (Q-05)                  | A7 §9 table + reproduce command; `<!-- PENDING: Q-05 -->` recommended index, "pending maintainer confirmation"                                                                 |
| 11  | recovery does not re-notify; success is not proof | A7 bullets 3 and 5                                                                                                                                                             |
| 12  | H-2 caveat                                        | closed by 14 per Legal §25: A1 says in words that `crmDeleteContact` detaches and keeps the text and cites the renamed P02 test; the G-1 row says so too and cites it          |
| 13  | RR-20 L-M1..L-M3                                  | L-M1: A7 §9 (super-linear, MySQL/MongoDB steeper, ≤ 10,000 rows, `CRM_PERF`, no promised duration, never instant); L-M2: A7 "A timed-out call has not succeeded"; L-M3: A7 → B |
| 14  | IMP-05 Musts (§23)                                | A1 (keep = supported exception, not erasure; hook limit Q4); A2 G-1 row (finding hints); A5 (0/0 = could not be found; per-mode behaviour; hook limit)                         |
| 15  | export scan cost; 500/timeout = repeat            | A7 §9 "reads the whole scope's outbox … `maxRecords` limits what it returns, not what it reads … background job"; A7 "The same holds for the export"; contacts.md pointer      |
| 16  | recipient history bounded by retention (F-11)     | A4 last paragraph (pruning, webhook-delete cascade, cites the export test) + F-11 sentence; `contacts.md` Recipients                                                           |

## Legal §25 → line

| Point                                                                              | Where                                                                                                                                   |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| MOVE §16.2 pt 6 to A3/A4 + `webhooks.md` delivery guarantee                        | A3 (unchanged place), `webhooks.md` paragraph renamed "…over at-least-once delivery", right after "Delivery is therefore at least once" |
| segment residue stays in A2; A8 "check segment filters"                            | A2 §5; A8 step 5                                                                                                                        |
| ADD 1: A4 opens with "already delivered is outside the CRM"                        | A4 first paragraph, before A04-M1                                                                                                       |
| ADD 2: §23 Q4 hook limit in A1                                                     | A1 last sentences                                                                                                                       |
| ADD 3: A8 starts with identity (F-5) and keep; export first                        | A8 steps 1–3                                                                                                                            |
| ADD 4: D-19 at top of B; links from A2 and A7; A7 → B                              | B first section; A2 paragraph before §3; A7 timeout bullet and §9                                                                       |
| ADD 5: G-1 finding hints                                                           | A2 activity-record row                                                                                                                  |
| ADD 6: ADR records AQ-02                                                           | ADR decision 2                                                                                                                          |
| WORDING: values "recommended starting point, not mandatory; no law fixes a period" | B, with the Q-03 marker                                                                                                                 |
| WORDING: no compliance claims in A, B, ADR                                         | T-CLAIMS passes                                                                                                                         |
| SHOULD A04-S1                                                                      | A4 bullet "Watch for the warning …"                                                                                                     |
| SHOULD F-11                                                                        | A4 bold sentence; `contacts.md`                                                                                                         |
| ITEM 12 conditions (a), (b)                                                        | A1 and G-1 row, both with the P02 citation                                                                                              |

## Other updates

| Item                                                                                               | Where                                                                 |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| R-09 recipients and transfers                                                                      | A4; `docs/architecture/webhooks.md`; `docs/guides/webhooks.md`        |
| R-15 library/deployer split                                                                        | `security.md` "Personal data: the library's part and yours"           |
| S-R3 (verified in code: secrets are encrypted with Better Auth's secret; another key fails closed) | `security.md` "Webhooks" (cites `tests/unit/webhook-signing.test.ts`) |
| S-R11                                                                                              | `security.md` principle 2 (all six server-only calls)                 |
| S-R12 attempt-time check                                                                           | A3 check-to-send window                                               |
| R-16 user-reference footprint                                                                      | `security.md` "References to Better Auth users"                       |
| `activities.md` G-1                                                                                | "Limits › Erasure"                                                    |
| `contacts.md`                                                                                      | pointers to A and B; F-11 line; "tags" nit                            |
| F-2 checklist                                                                                      | below                                                                 |

## IMP-08-R1 delta (Orchestrator D-51 points 1–10)

| #   | Point                                    | Where                                                                                                                                                                                                           |
| --- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | PENDING markers                          | `retention.md` `<!-- PENDING: Q-03 -->` + "pending maintainer confirmation"; `erasure.md` §9 `<!-- PENDING: Q-05 -->`; ADR 0038 `<!-- PENDING: ADR-0038 -->` above "Proposed (pending maintainer confirmation)" |
| 2   | item 12 closure, P02 citation, G-1 hints | `erasure.md` §1 paragraph 1 and §2 activity-record row                                                                                                                                                          |
| 3   | export first; identity; keep decision    | `erasure.md` §10 steps 1–3                                                                                                                                                                                      |
| 4   | item 15 extension                        | `erasure.md` §9 first paragraph; §7 "The same holds for the export"                                                                                                                                             |
| 5   | item 16                                  | `erasure.md` §4 last paragraph                                                                                                                                                                                  |
| 6   | F-11; "tags" nit                         | `erasure.md` §4; `contacts.md` "Recipients"; `contacts.md` exclusion list                                                                                                                                       |
| 7   | §4 opens with M-4 sentence               | `erasure.md` §4 first paragraph                                                                                                                                                                                 |
| 8   | ADR records AQ-02                        | ADR 0038 decision 2                                                                                                                                                                                             |
| 9   | A7 → B; A2, A7 → D-19                    | `erasure.md` paragraph before §3, §7 timeout bullet, §9 prune paragraph                                                                                                                                         |
| 10  | "origin", not "URL", for the export      | `erasure.md` §4 ("by webhook id, origin (scheme, host, port) and description, never the full URL"); `contacts.md` "Recipients"; `webhooks.md` does not describe the export's fields                             |

## IMP-08-R2 (Legal §26 L-1..L-3, D-54; Auditor §R16 D01, D07, D-55)

| Item                               | Where / how                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L-1 A04-M1                         | `webhooks.md` "Contact erasure takes precedence …": "A receiver learns of the deletion only if its webhook subscribes to `contact.deleted` (or `"*"`); see the erasure guide". `erasure.md` §4 sentence also qualified. **Guard:** `tests/unit/erasure-contract-docs.test.ts` "A04-M1 guard": every sentence in `README.md`, `.changeset/*.md`, `docs/**` (except `docs/legal/`) matching "learn(s) of the/an deletion/erasure" or "act(s) on `contact.deleted`" must contain "subscri…" in the same sentence. Mutation: restoring the old `webhooks.md` sentence fails the guard. |
| L-2                                | Code checked first: fan-out redacts an event whose contact is gone (`dispatcher.ts` `subjectState` → `redactCrmContactEvents`, fan-out branch) and so does an attempt (canceled + redacted); an event delivered before the failure keeps its stored copy until a repeat (`crmEraseContact`), which Legal's "a repeat or the next dispatcher run" covers. ADR 0038 last Decision paragraph replaced with Legal's text. `contacts.md` A08 bullet: "A call that fails before the delete erases data early, never late" (scoped).                                                      |
| L-3                                | `erasure.md` §9: MySQL 8.4 / MongoDB 7.0 table from `impl/IMP-04.md` (both modes, 1,000 and 10,000), "worst measured cases", "one run per row, not a benchmark", > 99 % outside the transaction, transaction 12–35 ms, `tests/perf/erasure-phases.test.ts` and `CRM_TEST_ADAPTERS` values.                                                                                                                                                                                                                                                                                         |
| D01 company/deal notes and records | cites `relationships.test.ts` › "deleting a contact applies exactly the declared actions". That test asserted the shared activity record is kept but **not** the notes on the company and deal: added two assertions (notes with `companyId` / `dealId` of the target remain, count 1). Test-only, stricter.                                                                                                                                                                                                                                                                       |
| D01 deal/company timeline          | cites `privacy-round1-evidence.test.ts` › "crm.deal.contact_linked still references the contact after crmDeleteContact" (asserts the deal's timeline JSON contains the contact id) + `src/core/activity-log.ts`                                                                                                                                                                                                                                                                                                                                                                    |
| D01 segments                       | cites `src/modules/segments/schema.ts` (only reference: `createdByUserId` → `user`; none to a contact) + the §16.6 classification test                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D01 another scope                  | adds `contacts.test.ts` › "deletes the contact and its dependent rows only, keeping users, deals, tags and other scopes" (asserts the other scope's contact, notes, timeline, tag and deal links survive) before the (d) recovery test                                                                                                                                                                                                                                                                                                                                             |
| D07                                | `titles()`: strips block and whole-line comments; ignores `.skip`, `.todo`, `.fails`, `.skipIf`, `.runIf` and titles inside `describe.skip`/`.todo`. New "IMP-08 store table" suite: every non-header row of §2 has a parsed citation and no `` `tests/….ts` `` without `›`. Self-tests for both.                                                                                                                                                                                                                                                                                  |

D07 re-audit mutations (each reverted; `git status` clean afterwards):

| Mutation                                           | Result                    |
| -------------------------------------------------- | ------------------------- |
| `it(` → `it.skip(` on the cited deals test         | 1 of 160 fails            |
| the same test commented out                        | 1 of 160 fails            |
| deals row evidence emptied + scope row `›` removed | 2 of 158 fail (both rows) |
| (L-1) old `webhooks.md` sentence restored          | 1 of 160 fails            |

Not done: optional item (4) `describe › it` nesting check.

R18 (optional, done): titles inside `describe.skipIf(…)(…)` and `describe.runIf(…)(…)` count as inactive, like `describe.skip`; self-test extended.

IMP-08-R3 (D-60): ADR 0038 failure sentence replaced with Legal §26.1 text (`dee16d7`).

## Evidence checking

`tests/unit/erasure-contract-docs.test.ts` parses every citation
(`` `tests/…` › "name" ``, `` `src/…` ``) in `erasure.md`, `retention.md`
and `security.md`, and fails when a cited file or test name no longer
exists (mutation: renaming one cited name fails it). Every claim was checked
against the code before writing; corrections made while doing so:

- activity modes are `"erase" | "keep"` (no `"redact"`); `"erase"` redacts
  records also linked to a company or deal (title and description only).
- library log lines: `describeInternalError` (class name + safe code),
  export (class name), subscription warning (ids + event names); hook and
  handler errors go to the logger as error objects (`safeLog`), stated as
  such.

## F-13 (Legal §26.2), first half

ADR 0038, last Decision paragraph, now reads: "A failure after the delete is
reported. The copies it leaves are never sent: those with a delivery still
pending are erased by the next dispatcher run; all others only by repeating
the call (or by pruning)." Committed with IMP-09-R1 (see IMP-09.md).

## PENDING markers (release gate requires zero)

- `<!-- PENDING: Q-03 -->` in `docs/guides/retention.md` (retention values).
- `<!-- PENDING: Q-05 -->` in `docs/guides/erasure.md` §9 (outbox index).

## Commands run

| Command                                | Result                                        |
| -------------------------------------- | --------------------------------------------- |
| `pnpm test`                            | 89 files (2 skipped); 2583 passed, 21 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test` | 89 files (2 skipped); 2583 passed, 21 skipped |
| `pnpm test:types`                      | 15 files, 97 passed                           |
| `pnpm lint` / `pnpm typecheck`         | exit 0 / exit 0                               |
