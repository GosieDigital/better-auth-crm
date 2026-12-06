# IMP-08 — Erasure contract, retention, recipients, security split (docs)

Owner: DX Engineer · Date: 2026-12-06 · Branch:
`feature/v0.1.5-privacy-compliance` · Status: **TESTED** (docs + doc tests)
· submitted for **Legal review** (wording) and audit (evidence checker).

Requirement ids: LEG-001, 003, 004, 005, 006, 009, 012, 013; R-02, R-07,
R-09, R-15, R-16 · TGAP-07, 12, 15, 18, 19, 20, 21, 24, 25, 31, 32 ·
D01, P05, P06, RR-05, RR-10, RR-11, RR-17, RR-18, RR-19 · F-2, D-19, O-1.
Implementation id: TECH-170. No code change in `src/`; no changeset (D-24).

## Where each item is

| Item                                                   | Where                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| R-02 every store and its behaviour, each with a test   | `docs/guides/erasure.md` §2 (table with Evidence column)                                                      |
| M-4 / F-2 "find yourself" list                         | erasure.md §5 (checklist below)                                                                               |
| recommend `"transactional"`; in-flight; AQ-02 window   | erasure.md §3                                                                                                 |
| segment filters and their outbox copies                | erasure.md §5, retention.md                                                                                   |
| R-07 retention; D-19 "nothing pruned unless scheduled" | `docs/guides/retention.md` (table, bold), prune loop compiled in `tests/type-tests/retention-guide.test-d.ts` |
| R-09 recipients and transfers                          | erasure.md §4; `docs/architecture/webhooks.md` (new paragraph); `docs/guides/webhooks.md`                     |
| R-15 library/deployer split                            | `docs/architecture/security.md` "Personal data: the library's part and yours"                                 |
| S-R3 Better Auth secret rotation                       | security.md "Webhooks" (cites `tests/unit/webhook-signing.test.ts`)                                           |
| S-R11 server-only calls never behind an open route     | security.md principle 2 (now lists all six server-only calls)                                                 |
| S-R12 attempt-time check                               | erasure.md §3 (check-to-send window)                                                                          |
| R-16 user-reference footprint                          | security.md "References to Better Auth users" (table, cites `relationships.test.ts`)                          |
| "erase a person" flow incl. linked users               | erasure.md §10                                                                                                |
| O-1 export scans the outbox (RR-20 cost)               | erasure.md §9; pointer from contacts.md export section                                                        |
| `activities.md` (G-1)                                  | "Limits › Erasure" rewritten: `crmDeleteContact` vs `crmEraseContact` `"erase"`/`"keep"`                      |
| `contacts.md`                                          | pointers to both guides from the erase and export sections                                                    |
| ADR 0038                                               | `docs/adr/0038-contact-erasure-contract.md`, **Proposed** (pending maintainer)                                |

## F-2 checklist (erasure.md)

| Class                                                                  | Section              |
| ---------------------------------------------------------------------- | -------------------- |
| already-delivered data at receivers                                    | §4                   |
| notes and records on other subjects naming the person                  | §5                   |
| H-4 residue (user ids in timeline `properties`, events)                | §5, security.md R-16 |
| linked Better Auth user not deleted                                    | §2 row, §5, §10      |
| stage / tag / attribute definition names                               | §5 (new)             |
| §16.6 out-of-scope event classes (id-only, company, deal, `segment.*`) | §3                   |
| activity records detached by an earlier delete                         | §5, §6               |
| contacts deleted before 0.1.5                                          | §8                   |
| application tables, logs, backups                                      | §5, security.md R-15 |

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

## Open questions (sent earlier, unanswered)

(a) item 12 closed by item 14? (b) 30/90-day values as "a starting point"
while Q-03 is pending — kept, worded as non-recommendation; (c) index
guidance worded "under consideration"; (d) IMP-09 links to the guides.

## Commands run

| Command                                | Result                                        |
| -------------------------------------- | --------------------------------------------- |
| `pnpm test`                            | 89 files (2 skipped); 2583 passed, 21 skipped |
| `CRM_TEST_ADAPTERS=postgres pnpm test` | 89 files (2 skipped); 2583 passed, 21 skipped |
| `pnpm test:types`                      | 15 files, 97 passed                           |
| `pnpm lint` / `pnpm typecheck`         | exit 0 / exit 0                               |
