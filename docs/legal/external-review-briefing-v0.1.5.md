# Legal review briefing for external counsel: better-auth-crm v0.1.5

| Item         | Value                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product      | `@gosiedigital/better-auth-crm`, an MIT-licensed npm library (a plugin for the Better Auth authentication framework)                                      |
| Version      | 0.1.5, **unreleased**. Release candidate `75adf81` on branch `feature/v0.1.5-privacy-compliance`, draft pull request #41. Latest published version: 0.1.4 |
| Prepared by  | Legal research and privacy requirements role of the project (an AI agent), 2026-12-07                                                                     |
| Purpose      | To brief qualified counsel. It asks questions; it does not answer them                                                                                    |
| Distribution | Internal until the maintainer approves contact with a law firm                                                                                            |
| Main record  | [`privacy-requirements-v0.1.5.md`](privacy-requirements-v0.1.5.md) ("the register"); section numbers below (§) refer to it unless another file is named   |

> **This briefing is not legal advice, and it is not a statement that the
> library or any deployment of it complies with any law.** It was written by
> a non-lawyer role to prepare a review by qualified counsel. Every
> statement carries one of three labels:
>
> - **[V] Verified**: checked against the source given (repository code at a
>   named commit, or an official legal text retrieved on the date given).
> - **[U] Unverified source**: a legal citation whose text, status or
>   currency was not checked against an official source. It is listed in
>   section 1 and must not be relied on until checked.
> - **[I] Interpretation**: the project's own reading or assessment. It is
>   for counsel to confirm or correct.
>
> Nothing labelled [U] or [I] is a fact.

---

## Contents

0. [What we ask of counsel](#0-what-we-ask-of-counsel)
1. [Unverified sources](#1-unverified-sources)
2. [Open legal questions](#2-open-legal-questions)
3. [Mapping to requirements, implementations and functions](#3-mapping-to-requirements-implementations-and-functions)
4. [Technical context](#4-technical-context)
5. [Roles](#5-roles)
6. [Project decisions to date](#6-project-decisions-to-date)
7. [Remaining uncertainties and risks](#7-remaining-uncertainties-and-risks)
8. [Specific questions for counsel](#8-specific-questions-for-counsel)

---

## 0. What we ask of counsel

1. Check the sources in section 1. For each, confirm the text and its
   currency, or correct it.
2. Answer, or tell us who should answer, the questions in section 8, one
   group per jurisdiction.
3. Review the user-facing legal statements, above all
   [`docs/guides/privacy.md`](../guides/privacy.md) sections 1–5, the
   [erasure guide](../guides/erasure.md) and the
   [retention guide](../guides/retention.md). Point out any sentence that
   overstates what the library does or what the law requires.
4. Tell us where our interpretations [I] are wrong.

The maintainer has not authorized any merge, tag, publication or
announcement of 0.1.5 (project decision D-100). Counsel's answers may
change the release text before any of that happens.

---

## 1. Unverified sources

The register records which sources were retrieved from official portals
on 2026-12-05 and 2026-12-06 (§2). A second retrieval attempt on
2026-12-06 did not complete (§2, "Verification status update"). The guides
mark unverified citations with `[u]`.

### 1.1 Sources the project treats as verified [V]

These are listed so counsel can see the boundary. Counsel may still want
to re-check them.

| Source                                                                       | Retrieved from                                 | Status recorded (register §2)                                                           |
| ---------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| GDPR, Regulation (EU) 2016/679                                               | EUR-Lex, CELEX 32016R0679                      | OJ L 119, 4.5.2016; corrigenda not checked in full                                      |
| DSG-AT (Austrian Data Protection Act), BGBl. I Nr. 165/1999                  | RIS, Gesetzesnummer 10001597                   | "Fassung vom 05.12.2026"; latest amendment BGBl. I Nr. 50/2025                          |
| CCPA monetary thresholds (§ 1798.140(d)(1)(A): USD 26,625,000 from 1.1.2025) | CPPA, "Updated Monetary Thresholds in CCPA"    | Also § 1798.150(a)(1)(A), § 1798.155(a), § 1798.199.90(a), § 1798.199.25 as cited there |
| CPPA 2025 regulations (cybersecurity audits, risk assessments, ADMT)         | CPPA announcement 2025-09-23                   | Effective 1.1.2026; ADMT from 1.1.2027; audit certifications phased from 1.4.2028       |
| EU-US Data Privacy Framework, Decision (EU) 2023/1795                        | EUR-Lex                                        | Upheld by the General Court, T-553/23 (3.9.2025); appeal pending, C-703/25 P            |
| DSG-CH Art. 25(7) (30 days "in der Regel") and Art. 28 (portability)         | **Secondary only**: onlinekommentar.ch, BJ FAQ | Consistent with the project's reading; the official Fedlex text was not retrieved       |

### 1.2 Unverified sources [U]

"Where used" names the register section, the requirement (R-xx, from
register §9, or LEG-xxx, from register §4) and the user-facing file.
"Verify by" says what would settle it.

| ID   | Citation as used                                                                                   | Where used                                                                                                                | What is unverified                                                                                                                       | Verify by                                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| U-01 | BDSG (2018), incl. § 1(4), § 26, § 34, § 35, § 38                                                  | §3, LEG-003, LEG-013; R-13; `privacy.md` §1 ("German BDSG[u]")                                                            | The "Stand" (consolidation date) was not retrieved; only the table of contents loaded                                                    | Current consolidated text on gesetze-im-internet.de, "Stand" line; any amendment since 2018 to the cited sections |
| U-02 | BDSG § 26 after CJEU C-34/21 (30.3.2023)                                                           | §3 (applicability, operator data); LEG-013; R-16                                                                          | The judgment and its effect on § 26 were cited from knowledge                                                                            | CURIA text of C-34/21; German follow-up legislation, if any                                                       |
| U-03 | TDDDG (formerly TTDSG) § 25                                                                        | §3 (applicability: "not triggered by the library")                                                                        | The portal returned HTTP 503 twice; the title and § 25 are from prior knowledge                                                          | gesetze-im-internet.de, current title and § 25                                                                    |
| U-04 | UWG-DE § 7 (unsolicited advertising)                                                               | §3, LEG-014; R-11; `privacy.md` §5 ("Marketing permission" block)                                                         | Not fetched                                                                                                                              | gesetze-im-internet.de/uwg_2004/__7.html                                                                          |
| U-05 | UWG-DE § 5 (misleading commercial practices)                                                       | §10, VETO-LEG-001 item 4 (context for the ban on compliance claims); R-03                                                 | Not fetched                                                                                                                              | gesetze-im-internet.de/uwg_2004/__5.html                                                                          |
| U-06 | TKG 2021 (AT) § 165 (terminal equipment) and § 174 (unsolicited communications)                    | §3, LEG-014; R-11; `privacy.md` §5 ("TKG-AT § 174[u]")                                                                    | Not fetched                                                                                                                              | RIS, Gesetzesnummer 20011678, current version                                                                     |
| U-07 | DSG-AT § 1 protects legal persons ("jedermann")                                                    | LEG-016; R-13; Q-L-03                                                                                                     | The DSG-AT **text** is verified (1.1); its **reading** for legal persons after the failed 2018 amendment is from knowledge and contested | Austrian case law and commentary on § 1 DSG for legal persons since 2018                                          |
| U-08 | DSG-CH (SR 235.1), incl. Art. 2, 3, 5 lit. j/k, 6(4), 7, 8, 9, 12, 14, 16–17, 19–25, 30, 32, 60–66 | §3, §4 (all LEG rows with a CH column), §15 (Q-L-06); R-13; `privacy.md` §1, §3 items 1 and 4                             | Fedlex requires JavaScript; "Stand am" not retrieved. Articles other than 25(7) and 28 are not even secondary-verified                   | Fedlex SR 235.1, current consolidated version                                                                     |
| U-09 | DSV-CH (SR 235.11), incl. Art. 1–6, 16–19, 24                                                      | §4 (security, access, records of processing)                                                                              | Not fetched                                                                                                                              | Fedlex SR 235.11                                                                                                  |
| U-10 | UWG-CH (SR 241) Art. 3 Abs. 1 lit. o (mass advertising)                                            | LEG-014; R-11; `privacy.md` §5                                                                                            | Not fetched                                                                                                                              | Fedlex SR 241                                                                                                     |
| U-11 | Cal. Civ. Code §§ 1798.100–1798.199.100, every section except those listed in 1.1                  | §3, §4, §15 (Q-L-02: § 1798.110(a)(5); Q-L-05: § 1798.105(c)(1)); R-13, R-14; `privacy.md` §3 item 11 (§ 1798.100(b)), §7 | Statute text not fetched from leginfo                                                                                                    | leginfo.legislature.ca.gov, Civil Code Title 1.81.5, current text                                                 |
| U-12 | 11 CCR § 7000 ff., incl. § 7022–7025, § 7050–7051, § 7060 ff., § 7101, § 7150                      | §4, §15 (Q-L-07); R-13; `privacy.md` §3 item 11 (§ 7025, § 7150), §4 (§ 7060 ff.), §7 (service-provider contract)         | Regulation text not fetched; only the CPPA announcement of the 2025 package was read                                                     | CPPA, current consolidated regulations                                                                            |
| U-13 | CJEU C-413/23 P, EDPS v SRB (4.9.2025), relative approach to personal data                         | §12 OQ-03; LEG-013; R-12                                                                                                  | Cited from knowledge                                                                                                                     | CURIA text                                                                                                        |
| U-14 | HGB § 257, AO § 147 (DE), BAO § 132 (AT), OR Art. 958f (CH) (statutory retention)                  | §12 OQ-04; LEG-003; R-06 (`activityRecords: "keep"`)                                                                      | Cited from knowledge                                                                                                                     | Official portals of each jurisdiction                                                                             |
| U-15 | EU Cyber Resilience Act, Reg. (EU) 2024/2847 (dates 11.9.2026, 11.12.2027; "commercial activity")  | §3, §12 OQ-07; Q-L-04                                                                                                     | Cited from knowledge                                                                                                                     | EUR-Lex; Commission guidance on open-source stewards                                                              |
| U-16 | Product Liability Directive (EU) 2024/2853 (software; FOSS outside commercial activity; 9.12.2026) | §3, §12 OQ-07; Q-L-04                                                                                                     | Cited from knowledge                                                                                                                     | EUR-Lex; national transposition status                                                                            |
| U-17 | "Digital Omnibus" proposal, COM(2025) 837/838 (Council mandate 21.10.2026)                         | §2, §11 RISK-09, §12 OQ-06                                                                                                | Status from secondary sources; a proposal, not law                                                                                       | EP Legislative Observatory; Council register                                                                      |
| U-18 | EDPB Guidelines 07/2020 (controller and processor)                                                 | `.coordination/v0.1.5/10-legal-assessment.md` §2.1                                                                        | Cited from knowledge                                                                                                                     | EDPB website, current version                                                                                     |

**Effect on the project.** Neither veto of the legal role rests on an
unverified source: both rest on repository evidence and on GDPR articles
from EUR-Lex (register §2). The user-facing guides mark every unverified
citation with `[u]` and tell readers to check it.

---

## 2. Open legal questions

The IDs are stable. Q-L-xx come from the first legal assessment
(`.coordination/v0.1.5/10-legal-assessment.md` §8), OQ-xx from the
register (§12), LQ-xx are added here. Where the project has decided a
question, the decision is a product decision taken without counsel; the
legal question behind it stays open for counsel.

| ID     | Question                                                                                                                                                                                                                     | Project position so far                                                                                                                   | Status                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Q-L-01 | When a contact is erased, what must happen to activity records (meetings, calls) that also link to a company or deal?                                                                                                        | Delete if the contact is the only link; otherwise redact title and description and remove the link. A "keep" option exists (register §15) | Implemented (IMP-05); open for counsel |
| Q-L-02 | Must a data-subject export include the content of stored webhook payloads (older copies of the data)?                                                                                                                        | Yes, in substance; recipients listed by URL origin only (register §15, §24.2)                                                             | Implemented (IMP-06); open             |
| Q-L-03 | Does Austrian § 1 DSG protect legal persons, so that company records need secrecy protection beyond the GDPR?                                                                                                                | One-paragraph note in the privacy guide; no technical measure (LEG-016)                                                                   | Open; counsel                          |
| Q-L-04 | Is the library supplied "in the course of a commercial activity" (CRA, PLD)?                                                                                                                                                 | Depends on facts only the maintainer knows (= OQ-07)                                                                                      | Open; counsel and maintainer           |
| Q-L-05 | Must an erasure be distinguishable from an ordinary delete for recipients?                                                                                                                                                   | Optional `reason: "erasure"` on `contact.deleted` (D-100 Q-03 D)                                                                          | Implemented (IMP-04); open             |
| Q-L-06 | Default retention for stored webhook events and delivery records                                                                                                                                                             | Recommended 30 days delivered, at most 90 days failed; documentation values, not defaults; nothing pruned automatically (D-100 Q-03 B)    | Decided; open                          |
| Q-L-07 | Should export and erasure be reachable over HTTP or only from server code?                                                                                                                                                   | Server-only in 0.1.5                                                                                                                      | Implemented; open                      |
| OQ-01  | Does GosieDigital offer support, hosting or a managed service that touches deployers' data?                                                                                                                                  | Assumed no (assumption A-01)                                                                                                              | Maintainer fact needed                 |
| OQ-02  | Is cancelling undelivered events on erasure acceptable given Art. 19 GDPR (recipients must be informed)?                                                                                                                     | Yes, because `contact.deleted` (ids only) still reaches subscribed recipients                                                             | Implemented; counsel (light)           |
| OQ-03  | Are pseudonymous ids (contact ids, Better Auth user ids) left in records and events personal data after the person is erased or the account deleted?                                                                         | Treated as personal data where the deployer can re-identify; residue documented                                                           | Open; counsel                          |
| OQ-04  | How do statutory retention duties (U-14) interact with erasure of activity records?                                                                                                                                          | `activityRecords: "keep"` offered as a deployer choice; documented as a retention exception, not an erasure                               | Open; counsel                          |
| OQ-05  | Should the library ship a first-class consent model?                                                                                                                                                                         | Not in 0.1.5 (D-100 Q-03 C); backlog BL-06                                                                                                | Product decision                       |
| OQ-06  | Will the Digital Omnibus change definitions relevant to a CRM?                                                                                                                                                               | Monitor                                                                                                                                   | Monitor                                |
| OQ-07  | CRA / PLD applicability to the maintainer (= Q-L-04)                                                                                                                                                                         | See Q-L-04                                                                                                                                | Open; counsel                          |
| OQ-08  | Verification of the sources in section 1.2                                                                                                                                                                                   | Marked `[u]`                                                                                                                              | Open; counsel or legal research        |
| LQ-01  | Is the "check-to-send window" (a request that already passed its last check is sent once after an erasure commits) acceptable under Art. 17?                                                                                 | Documented; the outcome is discarded and never retried (ADR 0038 decision 2)                                                              | Open; counsel                          |
| LQ-02  | Is listing recipients by URL origin (scheme, host, port), webhook id and description sufficient under Art. 15(1)(c) GDPR, given that the path is omitted because it may contain a credential?                                | Accepted by the project (register §24.2); the deployer names the recipient organization                                                   | Open; counsel                          |
| LQ-03  | Delivery rows (which receiver got which event) are kept after erasure as the record of recipients. Is keeping them justified (Art. 5(2), 19), and for how long?                                                              | Kept; removed by pruning or by deleting the webhook                                                                                       | Open; counsel                          |
| LQ-04  | Erasure time grows with the stored events of the customer scope (measured 145 s on MySQL in one unfavourable run). Does that create an Art. 12(3) or § 1798.105 timing risk that the documentation must address differently? | Documented: run as a background job, prune on a schedule, create the index first; no duration promised                                    | Open; counsel                          |
| LQ-05  | Is the RR-34 residual edge (section 4.6) acceptable with documentation only?                                                                                                                                                 | Accepted with documentation (register §38.4)                                                                                              | Open; counsel                          |
| LQ-06  | Restriction (Art. 18) and erasure: the guide says a restricted contact may still be erased and that erasure is not blocked by the recipe. Is that statement correct as written?                                              | Wording in register §27.3                                                                                                                 | Open; counsel                          |
| LQ-07  | Is the consent recipe (custom attributes plus timeline entries) presented with enough caveats about Art. 7(1) evidence?                                                                                                      | The guide says an attribute is not on its own evidence of consent (IMP-17)                                                                | Open; counsel                          |
| LQ-08  | When a deployer runs one database for many customers (scopes), is the documented scope purge (deleting one customer's data) adequate for Art. 28(3)(g)?                                                                      | Documented procedure; all writes must stop during the purge (register §29, §29.1)                                                         | Open; counsel                          |
| LQ-09  | Is a webhook receiver typically a processor, an independent controller, or (CCPA) a service provider or third party? Is the guide's "decide it per receiver" adequate?                                                       | Left to the deployer; the guide lists the consequences                                                                                    | Open; counsel                          |

---

## 3. Mapping to requirements, implementations and functions

### 3.1 Release requirements (register §9)

The "Implemented by" column follows `.coordination/v0.1.5/80-requirement-traceability.md` [V: repository file]. Entries after a semicolon are later additions recorded in the register (IMP-19: §35.4–§35.5; IMP-20: §38.4, D-141). The mapping says which work item addresses a requirement. It does not say that the requirement is legally sufficient.

| Req  | Short title                                                      | Priority | Implemented by                         | Main functions and files                                                                                                |
| ---- | ---------------------------------------------------------------- | -------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| R-01 | Erase stored webhook payloads on delete and erase; never re-send | Must     | IMP-02, IMP-03, IMP-05; IMP-20 (D-141) | `crmDeleteContact`, `crmEraseContact`, outbox, dispatcher, `crmRetryWebhookDelivery`; `src/modules/webhooks/erasure.ts` |
| R-02 | Documentation of what erasure removes and leaves                 | Must     | IMP-08, IMP-13                         | `docs/guides/erasure.md`                                                                                                |
| R-03 | No compliance claims                                             | Must     | IMP-01, IMP-13; IMP-19 guard           | `tests/unit/claims-guard.test.ts`                                                                                       |
| R-04 | Published data inventory                                         | Should   | IMP-10                                 | `docs/legal/data-inventory.md`                                                                                          |
| R-05 | Data-subject export                                              | Should   | IMP-06                                 | `crmExportContactData`                                                                                                  |
| R-06 | Activity-record erasure, with "keep" option                      | Should   | IMP-05                                 | `crmEraseContact` (`activityRecords`)                                                                                   |
| R-07 | Retention documentation                                          | Should   | IMP-07, IMP-08                         | `crmPruneWebhookEvents`; `docs/guides/retention.md`                                                                     |
| R-08 | Scope purge procedure                                            | Should   | IMP-11                                 | `docs/guides/scope-purge.md`                                                                                            |
| R-09 | Webhook recipients and transfers                                 | Should   | IMP-08                                 | `docs/architecture/webhooks.md`; `docs/guides/privacy.md` §7                                                            |
| R-10 | No egress other than webhooks (T-EGRESS)                         | Should   | IMP-01                                 | `tests/unit/egress-guard.test.ts`; `src/modules/webhooks/transport.ts`                                                  |
| R-11 | Restriction, marketing and special-category recipes              | Could    | IMP-09, IMP-12                         | `docs/guides/privacy.md` §2, §5                                                                                         |
| R-12 | User-id residue and scrub recipe                                 | Could    | IMP-12                                 | `docs/guides/privacy.md` §10                                                                                            |
| R-13 | Integrator privacy guide                                         | Must     | IMP-09                                 | `docs/guides/privacy.md`                                                                                                |
| R-14 | Ids-only `contact.deleted` recorded with the erasure             | Must     | IMP-02, IMP-04                         | `contact.deleted { contactId, scopeId, reason? }`                                                                       |
| R-15 | Security split, no field values in errors or logs                | Should   | IMP-08                                 | `docs/architecture/security.md`                                                                                         |
| R-16 | Fields referencing Better Auth users                             | Should   | IMP-08, IMP-12                         | `docs/architecture/security.md` user-reference table                                                                    |
| R-17 | Issue templates warn against real personal data                  | Could    | IMP-12                                 | `.github/ISSUE_TEMPLATE/*`, `SECURITY.md`                                                                               |

### 3.2 Sources and questions mapped to requirements and functions

| Source or question                   | Requirements           | Functions and features affected                                                                                        |
| ------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| U-01, U-02 (BDSG, § 26)              | R-13, R-16             | privacy guide §1; operator (employee) ids in owner/actor fields                                                        |
| U-03 (TDDDG § 25)                    | none (not triggered)   | none: the library sets no cookies and reads nothing from devices                                                       |
| U-04, U-06, U-10 (marketing rules)   | R-11                   | privacy guide §5 recipes (`email_marketing_consent`, `marketing_objection`, `mayEmailMarketing`)                       |
| U-05 (UWG-DE § 5)                    | R-03                   | release text; claims guard                                                                                             |
| U-07, Q-L-03 (§ 1 DSG legal persons) | R-13                   | company records (`crmCompany`); privacy guide note                                                                     |
| U-08, U-09 (DSG-CH, DSV)             | R-05, R-07, R-13, R-15 | `crmExportContactData` (Art. 25, 28), retention, privacy guide §3                                                      |
| U-11, U-12 (CCPA, CCPA regs)         | R-05, R-13, R-14       | `crmExportContactData` (§ 1798.110), `crmEraseContact` and `contact.deleted` (§ 1798.105(c)), privacy guide §3, §4, §7 |
| U-13, OQ-03 (pseudonymous ids)       | R-12, R-14, R-16       | ids kept in `contact.deleted`, erasure markers, delivery rows, timeline entries                                        |
| U-14, OQ-04 (statutory retention)    | R-06                   | `crmEraseContact` `activityRecords: "keep"`                                                                            |
| U-15, U-16, Q-L-04 (CRA, PLD)        | none in v0.1.5         | maintainer obligations (vulnerability handling, `SECURITY.md`)                                                         |
| Q-L-01                               | R-06                   | `crmEraseContact` activity-record handling                                                                             |
| Q-L-02, LQ-02                        | R-05                   | `crmExportContactData` (stored events, erased events, recipients)                                                      |
| Q-L-05, OQ-02                        | R-01, R-14             | `contact.deleted`, `reason: "erasure"`, cancelled deliveries                                                           |
| Q-L-06, LQ-03                        | R-07                   | `crmPruneWebhookEvents` (`olderThanSeconds`, `failedOlderThanSeconds`), delivery rows                                  |
| Q-L-07                               | R-05, R-06             | server-only status of `crmExportContactData`, `crmEraseContact`                                                        |
| LQ-01                                | R-01                   | dispatcher, check-to-send window                                                                                       |
| LQ-04                                | R-01, R-05, R-07       | erasure and export scan of the outbox; outbox index; pruning                                                           |
| LQ-05 (RR-34)                        | R-01, R-14             | `crmDeleteContact` / `crmEraseContact` in best-effort mode; `afterDelete` hooks; in-process handlers                   |
| LQ-06, LQ-07                         | R-11                   | privacy guide restriction and consent recipes                                                                          |
| LQ-08                                | R-08                   | scope purge guide                                                                                                      |
| LQ-09                                | R-09                   | webhooks; privacy guide §7                                                                                             |

---

## 4. Technical context

Facts in this section are **[V]**, from the repository at the release
candidate `5f1773d`, and for section 4.8 at `75adf81`, unless stated. File paths are given so they can be
checked.

### 4.1 What the product is

- An npm library, MIT licence, that adds CRM functions (contacts,
  companies, deals, notes, activities, tags, segments, custom fields,
  webhooks) to an application built with Better Auth (`package.json`).
- It runs inside the deployer's own server and stores data in the
  deployer's own database through Better Auth's database adapters
  (`docs/adr/0004-database-agnostic.md`). The maintainer runs no service
  and receives no data.
- It makes no network calls of its own except webhook delivery to URLs
  the deployer's users configure (`src/modules/webhooks/transport.ts`). A
  test enforces this (`tests/unit/egress-guard.test.ts`, T-EGRESS). There
  is no telemetry, cookie, IP-address or user-agent capture (register §1).
- Data is separated per **scope** (`scopeId`), typically one per customer
  organization of the deployer. **MySQL caveat [V: auditor findings; not
reproduced by this role]:** with MySQL's default collation, scope ids
  that differ only in case or accents can compare as equal (AUD-015-D25),
  and without strict mode, scope ids longer than 191 characters are cut
  to 191 (AUD-015-D26). In both cases, rows of one scope can be reached
  under another scope's id. See section 4.8 and RR-33.

### 4.2 Personal data it stores

See [`data-inventory.md`](data-inventory.md) for every field. In short:
contact names, e-mail, phone, job title and description; free text in
notes, activity records, descriptions and custom fields; ids of the
deployer's own users (owners, authors, actors); and **copies of contact
data in stored webhook events** (the "outbox").

### 4.3 The webhook outbox

- When something happens (a contact is created or changed, a note is
  written), the library stores an event in a table (`crmOutbox`) and
  later delivers it to each subscribed webhook URL. Each attempt is a row
  in `crmWebhookDelivery`.
- Events about contacts carry the **full contact record**. `*.deleted`
  events carry ids only (`src/core/events.ts`).
- Stored events stay until the deployer's code calls
  `crmPruneWebhookEvents`. **Nothing is pruned automatically.** Failed
  deliveries stay indefinitely unless pruning includes them
  (`docs/guides/retention.md`).

### 4.4 Delete versus erase

| Function                | Reachable via              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crmDeleteContact`      | HTTP route and server code | Deletes the contact and its dependent rows (notes about it, tag assignments, its timeline entries, custom attribute values) and its deal links; the deals stay. Replaces the in-scope stored events (see below the table) by a marker `{ "erased": true, "subject": { "type": "contact", "id": … } }` and cancels its undelivered deliveries. Keeps activity records' text (detaches them). Records `contact.deleted` (ids only). **Not a complete erasure on its own** (ADR 0038 decision 1) |
| `crmEraseContact`       | Server code only           | Everything `crmDeleteContact` does, plus activity records (`"erase"` by default: delete or redact; `"keep"` as a retention exception). Can be repeated for an already-deleted contact to finish the erasure. Records `contact.deleted` with `reason: "erasure"`. It does not reach receivers, backups, logs, Better Auth's own tables, or free text naming the person outside the records linked to them (ADR 0038 decisions 3, 5)                                                            |
| `crmExportContactData`  | Server code only           | Read-only JSON of what the CRM holds about one contact, including stored events about it and their recipients (URL origin only). Raw material for an access or portability request; marks itself incomplete above `maxRecords` per section (default 10,000)                                                                                                                                                                                                                                   |
| `crmPruneWebhookEvents` | Server code only           | Deletes old stored events and delivery rows; must be called repeatedly while `hasMore` is true                                                                                                                                                                                                                                                                                                                                                                                                |

**In-scope events** (`docs/guides/erasure.md`, "matches the legal register
§16.6 exactly"): the contact's own events (`contact.created`, `contact.updated`,
`contact.linked`, `contact.unlinked`), and five note and activity events
of notes, activity records and timeline entries about the contact:
`note.created`, `note.updated`, `activity.created`, `activity.updated` and
`activity.tracked`. The matching `*.deleted` events carry ids only and are
kept. **Kept as stored:** ids-only events (`contact.deleted`,
`deal.contactLinked`, `tag.assigned`, `lifecycle.stageChanged`,
`*.deleted`, …), events about companies and deals, and `segment.*` events,
even if their content names the person, for example a segment filter with
the person's e-mail address or a deal description. The match is structural
(the contact id in the payload), not a text search. The guide tells
deployers to find and edit such data themselves [V].

Server-only means: no HTTP route, no client method, and the library's own
authorization policy is not consulted. The deployer must put its own
authentication, authorization and identity verification in front
(`docs/guides/privacy.md` §4).

### 4.5 Erasure takes precedence over delivery

After a contact is deleted or erased, its undelivered events are not sent,
and a manual retry is refused (`409 WEBHOOK_EVENT_ERASED`). A receiver may
therefore get `contact.deleted` without the contact's earlier events. One
narrow window remains: a delivery attempt that has already passed its last
check when the erasure commits still sends its request once. Its outcome
is discarded and it is never retried (ADR 0038 decision 2; LQ-01).

Receivers only learn of a deletion if their webhook subscribes to
`contact.deleted` (or to all events). The library logs a warning when a
webhook is created, when its events are updated, or when it is re-enabled,
if its subscription lacks `contact.deleted`
(`src/modules/webhooks/service.ts`, `warnIfErasureNotSubscribed`). It
does not warn per delivery and does not change the subscription (D-100
Q-04).

### 4.6 Outbox modes, and the RR-34 edge

The deployer chooses one of two modes:

- **`"transactional"`** (recommended): the delete and the erasure of
  stored events happen in one database transaction. Either both happen or
  neither does.
- **`"best-effort"`**: works on any adapter. It is required where the
  adapter has no real transactions, and a deployer can also choose it
  where transactions exist (`docs/architecture/webhooks.md`). Stored
  events are erased before the transaction and again after it (the
  "final pass"). If
  something fails, data can remain until the call is repeated; the call
  reports the failure (`500 CONTACT_ERASURE_FAILED`) and never reports
  success after a partial erasure of the CRM's own data.

**The RR-34 edge** (register §38). In best-effort mode, a failure can
happen after the contact row is already gone: in the final pass after
commit (on any adapter, including those with transactions), or, on an
adapter without transactions, in any step after the delete
(`docs/guides/erasure.md`). Since IMP-20 (D-141), the library then still runs the
deployer's `afterDelete` hooks and in-process `contact.deleted` handlers
once before reporting the 500, so the deployer's own downstream cleanup
gets its signal. **One edge remains:** if storing the `contact.deleted`
event itself fails, the hooks run but the in-process handler does not,
because there is no event to hand it. A repeated call finishes the CRM's
erasure but never runs hooks or handlers again. The documentation tells
deployers to check their downstream cleanup after every 500 and to do
that cleanup in an `afterDelete` hook (erasure guide §7; LQ-05).

### 4.7 Cost of erasure and export

Erasure and export read every stored event of the customer scope, so
their time grows with what the deployer keeps. Measured once on MySQL
with an unfavourable data shape and without the new index: 145 seconds
(`docs/guides/upgrading.md`, "What was measured"). The docs promise no
duration, advise running these calls as background jobs and pruning on a
schedule, and recommend creating the new outbox index first (D-100 Q-05;
LQ-04).

### 4.8 Scope ids on MySQL, and the scope purge recipe (AUD-015-D25, D26, D-163)

**The underlying behaviour [V: auditor findings and project tests; not
reproduced by this role].** With MySQL's default collation, scope ids that
differ only in case or accents (`tenant-a`, `Tenant-A`) compare as equal in
the database. This has been so since 0.1.0. The CRM's own reads re-check
the scope exactly and refuse a foreign row. Its uniqueness checks,
per-scope limits, webhook statistics and the per-scope prune
(`crmPruneWebhookEvents({ scopeId })`, unchanged since 0.1.4) compare only
in the database. The prune can therefore also delete another scope's old
finished, failed or canceled outbox and delivery rows. Without MySQL strict
mode, scope ids longer than 191 characters are cut to 191, and their rows
become readable by the scope whose id equals those 191 characters (D26).

**What 0.1.5 does [V: files at `75adf81`].** The release text explains all
of this. It advises keeping such scope ids distinct, or making the
`scopeId` columns compare exactly, and keeping strict mode on
(`docs/guides/upgrading.md`, `docs/guides/retention.md`, the changeset).
It does not claim that scopes are kept apart on MySQL. The scope purge
recipe (`docs/guides/scope-purge.md`), which earlier drafts wrote with a
database-only filter (D25), now:

- compares every scope id and record id exactly;
- reads everything it will delete before its first delete;
- deletes by id only;
- stops if it meets a row of another scope. Its error says that nothing was
  deleted or returned, and that earlier runs or other code may already have
  affected another customer.

Its final check reads without the database filter. It returns ids only.
The guide states the limits as what the tests show, per database, and
excludes Better Auth's memory adapter. On MySQL with the default collation,
the recipe refuses to purge such a scope until the columns compare exactly.
The recipe was never published in an earlier version.

**Remaining [I].** Fixing the CRM's own paths that compare only in the
database is planned for v0.1.6 (RR-33). Until then, on MySQL, these effects
depend on how the deployer chooses scope ids. The project's assessment is
in register §40 and §41.

---

## 5. Roles

All of this section is **[I] interpretation** unless marked. It follows
register §3 and the first assessment's §2.

| Party                                                  | Likely role                                                                                                                                                                                                                                                                                                      | Library's part                                                                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Maintainer** (GosieDigital, package publisher)       | Neither controller nor processor of deployers' CRM data: it determines no purposes and processes nothing on their behalf (GDPR Art. 4(7), 4(8); DSG-CH Art. 5 lit. j/k [U-08]). Not a CCPA business, service provider or contractor for that data [U-11]. Controller of its own incidental data (issues, e-mail) | Design choices only (GDPR Recital 78 encourages producers; Art. 25 binds controllers). Claims guard, issue-template warnings (R-03, R-17) |
| **Deployer** (organization running the library)        | Controller for its CRM data (GDPR Art. 4(7)); CCPA business only above the thresholds (1.1 [V], other conditions U-11)                                                                                                                                                                                           | Uses export, erasure, retention and the guides to meet its own duties                                                                     |
| **Deployer as SaaS provider** (one scope per customer) | Typically processor for each customer (GDPR Art. 28; DSG-CH Art. 9 [U-08]); CCPA service provider                                                                                                                                                                                                                | Scope isolation; scope purge procedure (R-08, LQ-08)                                                                                      |
| **Operators** (the deployer's staff using the CRM)     | Data subjects for their own user ids in owner, author and actor fields; employee-data rules may apply (BDSG § 26 [U-01, U-02])                                                                                                                                                                                   | R-16 documents every field referencing a user and what happens when the user is deleted                                                   |
| **Data subjects** (people in the CRM)                  | Hold the rights of access, rectification, erasure, restriction, objection and portability (GDPR Art. 15–21; DSG-CH Art. 25, 28, 32 [U-08]; CCPA rights [U-11])                                                                                                                                                   | The library provides calls and recipes; the deployer verifies identity and answers                                                        |
| **Webhook receivers**                                  | Recipients (GDPR Art. 4(9)); processor or independent controller depending on the arrangement; under CCPA possibly a "third party" unless contracted as service provider [U-11, U-12]                                                                                                                            | `contact.deleted` signal; export lists them; guide §7 asks the deployer to decide per receiver (LQ-09)                                    |

**When the maintainer could become a processor or service provider
(RR-24).** If GosieDigital offered hosting, a managed service, or support
with access to a deployer's production data, it would process data on the
deployer's behalf. It would then likely need a processing agreement (GDPR
Art. 28) and CCPA service-provider terms. Assumption A-01 is that it
offers none of these today; this is a maintainer fact (OQ-01) and must be
re-assessed before any such offering. The same facts bear on whether the
package is supplied "in the course of a commercial activity" (CRA, PLD;
Q-L-04).

---

## 6. Project decisions to date

These are binding project decisions by the maintainer, recorded in
`.coordination/v0.1.5/01-status.md`. They are product decisions, not
legal conclusions.

| Decision                   | Content                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-100 Q-03 A               | The `crmDeleteContact` change (erasing stored events, cancelling undelivered ones) ships as a patch release. The docs must say that pending events may not be delivered, that receivers may get `contact.deleted` without earlier events, and that erasure takes precedence over at-least-once delivery. `crmDeleteContact` is never called complete erasure  |
| D-100 Q-03 B               | 30 days for delivered events, at most 90 days for failed ones, failed age at least the delivered age: recommended documentation values, **not** defaults. The docs state prominently that nothing is pruned automatically                                                                                                                                     |
| D-100 Q-03 C               | No first-class consent storage in 0.1.5 (no table, API or entity). Recipes keep legal basis, marketing consent, communication preferences and evidence of consent apart, and do not present custom attributes as complete evidence of consent. First-class consent goes to the backlog (BL-06)                                                                |
| D-100 Q-03 D               | Optional `reason: "erasure"` on `contact.deleted`, set only by `crmEraseContact`. No separate `contact.erased` event. A plain delete never claims complete erasure                                                                                                                                                                                            |
| D-100 Q-04                 | Keep the warning log for webhooks that receive contact data without subscribing to `contact.deleted`; add a warning when such a webhook is re-enabled. No personal data, URLs or secrets in the warning. Never add the subscription automatically and never reject a request. Upgrade notes tell operators to review old subscriptions by hand. Advisory only |
| D-100 Q-05 (amended D-104) | Add the outbox index `crmOutbox (scopeId, createdAt)`; keep the single-column index. The release text gives a migration path for Better Auth 1.6 and 1.7                                                                                                                                                                                                      |
| ADR 0038                   | The contact erasure contract, status Accepted: delete versus erase, erasure precedence and the check-to-send window, `reason` semantics, the index, limitations, and deployer responsibilities ([`docs/adr/0038-contact-erasure-contract.md`](../adr/0038-contact-erasure-contract.md))                                                                       |
| D-141                      | For the RR-34 failure (section 4.6) the maintainer chose a code fix (IMP-20): hooks and handlers still run before the 500 on adapters without transactions; the remaining edge is documented                                                                                                                                                                  |
| D-100 (release)            | Release authorization is a draft pull request only. Merge, tag, npm publication and announcement are **not** authorized                                                                                                                                                                                                                                       |

---

## 7. Remaining uncertainties and risks

From `.coordination/v0.1.5/40-risk-register.md` and register §11.
Likelihood and impact are the project's own estimates **[I]**.

| ID                     | Risk                                                                                                                                                                                                                                                                      | Treatment so far                                                                                                                                                 | What counsel could add                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| RR-21                  | Legal citations not verified against official text (section 1.2)                                                                                                                                                                                                          | Marked `[u]`; no veto depends on them                                                                                                                            | Verify or correct (section 0, point 1)                                                                                           |
| RR-22                  | EU-US Data Privacy Framework invalidated on appeal (C-703/25 P)                                                                                                                                                                                                           | Guide tells deployers to re-check the transfer basis                                                                                                             | Advise on fallback wording (SCCs)                                                                                                |
| RR-23                  | Digital Omnibus changes GDPR definitions                                                                                                                                                                                                                                  | Monitor                                                                                                                                                          | Flag if adoption is imminent                                                                                                     |
| RR-24                  | Maintainer offers hosting or support and becomes processor or service provider                                                                                                                                                                                            | Not applicable now (A-01)                                                                                                                                        | Conditions under which it would apply (section 8.1, G-6)                                                                         |
| RR-25                  | CRA or PLD obligations for the maintainer                                                                                                                                                                                                                                 | Open                                                                                                                                                             | Answer Q-L-04                                                                                                                    |
| RR-20, RR-32           | Erasure and export time grows with retained events, and more with many small groups of identical timestamps                                                                                                                                                               | Documented; index; no duration promised                                                                                                                          | LQ-04                                                                                                                            |
| RR-30                  | Receivers not subscribed to `contact.deleted` never learn of an erasure                                                                                                                                                                                                   | Warning log; docs say the deployer must inform them (Art. 19)                                                                                                    | Adequacy of the documented split                                                                                                 |
| RR-34                  | Best-effort edge: hooks run, in-process handler does not, when recording `contact.deleted` fails                                                                                                                                                                          | IMP-20; documented                                                                                                                                               | LQ-05                                                                                                                            |
| RISK-02                | Activity-record text survives `crmDeleteContact`                                                                                                                                                                                                                          | `crmEraseContact` handles it; documented                                                                                                                         | Q-L-01, OQ-04                                                                                                                    |
| RISK-03                | Deployers read the docs as a compliance assurance                                                                                                                                                                                                                         | Claims guard (R-03); disclaimers                                                                                                                                 | Review of the disclaimers' wording                                                                                               |
| RISK-04                | Webhook receivers outside the EEA or Switzerland without a transfer basis                                                                                                                                                                                                 | Guide §7                                                                                                                                                         | LQ-09                                                                                                                            |
| RISK-06                | Special-category data in free text or custom fields                                                                                                                                                                                                                       | Warnings in the guide (R-11)                                                                                                                                     | Adequacy of the warnings                                                                                                         |
| RISK-07                | Better Auth user ids remain in timeline entries after the user is deleted                                                                                                                                                                                                 | Scrub recipe (R-12), limited to exact matches                                                                                                                    | OQ-03                                                                                                                            |
| RR-09                  | Stored events, failed deliveries and timeline entries are kept until the deployer prunes them; nothing is pruned automatically                                                                                                                                            | `failedOlderThanSeconds`; retention guide; deployer schedules pruning                                                                                            | Whether documented pruning without automatic pruning is adequate for storage limitation (Art. 5(1)(e)); LQ-04                    |
| RR-26                  | No threat model, external security review or penetration test                                                                                                                                                                                                             | Backlog                                                                                                                                                          | Whether the lack of a threat model or external review matters for deployer guidance (Art. 25, 32) or under the CRA (X-1, Q-L-04) |
| RR-33                  | MySQL: long scope ids (`varchar(191)`); extended by AUD-015-D25 (collation) and D26 (truncation without strict mode)                                                                                                                                                      | Open; see the next row and section 4.8                                                                                                                           | Section 8.1, G-11                                                                                                                |
| AUD-015-D25/D26, D-163 | MySQL treats scope ids differing only in case or accents as equal, and without strict mode cuts long ids: uniqueness checks, limits, stats and the per-scope prune can reach another scope; the earlier draft purge recipe could delete or return another customer's data | Recipe fixed (exact checks, stop before delete); release text explains the behaviour and gives advice; CRM paths re-checked in v0.1.6 (RR-33); register §40, §41 | Section 8.1, G-10 and G-11                                                                                                       |
| LQ-01                  | The check-to-send window                                                                                                                                                                                                                                                  | Documented; never retried                                                                                                                                        | Section 8.1, G-3                                                                                                                 |

---

## 8. Specific questions for counsel

Each question names the IDs it relates to. Interpretations quoted in a
question are **[I]** and are put to counsel to confirm or correct.

### 8.1 GDPR (EU) 2016/679

- **G-1.** Is our role analysis correct: the maintainer, publishing a
  library that runs on deployers' infrastructure, is neither controller
  nor processor of deployers' CRM data? (Section 5; U-18.)
- **G-2.** Does replacing a stored event by
  `{ erased: true, subject: { type: "contact", id } }`, keeping only the
  contact id and the delivery rows, meet Art. 17(1) for that copy, given
  that the deployer may still be able to link the id to the person
  elsewhere? (OQ-03, U-13, LQ-03.)
- **G-3.** Is the check-to-send window (section 4.5) compatible with
  Art. 17 and Art. 32, given that it is documented and never retried?
  (LQ-01.)
- **G-4.** Does an ids-only `contact.deleted`, sent only to subscribed
  receivers, help a controller meet Art. 19 adequately, given that the
  docs leave informing all other recipients to the controller? Is the
  optional `reason: "erasure"` field a sensible help, or could it mislead
  receivers? (Q-L-05, OQ-02, RR-30.)
- **G-5.** Is listing recipients in an export by URL origin, webhook id
  and description (path omitted, because it may contain a credential)
  sufficient for Art. 15(1)(c) when combined with the deployer naming the
  recipient organization? (Q-L-02, LQ-02.)
- **G-6.** Under which concrete facts (paid support, hosted demo, managed
  offering, access to production data for debugging) would the maintainer
  become a processor? (RR-24, OQ-01.)
- **G-7.** Is the RR-34 residual edge acceptable with documentation only?
  (LQ-05.)
- **G-8.** Is the restriction recipe's statement correct that erasure of
  a restricted contact is not blocked, with the guidance that Art.
  18(1)(b) or (c) restrictions should not be erased unless the person asks
  or the restriction ends? (LQ-06.)
- **G-9.** Do the consent recipes and their caveats avoid suggesting that
  a mutable attribute is Art. 7(1) evidence of consent? (LQ-07.)
- **G-10.** For a deployer acting as processor for many customers in one
  database, is the documented scope purge adequate for Art. 28(3)(g)?
  (LQ-08.)
- **G-11.** A deployer acting as processor for several customers runs a
  published deletion recipe at one customer's request. Because of a defect
  in the recipe, the run also deletes, or hands to that customer, personal
  data of another customer. Is this a personal data breach that the
  deployer must report to the other controller under Art. 33(2)? Does the
  library's documentation of the recipe create any exposure for the
  maintainer, for example under the new Product Liability Directive (U-16)?
  Is the planned wording (register §40.4, R-40-M2 and R-40-S1) appropriate?

### 8.2 BDSG (Germany)

- **B-1.** Please confirm the current consolidated text ("Stand") of the
  BDSG sections we cite (§ 1(4), § 26, § 34, § 35, § 38). (U-01.)
- **B-2.** After C-34/21, does § 26 still govern the processing of
  operators' (employees') ids in CRM fields, or does GDPR Art. 6 apply
  directly? (U-02, R-16.)
- **B-3.** Does § 35 BDSG (restriction instead of erasure where erasure
  is disproportionate) have any relevance to a database-backed CRM, as
  our reading says it does not? (U-01.)
- **B-4.** Please confirm the current title and § 25 of the TDDDG, and
  that a server-side library that sets no cookies and reads nothing from
  devices does not trigger it. (U-03.)
- **B-5.** Please check UWG § 7 as cited in the marketing recipe, and
  whether UWG § 5 is relevant to a free library's documentation at all.
  (U-04, U-05.)
- **B-6.** Do HGB § 257 and AO § 147 make a "keep" option for activity
  records necessary, and is calling "keep" a retention exception (not an
  erasure) correct? (U-14, OQ-04.)

### 8.3 Austrian DSG

- **A-1.** Does § 1 DSG protect legal persons after 2018, so that company
  records in the CRM need protection beyond the GDPR? Is a one-paragraph
  note in the guide adequate? (U-07, Q-L-03, LEG-016.)
- **A-2.** Please confirm TKG 2021 § 174 as cited in the marketing recipe
  and § 165 as "not triggered by the library". (U-06.)
- **A-3.** Does BAO § 132 bear on the "keep" option for activity records?
  (U-14.)

### 8.4 Swiss FADP / revDSG and DSV

- **S-1.** Please confirm the current consolidated text of the revDSG
  (SR 235.1) articles we cite, and of DSV (SR 235.11) Art. 1–6, 16–19 and
  24. (U-08, U-09.)
- **S-2.** Does a JSON export from `crmExportContactData` meet Art. 28's
  "gängiges elektronisches Format", and does Art. 25 require anything the
  export lacks (for example, recipient categories)? (Q-L-02, LQ-02.)
- **S-3.** Is Art. 32(4) (notifying third parties of corrections or
  erasure) correctly read as comparable to GDPR Art. 19 for our
  `contact.deleted` design? (Section 7 of the first assessment, marked
  unverified there.)
- **S-4.** Please confirm UWG (SR 241) Art. 3 Abs. 1 lit. o as cited in
  the marketing recipe. (U-10.)
- **S-5.** Does OR Art. 958f bear on the "keep" option? (U-14.)

### 8.5 CCPA / CPRA

- **C-1.** Please confirm the statute sections we cite beyond the
  thresholds page, above all § 1798.100(b), § 1798.105(c)(1),
  § 1798.110(a)(5), § 1798.130(a)(3)(B)(iii) and the definitions in
  § 1798.140. (U-11.)
- **C-2.** Please confirm 11 CCR § 7022–7025, § 7050–7051, § 7060 ff.,
  § 7101 and § 7150 as cited, in their current version. (U-12.)
- **C-3.** Is the maintainer correctly outside "business", "service
  provider" and "contractor" for deployers' data? (Section 5.)
- **C-4.** When a deployer that is a CCPA business sends contact data to
  a webhook receiver, under what conditions is that a "sale" or "sharing"
  rather than disclosure to a service provider, and is the guide's advice
  ("a receiver acting for you needs a service-provider or contractor
  contract") adequate? (LQ-09, U-11, U-12.)
- **C-5.** Does the `contact.deleted` signal help a business meet
  § 1798.105(c)(1) (notifying service providers, contractors and third
  parties), given the subscription limits? (Q-L-05, RR-30.)
- **C-6.** Does the guide's statement "an opt-out of sale or sharing is
  not consent, and the CRM does not store it" correctly describe the
  position? (D-100 Q-03 C.)

### 8.6 Cross-cutting

- **X-1.** Is the library supplied "in the course of a commercial
  activity" under the CRA and the new PLD, given facts the maintainer
  will provide? What follows if it is? (Q-L-04, OQ-07, U-15, U-16, RR-25.)
- **X-2.** Do the disclaimers ("not legal advice", "using these features
  does not by itself make a deployment compliant") adequately limit
  reliance by deployers? (RISK-03, R-03.)
