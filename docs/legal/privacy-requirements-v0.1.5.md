# Privacy & data protection requirements: v0.1.5

| Item           | Value                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------- |
| Target release | `@gosiedigital/better-auth-crm` **0.1.5**                                                           |
| Baseline       | **0.1.4**: verified at commit `2533f41` (`package.json` `"version": "0.1.4"`, tag commit `c21fad8`) |
| Research date  | **2026-12-05**                                                                                      |
| Author role    | Legal research & privacy requirements (agent). **This is not legal advice.**                        |
| Status         | Draft for engineering and owner review. Items marked **counsel** need qualified lawyers.            |

> **Scope and nature of this document.** It maps privacy law to testable
> requirements for a software _library_. It does not state that the library,
> or any deployment of it, complies with any law. Compliance is a property of
> a deployment (who processes which data, why, where, and under which
> contracts), and the library maintainer does not control deployments.

---

## 0. Executive summary

1. **The maintainer is, on the repository evidence, neither controller nor
   processor of CRM data.** better-auth-crm is an npm package that runs inside
   the integrator's Better Auth server and writes to the integrator's database.
   It makes no outbound network calls of its own: the only egress is webhook
   delivery to URLs the deployer configures (`src/modules/webhooks/transport.ts`).
   There is no telemetry, cookie, IP-address or user-agent capture in `src/`.
   The GDPR, BDSG[u], Austrian DSG, Swiss DSG and CCPA therefore bind
   **deployers**, not the package as such (§1).
2. **Why the library still has legal requirements.** A deployer can only meet
   its obligations if the tool lets it: erase, export, correct, restrict,
   retain for limited periods and secure data. GDPR Art. 25(1) binds the
   controller, and Recital 78 expressly asks _producers_ to take data
   protection into account. Those requirements are classified below as
   **"deployer-mandatory → product enablement"**: legally mandatory for the
   deployer, a product decision for the maintainer. They are not presented as
   the maintainer's own legal duties.
3. **Two material erasure gaps exist in 0.1.4** (repository evidence, §5):
   - **G-1** `crmDeleteContact` keeps `crmActivityRecord` rows; their `title`
     and `description` free text can identify the deleted person (documented in
     `docs/architecture/security.md` §5, not fixed).
   - **G-2** `crmDeleteContact` does **not** remove webhook outbox rows. The
     `contact.created`, `contact.updated`, `contact.linked` and
     `contact.unlinked` payloads contain the full contact record (name, email,
     phone, job title, description). They stay until `crmPruneWebhookEvents`
     is called. `failed` rows stay indefinitely unless `includeFailed: true`,
     and nothing prunes automatically (`docs/architecture/webhooks.md` ›
     Limitations). This gap is **not documented** anywhere today.
4. **One active veto (VETO-LEG-001)** against releasing 0.1.5 with G-2
   undocumented and without a supported erasure path (including re-sending
   by manual retry, AUD-015-P01), and against any "GDPR-compliant" or
   similar claim. **One conditional veto (VETO-LEG-002)**, armed but not
   triggered, against telemetry or any new outbound transmission (§10).
   The supplementary assessment is reconciled in §14; open questions are
   answered in §15.
5. **Lifting the veto needs code, not only documentation.** No law requires
   a particular feature of a library, but no existing call can remove the
   payload of a pending or retrying outbox event (AUD-015-P08), so a deployer
   has no way to complete an erasure. The minimum for 0.1.5 is therefore a
   server-side erasure path for outbox payloads (R-01) plus documentation
   (R-02) and the claims guard (R-03). Everything else is listed by priority,
   with best practice kept separate.

---

## 1. Evidence base (repository, baseline 0.1.4)

| Fact                                                                                                                                                                                                            | Evidence                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Distributed as a library, MIT, no hosted service                                                                                                                                                                | `package.json` (`files: dist…`, `license: MIT`), `docs/adr/0002-headless.md`, `0006-standalone-package.md`                                 |
| Data lives in the integrator's database through Better Auth adapters                                                                                                                                            | `docs/adr/0004-database-agnostic.md`, `docs/architecture/data-model.md`                                                                    |
| No telemetry, cookies, IP or user-agent capture                                                                                                                                                                 | `grep` over `src/` for `fetch(`, `http(s).request`, `document.cookie`, `ipAddress`, `userAgent`: only webhook transport and SSRF IP checks |
| Contact PII fields: `firstName`, `lastName`, `email`, `phone`, `jobTitle`, `description`                                                                                                                        | `src/modules/contacts/schema.ts`                                                                                                           |
| Free-text fields that may hold PII: notes `content`, activity record `title`/`description`, deal/company `description`, tracked activity `properties` (JSON ≤ 16 KiB), custom attribute values, segment filters | `src/modules/*/schema.ts`, `docs/architecture/security.md` §4                                                                              |
| Link to authentication identity: `crmContact.linkedUserId`; operator ids `ownerUserId`, `actorUserId`, `authorUserId`, `createdByUserId`                                                                        | `docs/architecture/data-model.md`                                                                                                          |
| User deletion clears references (`set null`) but keeps CRM records                                                                                                                                              | `src/core/user-cleanup.ts`                                                                                                                 |
| Timeline `properties` keep Better Auth user ids after user deletion                                                                                                                                             | `docs/roadmap/0.1.2-quality-plan.md` H-4; `src/core/activity-log.ts`                                                                       |
| Contact delete: timeline entries, notes, tag links, deal links, attribute values cascade; **activity records kept**                                                                                             | `src/modules/contacts/service.ts` `deleteContact`; `docs/architecture/activities.md` › Limits                                              |
| Contact delete does **not** touch `crmOutbox` / `crmWebhookDelivery`                                                                                                                                            | `deleteContact` writes only `contact.deleted { contactId, scopeId }`; no outbox delete in `applyCrmDeleteActions` path                     |
| Outbox payload carries full records                                                                                                                                                                             | `src/core/events.ts` (`contact.created: { contact }`, `contact.updated: { contact, changes }`)                                             |
| Pruning: explicit, server-only, default age 30 days, max 10 years; failed rows kept unless `includeFailed`                                                                                                      | `src/modules/webhooks/maintenance.ts`, `validation.ts:21,102`                                                                              |
| Webhook secrets encrypted (AES-256-GCM), SSRF guards, signed requests, response bodies never read                                                                                                               | `src/modules/webhooks/{signing,network,transport}.ts`, `schema.ts`                                                                         |
| Secure-by-default authorization, scope isolation, no existence oracle                                                                                                                                           | `docs/adr/0011`, `0018`; `docs/architecture/security.md` §§1–9                                                                             |
| No consent / communication-preference / suppression model; no email sending                                                                                                                                     | Absence in `src/modules/*` and `docs/adr/0009-mvp-scope.md`                                                                                |
| No data-subject export endpoint; data reachable via list/get/query/timeline endpoints                                                                                                                           | Endpoint inventory (72 endpoints, `src/modules/*/endpoints.ts`)                                                                            |

No release plan for 0.1.5 exists in the repository (`docs/roadmap` has none).
This document therefore proposes the privacy content of 0.1.5.

---

## 2. Sources (primary, as researched 2026-12-05)

| Key        | Instrument                                                                                           | Official source                                                                                 | Version / status researched                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GDPR       | Regulation (EU) 2016/679                                                                             | https://eur-lex.europa.eu/eli/reg/2016/679/oj (CELEX 32016R0679)                                | OJ L 119, 4.5.2016. EUR-Lex shows "current consolidated version 04/05/2016"; corrigenda not checked in full.                    |
| OMNIBUS    | "Digital Omnibus" proposal amending GDPR / ePrivacy rules (COM(2025) 837/838)                        | EP Legislative Observatory (to verify)                                                          | **Proposal only.** Secondary sources: Council mandate 21 Oct 2026; no EP plenary position. Not applicable law on research date. |
| BDSG       | Bundesdatenschutzgesetz 2018                                                                         | https://www.gesetze-im-internet.de/bdsg_2018/                                                   | In force. "Stand" line **not retrieved** (TOC page only): verify before relying on any amended section.                         |
| TDDDG      | Telekommunikation-Digitale-Dienste-Datenschutz-Gesetz (formerly TTDSG), § 25                         | https://www.gesetze-im-internet.de/ttdsg/                                                       | **Not verified**: portal returned HTTP 503 twice on the research date. Title and § 25 from prior knowledge; re-verify.          |
| UWG-DE     | Gesetz gegen den unlauteren Wettbewerb, § 7                                                          | https://www.gesetze-im-internet.de/uwg_2004/__7.html                                            | Not fetched; re-verify.                                                                                                         |
| UWG-DE § 5 | Gesetz gegen den unlauteren Wettbewerb, § 5 (misleading commercial practices)                        | https://www.gesetze-im-internet.de/uwg_2004/__5.html                                            | Not fetched; **unverified**. Cited only in VETO-LEG-001 item 4 as supporting context for the claims ban.                        |
| DSG-AT     | Datenschutzgesetz (AT), BGBl. I Nr. 165/1999                                                         | https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10001597      | "Fassung vom 05.12.2026"; latest amendment listed **BGBl. I Nr. 50/2025**.                                                      |
| TKG-AT     | Telekommunikationsgesetz 2021, §§ 165 (terminal-equipment access), 174 (unsolicited communications)  | https://www.ris.bka.gv.at (Gesetzesnummer 20011678)                                             | Not fetched; re-verify.                                                                                                         |
| DSG-CH     | Bundesgesetz über den Datenschutz (SR 235.1), in force 1 Sep 2023                                    | https://www.fedlex.admin.ch/eli/cc/2022/491/de                                                  | Page requires JavaScript; "Stand am" **not retrieved**. Re-verify.                                                              |
| DSV-CH     | Datenschutzverordnung (SR 235.11)                                                                    | https://www.fedlex.admin.ch/eli/cc/2022/568/de                                                  | Not fetched; re-verify.                                                                                                         |
| UWG-CH     | UWG (SR 241), Art. 3 Abs. 1 lit. o (mass advertising)                                                | https://www.fedlex.admin.ch/eli/cc/1988/223_223_223/de                                          | Not fetched; re-verify.                                                                                                         |
| CCPA       | Cal. Civ. Code §§ 1798.100–1798.199.100 (as amended by CPRA)                                         | https://leginfo.legislature.ca.gov (Civil Code, Title 1.81.5)                                   | Statute text **not fetched** from leginfo; sections other than those on the CPPA thresholds page are `[u]`.                     |
| CCPA-CPI   | CPPA "Updated Monetary Thresholds in CCPA"                                                           | https://www.cppa.ca.gov/regulations/cpi_adjustment.html                                         | **Effective 1/1/2025**: business revenue threshold **$26,625,000**; admin fines $2,663 / $7,988. No 2027 adjustment published.  |
| CCPA-REGS  | Cal. Code Regs. tit. 11, §§ 7000 ff.; 2025 amendments (cybersecurity audits, risk assessments, ADMT) | https://www.cppa.ca.gov/regulations/ ; https://www.cppa.ca.gov/announcements/2025/20250923.html | OAL approved 23 Sep 2025; effective 1 Jan 2026; ADMT from 1 Jan 2027; audit certifications phased from 1 Apr 2028.              |
| DPF        | Commission Implementing Decision (EU) 2023/1795 (EU-US DPF)                                          | https://eur-lex.europa.eu/eli/dec_impl/2023/1795/oj                                             | Upheld by General Court, T-553/23 (3 Sep 2025); **appeal pending, C-703/25 P** (OJ C/2025/6610).                                |

**Marker `[u]`.** In every section other than this table, a citation
followed by `[u]` refers to an instrument (or a California Civil Code
section) whose text was **not** retrieved from an official source on the
research date. Treat it as unverified until checked (OQ-08). The CCPA
sections confirmed through the CPPA thresholds page (§ 1798.140(d)(1)(A),
§ 1798.150(a)(1)(A), § 1798.155(a), § 1798.199.90(a), § 1798.199.25) carry no
marker. Court decisions other than T-553/23 and C-703/25 P (for example
C-34/21, C-413/23 P) were cited from knowledge and are unverified as well.
Neither veto depends on a `[u]` citation for its trigger: both rest
on repository evidence and on GDPR articles from EUR-Lex.

**Verification status update (2026-12-06).** A second retrieval attempt
for TDDDG, BDSG Stand, TKG-AT and the Fedlex texts did not complete (tool
limit). They remain **unverified**. The supplementary assessment verified,
through secondary Swiss commentary (onlinekommentar.ch, BJ FAQ), that
DSG-CH Art. 25(7) sets a 30-day access deadline "in der Regel" and Art. 28
gives a portability right in "einem gängigen elektronischen Format". These
are consistent with this document and are cited as secondary-verified.

Secondary sources used only to locate primary sources or for status of
pending procedures: law-firm and policy summaries of the Digital Omnibus and
Latombe appeal (see chat log of this research). They are not relied on for
any obligation.

---

## 3. Legal Applicability Matrix

Who is bound: **M** = maintainer (GosieDigital, as package publisher);
**D** = deployer (organization that runs better-auth-crm); **D-P** = a deployer
that offers a CRM to its own customers (SaaS), acting as processor for them.

| Framework                 | Material scope trigger                                                                                                                                                                                                                                                                                | Territorial trigger                                                                                                      | Binds M via the library?                                                                                                                                          | Binds D?                                                                                                                                                                                                                                                          | Assessment                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **GDPR**                  | Art. 2(1): automated processing of personal data. Contact name/email/phone are personal data (Art. 4(1)). B2B contacts are included. Household exemption Art. 2(2)(c) rarely fits a CRM.                                                                                                              | Art. 3(1) establishment in EU; Art. 3(2)(a) offering goods/services to, or (b) monitoring behavior of, people in the EU. | **No** on current evidence: M does not determine purposes/means (Art. 4(7)) nor process on behalf (Art. 4(8)). Recital 78 is an encouragement, not an obligation. | **Yes** when Art. 3 is met. Highly likely for EU-established deployers.                                                                                                                                                                                           | Applicable to D; M indirectly (fitness). |
| **BDSG[u]**               | § 1: public bodies; private bodies processing by automated means.                                                                                                                                                                                                                                     | § 1(4): controller/processor processing in Germany, or with a German establishment, or within GDPR Art. 3 scope.         | No.                                                                                                                                                               | Yes for German deployers. Relevant: § 26 (employee data; its validity under GDPR Art. 88 is doubtful after CJEU C-34/21, relevant only if operators' own data is processed), § 35 (erasure restriction), § 38 (DPO threshold: ≥ 20 persons regularly processing). | Conditional on D's location.             |
| **TDDDG[u] § 25**         | Storing or reading information on terminal equipment.                                                                                                                                                                                                                                                 | Services offered in Germany.                                                                                             | No: the library sets no cookies and reads nothing on devices.                                                                                                     | Only if D's own front end or tracking does. **Not triggered by the library.**                                                                                                                                                                                     | Not applicable to library functions.     |
| **UWG-DE[u] § 7**         | Advertising by email/phone.                                                                                                                                                                                                                                                                           | Market impact in Germany.                                                                                                | No: library sends no messages.                                                                                                                                    | Yes if D uses CRM data for marketing outreach.                                                                                                                                                                                                                    | Conditional (communications).            |
| **DSG-AT**                | § 1 constitutional right; supplements GDPR (e.g. § 4, § 9, § 12–13 image processing, data secrecy § 6).                                                                                                                                                                                               | Processing in Austria / Austrian establishment.                                                                          | No.                                                                                                                                                               | Yes for Austrian deployers. § 6 data secrecy (employees' confidentiality undertaking) is organizational.                                                                                                                                                          | Conditional on D's location.             |
| **TKG-AT[u] §§ 165, 174** | Terminal-equipment access; unsolicited electronic communications.                                                                                                                                                                                                                                     | Austria.                                                                                                                 | No.                                                                                                                                                               | Only for D's own cookies / marketing.                                                                                                                                                                                                                             | Conditional (communications).            |
| **DSG-CH[u]**             | Art. 2: private persons and federal bodies processing data of **natural persons** (legal persons no longer protected).                                                                                                                                                                                | Art. 3: effects in Switzerland (effects doctrine), even if processing abroad.                                            | No.                                                                                                                                                               | Yes if processing has effects in CH (e.g. Swiss contacts). Art. 14 representative if foreign controller processes on a large scale regularly.                                                                                                                     | Conditional; effects doctrine is broad.  |
| **CCPA/CPRA**             | "Business" (§ 1798.140(d)[u]): for-profit, does business in CA, and **(A) revenue > $26,625,000**, or (B) buys/sells/shares PI of ≥ 100,000 consumers/households, or (C) ≥ 50 % revenue from selling/sharing PI. "Consumer" = CA resident, **including B2B contacts and employees** since 1 Jan 2023. | Doing business in California.                                                                                            | **No**: M is not a "business" through the library, and a publisher of software is not a "service provider" unless it processes PI on a business's behalf.         | Only if D meets a threshold. Many small deployers will **not** be "businesses".                                                                                                                                                                                   | Conditional; threshold-dependent.        |

**Uncertainties recorded:** whether M becomes processor/service provider if it
ever offers hosting, support access to production data, or a managed service
(**out of scope for 0.1.5; re-assess before any such offering**). Whether the
EU Cyber Resilience Act (Reg. (EU) 2024/2847) or the revised Product Liability
Directive (EU) 2024/2853 apply to M depends on whether the package is supplied
"in the course of a commercial activity": **not a privacy-law question, listed
as OQ-07**.

---

## 4. Legal Requirements Matrix

Classification codes:

- **MAN-D**: mandatory for the deployer when the framework applies → the
  library must _enable_ it (product requirement derived from law).
- **COND**: depends on specific circumstances (stated).
- **BP**: recommended best practice; not a legal obligation.
- **PROD**: voluntary product decision.

Status of 0.1.4 against the requirement: ✅ met · ◐ partly · ✗ not met.

### LEG-001: Transparency support (data inventory)

| Field               | Content                                                                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jurisdiction / law  | EU GDPR Art. 13, 14, 30; CH DSG Art. 19, 12; CA Civ. Code § 1798.100(a)[u], § 1798.110[u], 11 CCR[u] § 7011 (privacy policy)                                                                             |
| Applicability       | MAN-D wherever the framework applies to D. Art. 14 matters most: CRM contacts are often collected from sources other than the person.                                                                    |
| Obligation          | D must tell data subjects which categories are processed, purposes, recipients, retention, sources; keep a record of processing (Art. 30; DSG-CH[u] Art. 12, exemptions in DSV[u] Art. 24).              |
| Data                | All CRM models (§1).                                                                                                                                                                                     |
| Technical (library) | Publish a **machine-checkable data inventory**: every model, every field that can hold personal data, free-text fields, references to `user`, where events copy data (outbox, hooks), default retention. |
| Organizational (D)  | D writes notices and the record of processing activities.                                                                                                                                                |
| Verification        | `docs/legal/data-inventory.md` exists; a unit test compares its field list with the generated schema (like `feature-consistency.test.ts`) so a new field without an inventory entry fails CI.            |
| 0.1.4 status        | ◐ `data-model.md` lists fields but does not flag personal data, egress copies, or retention.                                                                                                             |
| Uncertainty         | None material.                                                                                                                                                                                           |

### LEG-002: Right of access & portability support

| Field               | Content                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Law                 | GDPR Art. 15, 20, 12(3) (one month); DSG-CH[u] Art. 25–26 (30 days, DSV[u] Art. 18), Art. 28 (portability); CCPA § 1798.110[u], § 1798.130(a)(2)[u] (45 days), § 1798.100(d)[u] portable format                                                                                                                                                     |
| Applicability       | MAN-D. Art. 20 portability only for data the subject _provided_, processed on consent or contract (COND). CCPA only if D is a "business".                                                                                                                                                                                                           |
| Obligation          | D must provide a copy of all personal data about the requester, in a commonly used electronic format where required.                                                                                                                                                                                                                                |
| Technical (library) | **Server-only** `crmExportContactData({ contactId })` (or documented recipe) returning one JSON document: the contact, custom attribute values, notes, timeline entries, activity records linked to it, deal links, tag assignments, and outbox payloads still stored that reference the contact. Scope-confined, not exposed over HTTP by default. |
| Organizational (D)  | Identity verification of requester (GDPR Art. 12(6); 11 CCR[u] § 7060 ff.); handling deadlines.                                                                                                                                                                                                                                                     |
| Verification        | Integration test: seed a contact with every related record type → export contains each, and nothing of another contact or scope. Test that the endpoint has no HTTP route.                                                                                                                                                                          |
| 0.1.4 status        | ◐ Data reachable via ~10 list/get calls; no single export; outbox payloads not reachable at all through the API.                                                                                                                                                                                                                                    |
| Uncertainty         | Whether free text in _other_ people's records mentioning the subject must be included: that requires D's search; library cannot decide. Documented, not automated.                                                                                                                                                                                  |

### LEG-003: Erasure

| Field               | Content                                                                                                                                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Law                 | GDPR Art. 17, 19 (notify recipients); BDSG[u] § 35 (restriction instead of erasure where erasure is disproportionate for non-automated storage / statutory retention); DSG-AT § 4 (GDPR supplement), DSG-CH[u] Art. 6(4), 32(2)(c); CCPA § 1798.105[u] incl. (c)(1) "notify service providers/contractors… to delete"  |
| Applicability       | MAN-D.                                                                                                                                                                                                                                                                                                                 |
| Obligation          | Erase without undue delay when a ground applies; inform recipients (Art. 19); CCPA: delete and direct service providers/contractors to delete.                                                                                                                                                                         |
| Data                | Contact, and every copy the CRM itself makes.                                                                                                                                                                                                                                                                          |
| Technical (library) | (a) `crmDeleteContact` must not leave **library-made copies** of the contact's field values: delete or redact outbox rows and deliveries whose payload embeds the contact (G-2). (b) An opt-in erasure mode for activity records linked to the contact (G-1): `crmDeleteContact({ contactId, activityRecords: "delete" | "detach" })`, default `detach`to keep 0.1.x behavior; or a documented server recipe. (c) A`contact.deleted` event already reaches webhook receivers, which supports Art. 19 notification: document that receivers must delete on it. |
| Organizational (D)  | Search of free text elsewhere (notes on other records, deal descriptions); backups; downstream receivers' deletion.                                                                                                                                                                                                    |
| Verification        | Test: create/update/link a contact with webhooks enabled → delete the contact → no `crmOutbox` row's payload contains the contact's email, phone or name, including rows in `pending`, `failed` and `processed`; pending deliveries for those events are canceled, not sent. Test for `activityRecords: "delete"`.     |
| 0.1.4 status        | ✗ for outbox copies (G-2, undocumented). ◐ for activity records (G-1, documented workaround).                                                                                                                                                                                                                          |
| Uncertainty         | Deleting a _pending_ event removes an at-least-once guarantee to receivers; engineering must choose between delete and redaction (replace payload with `{ contactId, erased: true }`). Both satisfy the requirement.                                                                                                   |

### LEG-004: Retention limitation

| Field               | Content                                                                                                                                                                                                                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Law                 | GDPR Art. 5(1)(e), 13(2)(a); DSG-CH[u] Art. 6(4); CCPA § 1798.100(a)(3)[u] (disclose retention, not retain longer than reasonably necessary)                                                                                                                                                                                           |
| Applicability       | MAN-D. Library sets no retention; D must.                                                                                                                                                                                                                                                                                              |
| Technical (library) | Every table that grows without user action must have a **bounded, documented** retention mechanism usable from a scheduled job: webhook outbox/deliveries (exists, manual), timeline `crmActivity` (none: "append-only, no TTL", `lifecycle.md`). Document that **failed** outbox rows are kept forever unless `includeFailed` is set. |
| Organizational (D)  | Define periods per category, schedule jobs, honor statutory retention (e.g. HGB[u] § 257 / AO[u] § 147 in DE; BAO[u] § 132 in AT; OR[u] Art. 958f in CH) for commercial correspondence, which may _require_ keeping some deal/activity records.                                                                                        |
| Verification        | Docs list each table, its growth source and the retention tool; test for any new prune endpoint mirroring webhook prune tests.                                                                                                                                                                                                         |
| 0.1.4 status        | ◐ webhook rows only, manual.                                                                                                                                                                                                                                                                                                           |
| Uncertainty         | Timeline pruning is a **PROD** decision for 0.1.5; the legal requirement is met by documentation that D must delete via record deletion.                                                                                                                                                                                               |

### LEG-005: International transfers

See §8. Library-level requirement: **no egress other than deployer-configured
webhooks** (verify per release), and webhook documentation must state that a
webhook URL is a recipient for which D needs a transfer basis.

| 0.1.4 status | ✅ no own egress; ✗ transfer note missing in webhook docs. |
| ------------ | ---------------------------------------------------------- |

### LEG-006: Rectification

| Law          | GDPR Art. 16; DSG-CH[u] Art. 32(1); CCPA § 1798.106[u]                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Technical    | Update endpoints for every PII field (exist). `contact.updated` already lets receivers learn of corrections. |
| Verification | Existing tests. Document that outbox copies keep _old_ values until pruned (relevant to LEG-003/004).        |
| 0.1.4 status | ✅ (with documentation gap).                                                                                 |

### LEG-007: Restriction & objection

| Law           | GDPR Art. 18, 21 (incl. 21(3) absolute right to object to direct marketing); BDSG[u] § 35(1); DSG-CH[u] Art. 30(2)(b)                                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicability | MAN-D; Art. 21(3) only if D does direct marketing (COND).                                                                                                                                                             |
| Technical     | No restriction flag exists. **Not required in 0.1.5 by law**: D can implement it with custom attributes plus a `before*` hook veto. Document the recipe. A built-in `processingRestricted` flag is **PROD** (future). |
| 0.1.4 status  | ◐ achievable with existing extension points; undocumented.                                                                                                                                                            |

### LEG-008: Data minimization & privacy by default

| Law           | GDPR Art. 5(1)(c), 25(2); DSG-CH[u] Art. 6(2), 7(3) (privacy by default)                                                                                                                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicability | MAN-D (Art. 25 binds controller).                                                                                                                                                                                                                                                             |
| Technical     | Keep: modules disabled unless enabled; optional fields; timeline records field **names** not values; deletion events carry ids only. Do **not** add fields that collect more by default. Webhook payload minimization option (send ids only, receiver fetches) is **BP** for a later release. |
| Verification  | Existing tests that `*.updated` events list field names, never values (`events.test.ts`); add a test that `crm.*` timeline properties never contain contact field values.                                                                                                                     |
| 0.1.4 status  | ✅ by design; webhook full-record payloads are a minimization trade-off to document.                                                                                                                                                                                                          |

### LEG-009: Security of processing

| Law          | GDPR Art. 32; DSG-CH[u] Art. 8 + DSV[u] Art. 1–6; DSG-AT § 6; CCPA § 1798.100(e)[u], § 1798.150 (private right of action for breaches from failure to maintain reasonable security)                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Technical    | Existing: scope isolation, deny-by-default `authorize`, no existence oracle, Zod validation, encrypted webhook secrets, HMAC signing, SSRF guards, rate limiting via Better Auth. **0.1.5 requirement:** no regression; security.md must state that encryption at rest of CRM tables is D's responsibility (the library stores PII in plain columns). |
| Verification | Existing suites: `access.test.ts`, `tenancy.test.ts`, `webhook-security-regressions.test.ts`, `rate-limit.test.ts` stay green.                                                                                                                                                                                                                        |
| 0.1.4 status | ✅ library-side; S-01/S-02/S-05 (threat model, review, pentest) still open: **BP**, not legal mandates.                                                                                                                                                                                                                                               |

### LEG-010: Breach notification support

| Law                | GDPR Art. 33 (72 h), 34; DSG-CH[u] Art. 24 ("as soon as possible"); CCPA § 1798.150; Cal. Civ. Code § 1798.82[u] (breach notice law)                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicability      | MAN-D.                                                                                                                                                                  |
| Technical          | Not a library feature. D needs to know _what data a scope held_ (LEG-001 inventory) and _where copies went_ (webhook delivery log: exists, `crmListWebhookDeliveries`). |
| Organizational (M) | `SECURITY.md` vulnerability disclosure, so D learns of library vulnerabilities in time. Exists.                                                                         |
| 0.1.4 status       | ✅ as far as a library can contribute.                                                                                                                                  |

### LEG-011: Processor terms (when D is itself a processor)

| Law           | GDPR Art. 28; DSG-CH[u] Art. 9; CCPA § 1798.100(d)[u], § 1798.140(ag)[u] (service-provider contract), 11 CCR[u] § 7051                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicability | COND: only for D-P. **Not** applicable to M (no processing).                                                                                                                                                            |
| Technical     | D-P must be able to: delete or return all data of a customer at contract end (Art. 28(3)(g)) → **scope-wide erasure**; assist with data subject rights (28(3)(e)) → LEG-002/003.                                        |
| Requirement   | Document a supported **scope purge** procedure (delete every CRM row of one `scopeId`, including outbox/deliveries/webhooks). A server-only `crmPurgeScope` is **PROD**; the documented procedure is the 0.1.5 minimum. |
| 0.1.4 status  | ✗ no documented procedure; `scopeId` is on every row, so it is feasible.                                                                                                                                                |

### LEG-012: Linking CRM contacts to authentication identities

| Law           | GDPR Art. 5(1)(b) purpose limitation, 6, 13(3)                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Applicability | COND: whenever D uses `crmLinkContactUser`.                                                                                                                                          |
| Analysis      | Linking combines account data with CRM history. It is lawful for many purposes (contract, legitimate interest) but is a new purpose relative to authentication for some deployments. |
| Technical     | Existing privilege separation (`contact:link`) is adequate. Document that linking is a purpose decision for D.                                                                       |
| 0.1.4 status  | ✅ technically; documentation sentence needed.                                                                                                                                       |

### LEG-013: User deletion residue

| Law          | GDPR Art. 17, 5(1)(e)                                                                                                                                                                                                                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Analysis     | After a Better Auth user is deleted, timeline `properties` keep their user id (H-4). On its own an opaque id is pseudonymous data (Art. 4(5)); it identifies the person only with other data D may still hold (Recital 26). Erasure of the user's _own_ account generally requires removing such references once nothing else links them. |
| Requirement  | **COND / BP for 0.1.5**: document the residue and a recipe; a built-in scrub on `user.delete.after` is **PROD** (recommended for 0.2).                                                                                                                                                                                                    |
| 0.1.4 status | ◐ known (H-4), documented only in the roadmap.                                                                                                                                                                                                                                                                                            |

### LEG-014: Communication & tracking (CRM-specific)

| Law           | UWG-DE[u] § 7(2)–(3); TKG-AT[u] § 174; UWG-CH[u] Art. 3(1)(o); ePrivacy Directive 2002/58/EC Art. 13; GDPR Art. 7, 21(3); CAN-SPAM (US federal, out of this brief's scope); CCPA § 1798.120[u], .135 (opt-out of sale/sharing)                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicability | COND: only when D sends marketing or "shares" PI for cross-context behavioral advertising. The library sends no messages and does no tracking. `crmTrackActivity` stores app-defined events server-side; whether D's collection of those events needs consent (TDDDG[u] § 25 / TKG-AT[u] § 165) depends on how D's front end collects them, not on the library.                                             |
| Requirement   | **No mandatory library feature for 0.1.5.** Document: (1) the CRM has no consent/suppression model; (2) a recipe with custom attributes (`marketingConsent`, `consentSource`, `consentAt`) and segments to exclude non-consenting contacts; (3) `crmTrackActivity` `properties` should not contain data collected without a valid basis. A first-class consent & preference model is **PROD** (future, §7). |
| 0.1.4 status  | ✗ documentation absent.                                                                                                                                                                                                                                                                                                                                                                                     |

### LEG-015: Special categories & children

| Law           | GDPR Art. 9, 8; DSG-CH[u] Art. 5(c); CCPA § 1798.121[u] (sensitive PI), § 1798.120(c)[u] (minors < 16)                                                                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicability | COND: free-text fields and custom attributes can hold health, religion, etc.                                                                                                                                                                                                  |
| Requirement   | Document that free text and custom attributes must not be used for special-category data without a valid Art. 9 condition, and that the library provides no field-level protection. **BP:** custom attribute definitions could carry a `sensitive` marker in a later release. |
| 0.1.4 status  | ✗ documentation absent.                                                                                                                                                                                                                                                       |

---

### LEG-016: Company records under Austrian § 1 DSG (adopted from L-12 / Q-L-03)

| Field          | Content                                                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Law            | DSG-AT § 1 (constitutional right to secrecy of personal data, worded for "jedermann")                                                                                                                                                                         |
| Applicability  | COND: deployers subject to Austrian law. **Unverified (K):** the prevailing reading is that § 1 DSG still protects legal persons, because the 2018 amendment that would have limited it to natural persons did not pass; scope and enforcement are contested. |
| Obligation     | Company records (`crmCompany`) may enjoy secrecy protection in Austria even where the GDPR does not apply.                                                                                                                                                    |
| Technical      | None beyond existing access control.                                                                                                                                                                                                                          |
| Organizational | One-paragraph note in the privacy guide (R-13).                                                                                                                                                                                                               |
| Verification   | Doc review.                                                                                                                                                                                                                                                   |
| Uncertainty    | **Counsel**: scope for legal persons after 2018.                                                                                                                                                                                                              |

## 5. Data Protection Obligations (deployer checklist the library documents)

The 0.1.5 docs should contain this list for deployers (MAN-D unless marked).

1. Determine whether GDPR / DSG-CH[u] / CCPA apply to your deployment (§3).
2. Choose and document a legal basis per purpose (GDPR Art. 6): typically
   contract (6(1)(b)) or legitimate interests (6(1)(f), with a balancing test)
   for B2B CRM; consent (6(1)(a)) where marketing law requires it.
3. Inform contacts (Art. 13/14) including when data was obtained from third
   parties; Art. 14(3) deadlines (≤ 1 month, or first communication).
4. Record of processing (Art. 30; DSG-CH[u] Art. 12).
5. DPAs with your hosting and database providers, and with every webhook
   receiver that processes on your behalf (Art. 28).
6. Transfer basis for every webhook URL outside the EEA/CH (§8).
7. Retention schedule and scheduled jobs (LEG-004).
8. Data subject request procedure using LEG-002/003 tools.
9. Security: encryption at rest, backups, access policy (`authorize`), role
   design; restrict `webhook:create`/`webhook:update` to admins.
10. DPIA (Art. 35) **COND**: only if processing is likely high-risk (e.g.
    large-scale profiling, special categories, systematic monitoring). Not
    triggered by an ordinary B2B CRM; counsel to confirm per deployment.
11. CCPA (if a "business"): notice at collection (§ 1798.100(b)[u]), privacy
    policy, "Do Not Sell or Share" link if selling/sharing, honoring opt-out
    preference signals (11 CCR[u] § 7025), service-provider contracts, risk
    assessments from 1 Jan 2026 where 11 CCR[u] § 7150 triggers apply.

---

## 6. Data Subject Rights Requirements (testable)

| ID     | Right                                               | Library requirement for 0.1.5                                                | Test                                                                          | Class            |
| ------ | --------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------- |
| DSR-01 | Access (Art. 15 / DSG-CH[u] 25 / CCPA .110)         | Documented server recipe **or** `crmExportContactData`, complete per LEG-002 | Export completeness test across all related models; cross-scope negative test | MAN-D → enable   |
| DSR-02 | Portability (Art. 20 / DSG-CH[u] 28 / CCPA .100(d)) | Export is JSON (structured, machine-readable)                                | Output parses as JSON and round-trips                                         | COND             |
| DSR-03 | Rectification                                       | Existing update endpoints                                                    | Existing                                                                      | ✅               |
| DSR-04 | Erasure                                             | LEG-003 (a) mandatory for 0.1.5; (b) documented or optional mode             | Outbox no-residue test; activity record mode test                             | MAN-D → enable   |
| DSR-05 | Restriction                                         | Documented recipe (attribute + veto hook)                                    | Type-checked doc example (`docs-examples.test.ts` pattern)                    | MAN-D → document |
| DSR-06 | Objection to marketing                              | Documented recipe (LEG-014)                                                  | Type-checked doc example                                                      | COND             |
| DSR-07 | Recipient notification (Art. 19)                    | `contact.deleted`, `contact.updated` events exist; document receiver duties  | Existing event tests                                                          | ✅ + doc         |
| DSR-08 | CCPA opt-out of sale/sharing, limit sensitive PI    | Out of library scope (no sale/share); document                               | n/a                                                                           | COND             |

---

## 7. Retention, Deletion, Consent & Preference Requirements

### 7.1 Retention and deletion: per table

| Table                       | Personal data                              | Deleted with contact? (0.1.4)  | Retention tool (0.1.4)                                                 | 0.1.5 requirement                                           |
| --------------------------- | ------------------------------------------ | ------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| `crmContact`                | name, email, phone, job, description       | itself                         | delete endpoint                                                        | –                                                           |
| `crmAttributeValue`         | any                                        | ✅ cascade                     | –                                                                      | –                                                           |
| `crmNote` (on contact)      | free text                                  | ✅ cascade                     | –                                                                      | –                                                           |
| `crmNote` (on deal/company) | free text may mention person               | ✗ (different subject)          | –                                                                      | Document (D searches)                                       |
| `crmActivity` (timeline)    | field names, ids, app `properties`         | ✅ cascade                     | none (no TTL)                                                          | Document; pruning is PROD                                   |
| `crmActivityRecord`         | title/description free text                | **✗ kept, link cleared (G-1)** | delete endpoint                                                        | Opt-in delete mode or recipe; docs                          |
| `crmDealContact`, tag links | association                                | ✅ cascade                     | –                                                                      | –                                                           |
| `crmOutbox`                 | **full contact payloads**                  | **✗ kept (G-2)**               | manual prune, default 30 d; failed kept forever unless `includeFailed` | **Erase/redact on contact delete (mandatory to lift veto)** |
| `crmWebhookDelivery`        | ids, status, error text                    | ✗ kept                         | manual prune                                                           | Cancel pending deliveries of erased events                  |
| `crmSegment.filter`         | may contain literal values (e.g. an email) | ✗                              | delete endpoint                                                        | Document                                                    |
| Better Auth `user` refs     | ids                                        | `set null` on user deletion    | –                                                                      | Document H-4 residue (LEG-013)                              |

### 7.2 Consent and preferences

- **Mandatory for the library in 0.1.5:** none. The library neither sends
  communications nor places trackers.
- **Mandatory for deployers who market (COND):** record consent where UWG-DE[u]
  § 7(2) Nr. 2 / TKG-AT[u] § 174(3) / UWG-CH[u] Art. 3(1)(o) require prior consent
  for email advertising, with the existing-customer exception (UWG-DE[u] § 7(3),
  TKG-AT[u] § 174(4), UWG-CH[u] Art. 3(1)(o) second clause) conditions; keep proof of
  consent (GDPR Art. 7(1)); honor withdrawal (Art. 7(3)) and objection
  (Art. 21(3)).
- **Documentation requirement (0.1.5):** a "Consent and communication
  preferences" guide section with the custom-attribute recipe and an
  explicit statement that no built-in suppression list exists.
- **Future (PROD, not 0.1.5):** first-class consent records (purpose, channel,
  source, timestamp, proof reference, withdrawal), suppression enforced by
  segments/queries, CCPA opt-out preference fields. Track separately (§11, F-1).

---

## 8. International Transfer Assessment

| Flow                                   | Controlled by                           | Transfer?                                                         | Basis options                                                                                                                                                                                                                                                                             | Library requirement                                                                                                                     |
| -------------------------------------- | --------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Database hosting                       | D                                       | If DB/host outside EEA (or CH)                                    | GDPR Art. 45 adequacy (incl. EU-US DPF for certified US recipients, Decision 2023/1795, **appeal C-703/25 P pending**); Art. 46 SCCs (Decision 2021/914[u]) + transfer impact assessment; CH: Federal Council adequacy list (DSV[u] Annex 1) incl. Swiss-US DPF, or Swiss-recognized SCCs | None (library is DB-agnostic)                                                                                                           |
| **Webhook delivery** to configured URL | D (tenant admins with `webhook:create`) | If receiver located outside EEA/CH. The payload is personal data. | Same as above; plus Art. 28 DPA if the receiver is D's processor, or a controller-to-controller basis otherwise                                                                                                                                                                           | **Document** that each webhook URL is a recipient requiring a basis; recommend an allowlist of hosts (`webhooks` network policy exists) |
| Maintainer / npm / GitHub              | –                                       | No CRM data flows to M                                            | n/a                                                                                                                                                                                                                                                                                       | Keep: no telemetry. Add a release check that `src/` has no new egress (§9 test T-EGRESS)                                                |

**Risk note.** If the CJEU annuls the EU-US DPF on appeal, transfers that rely
on it need an Art. 46 tool. Deployers should not rely on DPF alone without a
fallback. This is deployer risk; the library needs no change.

---

## 9. 0.1.5 Release Requirements (traceable, testable)

| Req  | Derived from                       | Priority for 0.1.5 | Deliverable                                                                                                                                                                                                                                                                                   | Acceptance test                                                                                                                                                                                                                                                                                                                                              |
| ---- | ---------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-01 | LEG-003, VETO-LEG-001, AUD-015-P01 | **Must**           | Final behavior: §16.2 (supersedes the earlier wording of this cell). In short: on `crmDeleteContact` or `crmEraseContact`, every in-scope outbox payload (§9.2) is replaced by an erasure marker and its pending deliveries are canceled; erased data is never sent again, including by retry | T-ERASE-OUTBOX as specified in `30` §3.6, plus the M-3 tests and the A01 concurrency test (§16.2), on every adapter kind and in both outbox modes. Inverts all three audit tests: round 0 "AUD-015-P01" (`tests/audit/privacy-erasure-evidence.test.ts`); round 1 "AUD-015-P01 (extended)" and "AUD-015-P08" (`tests/audit/privacy-round1-evidence.test.ts`) |
| R-02 | LEG-003, VETO-LEG-001              | **Must**           | Docs: erasure section in `security.md`, `webhooks.md`, guides: what is deleted, what remains (G-1, notes on other subjects, segment filters, H-4), and how to remove it                                                                                                                       | T-DOCS: `docs-examples.test.ts` covers any code in the section                                                                                                                                                                                                                                                                                               |
| R-03 | VETO-LEG-001 (claims)              | **Must**           | No statement in README, docs, package description or changesets that the package "is GDPR/CCPA compliant" or "ensures compliance"; wording: "provides tools that help deployers meet…"                                                                                                        | T-CLAIMS: unit test fails when README, docs, CHANGELOG or `.changeset` match a compliance claim: GDPR, DSGVO, CCPA, DSG, nDSG or FADP followed by "compliant" or "konform", or "certified", "guarantees compliance" (full list §14.3)                                                                                                                        |
| R-04 | LEG-001                            | **Should**         | `docs/legal/data-inventory.md` (fields, free-text, egress copies, retention)                                                                                                                                                                                                                  | T-INVENTORY: schema field list ⊆ inventory                                                                                                                                                                                                                                                                                                                   |
| R-05 | LEG-002                            | **Should**         | Server-only export (or documented recipe)                                                                                                                                                                                                                                                     | T-EXPORT (see DSR-01)                                                                                                                                                                                                                                                                                                                                        |
| R-06 | LEG-003 (G-1)                      | **Should**         | Server-only `crmEraseContact` with `activityRecords: "erase"` or `"keep"` (default `"erase"`, rules §15 Q-L-01); HTTP `crmDeleteContact` unchanged apart from R-01 (AQ-04, §16.1)                                                                                                             | T-ERASE-ACTREC                                                                                                                                                                                                                                                                                                                                               |
| R-07 | LEG-004                            | **Should**         | Retention table in docs; state that failed outbox rows persist indefinitely unless pruned with `includeFailed`                                                                                                                                                                                | Doc review                                                                                                                                                                                                                                                                                                                                                   |
| R-08 | LEG-011                            | **Should**         | Documented scope-purge procedure                                                                                                                                                                                                                                                              | T-PURGE (if implemented) or doc-example test                                                                                                                                                                                                                                                                                                                 |
| R-09 | LEG-005                            | **Should**         | Webhook docs: recipients and transfers paragraph                                                                                                                                                                                                                                              | Doc review                                                                                                                                                                                                                                                                                                                                                   |
| R-10 | LEG-005                            | **Should**         | T-EGRESS: test that only `modules/webhooks/transport.ts` imports `node:http(s)` or calls `fetch`                                                                                                                                                                                              | Unit test                                                                                                                                                                                                                                                                                                                                                    |
| R-11 | LEG-007, 014, 015                  | **Could**          | Guide: restriction, marketing consent, special categories recipes                                                                                                                                                                                                                             | Type-checked examples                                                                                                                                                                                                                                                                                                                                        |
| R-12 | LEG-013                            | **Could**          | Document H-4 residue and scrub recipe                                                                                                                                                                                                                                                         | Doc review                                                                                                                                                                                                                                                                                                                                                   |
| R-13 | LEG-001–015 (L-12)                 | **Must**           | Integrator privacy guide (`docs/guides/privacy.md`): role statement, inventory link, DSR recipes, retention, webhooks as recipients, security split, special-category warning, "not legal advice / no compliance claim" wording (§14.3)                                                       | Doc exists, linked from README and `docs/README.md`; T-CLAIMS passes on it                                                                                                                                                                                                                                                                                   |
| R-14 | LEG-003 / Art. 19 (L-05)           | **Must**           | The contact erasure path records an ids-only event (`contact.deleted`, or a distinguishable variant, §15 Q-L-05) in the same transaction                                                                                                                                                      | Test: event recorded with the erasure; payload holds ids, scope and optional reason only                                                                                                                                                                                                                                                                     |
| R-15 | LEG-009 (L-10)                     | **Should**         | Security doc states the library/deployer split: plaintext CRM columns, encryption at rest, TLS, Better Auth `secret` handling, backups, access to server-only endpoints                                                                                                                       | Doc review; new export/erasure code adds tests that errors and logs carry no field values                                                                                                                                                                                                                                                                    |
| R-16 | LEG-002, LEG-013 (L-13)            | **Should**         | Document every field that references a Better Auth user and its delete behavior; operators are data subjects too                                                                                                                                                                              | Doc review                                                                                                                                                                                                                                                                                                                                                   |
| R-17 | Maintainer's own processing (L-15) | **Could** (BP)     | Issue templates and `SECURITY.md` warn against pasting real personal data                                                                                                                                                                                                                     | Templates contain the warning                                                                                                                                                                                                                                                                                                                                |

Engineering chooses _how_ (delete vs. redact; endpoint vs. recipe). This
document fixes only the observable behavior.

### 9.1 T-CLAIMS specification (AUD-015-D02)

**Files scanned:** `README.md`, `CHANGELOG.md`, `.changeset/*.md`,
`docs/**/*.md`, and the `description` and `keywords` of `package.json`.
`.coordination/` and `tests/` are not shipped and not scanned.

**Forbidden patterns** (case-insensitive; written as code because `|` breaks
tables):

```text
\b(GDPR|DSGVO|CCPA|CPRA|BDSG|DSG|nDSG|revDSG|FADP)[- ]?(compliant|compliance|konform|konformität)\b
\bcompli(ant|ance) with (the )?(GDPR|DSGVO|CCPA|CPRA|BDSG|DSG|nDSG|FADP|data protection|privacy)
\b(ensures?|guarantees?|makes? you|achieves?) (full |legal )?compli(ant|ance)\b
\b(privacy[- ])?certified\b
\bfully eras(e|es|ed|ure)\b
```

Phrases that need judgment rather than a pattern ("anonymises" for an
operation that does not anonymise; "maintainer is a processor"; "offers a
DPA") are a release-review checklist item, not part of the test.

**Allowlist** (the only places allowed to quote the phrases):

1. Every file under `docs/legal/`, because the register quotes the
   prohibited statements to define them.
2. In any other scanned file, only text between the markers
   `<!-- claims-allowlist:start -->` and `<!-- claims-allowlist:end -->`. The
   R-13 privacy guide uses this for its "What this library does not claim"
   section. A marker pair must not span more than one section.

**Acceptance (fixtures):** positive fixtures fail the test: "GDPR compliant",
"compliant with the GDPR", "GDPR compliance", "ensures compliance",
"privacy-certified", "fully erases". Negative fixtures pass: the same
phrases inside an allowlist marker pair, a file under `docs/legal/`, and
ordinary text such as "helps you meet GDPR obligations" or "TLS
certificate".

### 9.2 R-01 scope, states and best-effort mode (AUD-015-D03, legal part)

These are the legal boundaries for R-01. DX defines the mechanism; this role
confirms the final wording in WP-06.

**Payloads in scope** (must be deleted or redacted when the contact is
erased):

- `contact.created`, `contact.updated`, `contact.linked`,
  `contact.unlinked` of the contact, including embedded custom attribute
  values.
- `note.created`, `note.updated` of notes whose subject is the contact (the
  note content is about the person).
- `activity.created`, `activity.updated` of activity records linked to the
  contact, and `activity.tracked` of timeline entries of the contact
  (free text and `properties`). This applies even if the activity record
  itself is kept under a retention exception (§15 Q-L-01): the outbox copy
  serves no retention purpose.

**Out of scope, to be stated in R-02:** events that refer to the contact
only by opaque id together with non-personal CRM data: `deal.contactLinked`,
`deal.contactUnlinked`, `tag.assigned`, `tag.unassigned` (tags are labels,
not a place for personal data, `security.md` §5), and `contact.deleted`
itself, which must keep the id to notify recipients (§14.2 point 2). A
deal-contact `role` is not part of these payloads. `lifecycle.stageChanged`
(ids and configured stage names) is out of scope as well (AQ-03, §16.1).

**States covered:** every outbox state (pending, including P-15 held events
and events queued but not yet fanned out; processed; failed) and every
delivery state (pending, retrying with a later `nextAttemptAt`, leased,
failed, succeeded, canceled).

**In-flight attempts and at-least-once delivery:**

- No send of erased data may **start** after the erasure has completed,
  except an attempt that passed its final pre-send check before completion
  (AQ-02, §16.1).
- A request already on the wire when the erasure completes is outside the
  CRM's control. That is acceptable, like any earlier delivery; recipients
  learn of the erasure from the erasure event (R-14).
- That attempt must not be retried with the erased data, whatever its
  result.
- Where erasure and at-least-once delivery conflict, **erasure wins**. The
  documented delivery guarantee must say so.

**Best-effort mode** (`webhooks.outbox: "best-effort"`, no transaction):
"same transaction" cannot apply. Required instead:

1. The erasure call reports success only when no stored payload in scope
   still holds the data and no later send can include it.
2. On a partial failure it reports failure, never success, so the deployer
   knows the erasure is incomplete.
3. Repeating the call completes the erasure (idempotent).
4. T-ERASE-OUTBOX runs in both modes.

---

## 10. Legal veto

### VETO-LEG-001: Undisclosed retention of erased contacts' data in the webhook outbox

1. **Veto ID:** VETO-LEG-001
2. **Affected functionality:** `crmDeleteContact` together with the webhook
   outbox (`crmOutbox`, `crmWebhookDelivery`), modules `contacts` + `webhooks`;
   and any compliance claim in release materials.
3. **Jurisdiction:** EU/EEA (GDPR), DE (BDSG[u]), AT (DSG), CH (DSG), California
   (CCPA): wherever these apply to a deployer.
4. **Legal source:** GDPR Art. 17(1), 5(1)(e), 25(1); DSG-CH[u] Art. 6(4),
   32(2)(c); CCPA Cal. Civ. Code § 1798.105(c)(1)[u]. For claims: GDPR has no
   "compliant product" status outside Art. 42 certification; misleading
   compliance claims risk unfair-commercial-practice liability (Directive
   2005/29/EC Art. 6; UWG-DE[u] § 5) and FTC Act[u] § 5 / Cal. Bus. & Prof. Code[u]
   § 17500 in the US.
5. **Applicability:** applies to every deployer with webhooks enabled that is
   subject to any of these frameworks. Evidence: §1 (`deleteContact` writes no
   outbox delete; payloads embed the full contact; failed rows persist
   indefinitely; nothing prunes automatically).
6. **Risk:** a deployer that honors an erasure request with the library's
   documented erasure call (`security.md` §5: "Deleting CRM PII is an explicit
   `crmDeleteContact`") keeps the person's name, email and phone in outbox
   rows, possibly for years, and may still _deliver_ them to receivers after
   erasure (pending/retrying events). The deployer would believe erasure is
   complete. The current documentation is therefore materially incomplete.
7. **Required corrective action:** R-01 **and** R-02 **and** R-03.
   Documentation alone cannot lift this veto: no existing call removes the
   payload of a pending or retrying event (AUD-015-P08; disabling the whole
   webhook is a workaround, not an erasure procedure). The only accepted
   reduced scope is a **new server-only erasure call** for outbox payloads
   (separate from `crmDeleteContact`) that meets the R-01 behavior, with R-02
   naming it as a required step of every contact erasure.
8. **Conditions for lifting:** (a) T-ERASE-OUTBOX passes on all CI adapter
   kinds and in both outbox modes, whether through `crmDeleteContact` or
   through the separate erasure call; (b) T-CLAIMS passes as specified in
   §9.1; (c) the 0.1.5 changeset describes the erasure behavior accurately;
   (d) this role has reviewed the final R-01 wording for `best-effort` mode
   (§9.2, WP-06).

**Extensions adopted on 2026-12-06 (WP-01c):**

- **Retry (AUD-015-P01).** A manual `crmRetryWebhookDelivery` re-sends erased
  data. This is within the veto's scope; R-01 now covers it.
- **Anything labeled "erasure" (supplementary V-1).** Any 0.1.5 operation or
  document that calls itself erasure, or "delete personal data", must meet
  LEG-003 in full: no copies in outbox or deliveries, and activity-record free
  text handled per §15 Q-L-01. Otherwise it must carry a prominent caveat.
  `crmDeleteContact` may keep its documented G-1 caveat.
- **Claims (supplementary V-2)** are part of this veto through R-03.

G-1 (activity records) is already documented with a workable procedure, so
on its own it is a risk (RISK-02), not a veto.

### VETO-LEG-002: Telemetry or any new outbound transmission (conditional, armed)

1. **Veto ID:** VETO-LEG-002 (the supplementary assessment's V-3).
2. **Affected functionality:** any code change in 0.1.5 or later.
3. **Jurisdiction:** EU/EEA, DE, AT, CH, California.
4. **Legal source:** GDPR Art. 5(1)(a), 5(1)(c), 25(2), 44; DSG-CH[u] Art. 6(2),
   16; CCPA Cal. Civ. Code § 1798.140(ad)[u], (ah) (sale, sharing), § 1798.120[u].
5. **Applicability:** **not triggered.** The baseline has no egress except
   deployer-configured webhooks (§1). The veto triggers if a change adds
   telemetry, error reporting, update checks or any other transmission of
   data off the deployer's infrastructure without explicit opt-in and
   documentation.
6. **Risk:** an undisclosed flow would make the maintainer a recipient and
   possibly a controller, could amount to a "sale" or "sharing" under the
   CCPA, and would void the role analysis in §3 on which every deployer
   relies.
7. **Required corrective action:** remove the flow, or make it opt-in,
   documented, free of personal data, and re-run §3.
8. **Conditions for lifting:** standing safeguard; it remains armed while
   T-EGRESS (R-10) passes. A triggered instance lifts when the flow is
   removed, or when Legal approves its opt-in design and documentation.

Recorded as a **conditional legal veto**, because it is specific and
evidence-based: it protects the factual basis (F-02, F-03) of the whole
applicability matrix.

---

## 11. Legal Risk Register

| ID      | Risk                                                                                   | Likelihood | Impact | Owner        | Treatment                               |
| ------- | -------------------------------------------------------------------------------------- | ---------- | ------ | ------------ | --------------------------------------- |
| RISK-01 | Outbox keeps erased contacts' PII (G-2)                                                | High       | High   | Eng + Legal  | VETO-LEG-001 / R-01, R-02               |
| RISK-02 | Activity record free text survives contact deletion (G-1)                              | High       | Medium | Eng          | Documented; R-06                        |
| RISK-03 | Deployers misread library docs as compliance assurance                                 | Medium     | High   | Docs         | R-03 claim guard; §0 disclaimer in docs |
| RISK-04 | Webhook receivers outside EEA/CH without transfer basis                                | Medium     | High   | Deployer     | R-09 documentation                      |
| RISK-05 | Unbounded growth of timeline and failed outbox rows (retention)                        | High       | Medium | Eng/Deployer | R-07; timeline pruning as future PROD   |
| RISK-06 | Special-category data in free text / custom attributes                                 | Medium     | High   | Deployer     | R-11 guidance; BP `sensitive` marker    |
| RISK-07 | User-deletion residue in timeline properties (H-4)                                     | Medium     | Low    | Eng          | R-12                                    |
| RISK-08 | DPF invalidated on appeal (C-703/25 P)                                                 | Low–Medium | Medium | Deployer     | Documented fallback (SCCs)              |
| RISK-09 | Digital Omnibus changes GDPR definitions (e.g. personal data, Art. 9 scope) before 0.2 | Low (2026) | Medium | Legal        | Monitor; re-assess when adopted         |
| RISK-10 | Maintainer later offers hosting/support access → becomes processor/service provider    | n/a now    | High   | Owner        | Re-run §3 before any service offering   |
| RISK-11 | CRA / PLD obligations for maintainer if supply is "commercial"                         | Unknown    | Medium | Owner        | OQ-07, counsel                          |

---

## 12. Open Legal Questions (for counsel where marked)

| ID    | Question                                                                                                                                                                                                                                                   | Why it matters                                                            | Counsel?      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------- |
| OQ-01 | Does GosieDigital provide any support, hosting or managed service that touches deployers' production data?                                                                                                                                                 | Would make M a processor / service provider.                              | Owner first   |
| OQ-02 | Redaction vs deletion of pending outbox events on erasure: is losing delivery to receivers acceptable given Art. 19 (recipients must be informed)? `contact.deleted` still reaches them.                                                                   | Shapes R-01 design.                                                       | Yes (light)   |
| OQ-03 | Are pseudonymous Better Auth user ids in timeline properties personal data for typical deployers after account deletion (CJEU C-413/23 P _EDPS v SRB_, 4 Sep 2025, relative approach)?                                                                     | Scope of LEG-013.                                                         | Yes           |
| OQ-04 | Statutory retention (HGB[u] § 257, AO[u] § 147, BAO[u] § 132, OR[u] Art. 958f) vs erasure of activity records documenting business correspondence.                                                                                                         | Default of R-06 must not push deployers to delete records they must keep. | Yes           |
| OQ-05 | Should the library ship a first-class consent model before any email/marketing feature is added?                                                                                                                                                           | Product roadmap; becomes MAN-D-critical once the CRM sends messages.      | No (product)  |
| OQ-06 | Digital Omnibus: final text and date; any change to Art. 4(1), 9, 22 or cookie rules affecting CRM tracking.                                                                                                                                               | Re-assessment trigger.                                                    | Monitor       |
| OQ-07 | Is the package "made available on the market in the course of a commercial activity" under CRA Art. 3 / PLD (EU) 2024/2853 Art. 2(2)? (CRA reporting duties apply from 11 Sep 2026; main duties 11 Dec 2027; PLD transposition deadline 9 Dec 2026.)       | Security/vulnerability-handling obligations for M.                        | Yes           |
| OQ-08 | Re-verify on official portals the sources still marked "not verified" in §2 (TDDDG[u], BDSG[u] Stand, DSG-CH[u] and DSV Stand, TKG-AT[u], UWG texts). Second attempt on 2026-12-06 did not complete (tool limit). Until verified, cite them as unverified. | Source discipline.                                                        | No (research) |

---

## 13. Future improvements (documented separately, not 0.1.5 scope)

| ID   | Item                                                                                                       | Class |
| ---- | ---------------------------------------------------------------------------------------------------------- | ----- |
| F-1  | Consent & communication-preference records with suppression in queries                                     | PROD  |
| F-2  | Timeline pruning by `occurredAt` (server-only)                                                             | PROD  |
| F-3  | `crmPurgeScope` server-only endpoint                                                                       | PROD  |
| F-4  | Minimal webhook payload mode (ids only)                                                                    | BP    |
| F-5  | `sensitive` flag on custom attribute definitions, excluded from webhooks                                   | BP    |
| F-6  | Automatic scrub of user ids from timeline properties on user deletion                                      | PROD  |
| F-7  | Processing-restriction flag enforced by services                                                           | PROD  |
| F-8  | Threat model, security review, pentest (S-01, S-02, S-05)                                                  | BP    |
| F-9  | `contact.deleted` to every webhook that received an erased event (§19, A04-C1)                             | BP    |
| F-12 | Export of erased events and their recipients by marker `subject.id` for an already-deleted contact (§24.2) | BP    |

---

## 14. Reconciliation with the supplementary assessment (WP-01c)

Source: `.coordination/v0.1.5/10-legal-assessment.md` (requirements L-01 to
L-15, conditional vetoes V-1 to V-3). This document remains the canonical
register (decision D-07). Where the two differ, this section decides.

### 14.1 Mapping

| L-id | Topic                                | Maps to                         | Outcome                                                                                                                                                     |
| ---- | ------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L-01 | Personal-data inventory              | LEG-001, R-04                   | Adopted. Also adopt its acceptance point (c): each event lists "carries record data: yes / ids only".                                                       |
| L-02 | Export (access, portability)         | LEG-002, DSR-01/02, R-05        | Adopted, **priority kept at Should** (see 14.2). Outbox payloads must be covered (§15 Q-L-02).                                                              |
| L-03 | Complete erasure incl. copies        | LEG-003, R-01, R-06             | Adopted, except the "no row contains the contact id" criterion (see 14.2).                                                                                  |
| L-04 | Rectification and propagation        | LEG-006                         | Adopted (already covered).                                                                                                                                  |
| L-05 | Recipient notification of erasure    | LEG-003(c), DSR-07, **R-14**    | Adopted as a new Must test.                                                                                                                                 |
| L-06 | Retention for outbox and deliveries  | LEG-004, R-07                   | Docs and recipe adopted (Must for VETO-LEG-001 disclosure). Built-in default: **product decision**, not legally required (§15 Q-L-06).                      |
| L-07 | Webhook recipients, minimal payloads | LEG-005, LEG-008, R-09, F-4     | Transparency adopted. Thin payloads remain **best practice** (F-4), not a legal requirement for 0.1.5.                                                      |
| L-08 | Restriction                          | LEG-007, DSR-05, R-11           | Adopted (documentation now, capability later, F-7).                                                                                                         |
| L-09 | Objection, marketing suppression     | LEG-014, DSR-06, R-11           | Adopted.                                                                                                                                                    |
| L-10 | Security documentation, invariants   | LEG-009, **R-15**               | Adopted as new requirement.                                                                                                                                 |
| L-11 | Breach-relevant logging              | LEG-010                         | Adopted as documentation only. Read-audit hooks are best practice (DSV-CH[u] Art. 4 logging applies only to the high-risk cases it names).                  |
| L-12 | Integrator privacy guide             | **R-13**, LEG-016               | Adopted as a new Must; the Austrian legal-persons note became LEG-016.                                                                                      |
| L-13 | Operator footprint                   | LEG-013, **R-16**               | Adopted. Lookup by user id is a product option.                                                                                                             |
| L-14 | No sale/share, no telemetry          | LEG-005, R-10, **VETO-LEG-002** | Adopted, and recorded as a conditional veto.                                                                                                                |
| L-15 | Issue-template warning               | **R-17**                        | Adopted as best practice. It concerns the maintainer's own processing; whether the GDPR applies to it depends on where GosieDigital is established (OQ-01). |
| V-1  | Misleading erasure                   | VETO-LEG-001 (extended)         | Merged.                                                                                                                                                     |
| V-2  | Prohibited statements                | VETO-LEG-001 via R-03           | Merged.                                                                                                                                                     |
| V-3  | Telemetry / new egress               | VETO-LEG-002                    | Recorded as a conditional (armed) legal veto.                                                                                                               |

### 14.2 Rejected or changed, and why

1. **L-02 as Must → kept as Should.** GDPR Art. 15, DSG-CH[u] Art. 25 and CCPA
   § 1798.110[u] oblige the deployer to answer, not the tool to offer one call.
   A deployer can answer today with the existing read APIs plus a database
   query for outbox payloads, which it owns. A documented recipe therefore
   enables the obligation. A single export call is a strong usability
   improvement, not a legal precondition.
2. **L-03 criterion "no row contains the contact id" → rejected.** It
   conflicts with L-05: Art. 19 notification needs the id in the erasure
   event. An opaque id, with every attribute it pointed to erased, no longer
   lets the CRM single out the person. Whether it is still personal data in
   the hands of a recipient that kept a mapping is the recipient's matter
   (CJEU C-413/23 P, relative approach, OQ-03). Retained criteria: no name,
   email, phone, free-text marker or attribute value survives.
3. **L-06 built-in default retention → not a legal requirement.** Art. 25(2)
   binds the controller; the law fixes no period. The library must make the
   behavior known and finite once configured (§15 Q-L-06).
4. **L-07 thin payloads and L-11 read-audit hooks** → best practice only;
   no provision requires them of a library.
5. **Citation status.** Citations marked "K" in the supplementary
   assessment and not repeated here are not adopted as sources.

### 14.3 Statements that must not be made (adopted from its §6)

"GDPR compliant", "DSGVO-konform", "CCPA compliant", "nDSG-konform",
"compliant with …"; "certified", "audited", "approved by …", any seal;
"guarantees compliance", "makes you compliant"; "fully erases all personal
data" unless R-01 and the LEG-003 criteria are met, and then only for CRM
tables; "anonymises" for operations that only delete links or redact some
fields; any statement that the maintainer is a processor or offers a DPA.
Its recommended disclaimer wording is adopted for R-13.

---

## 15. Answers to the Orchestrator's open questions

Each answer states what the law requires, then what is left to the
maintainer. None of these is a legal outcome for any deployment.

| Q          | Question                                    | What the law requires                                                                                                                                                                                                                                                                                                                     | Recommendation / owner                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Q-L-06** | Default retention for outbox and deliveries | No fixed period. Storage limitation (GDPR Art. 5(1)(e); DSG-CH[u] Art. 6(4)) ties it to the purpose: delivery, retry and diagnosis. That purpose is short-lived. The controller sets the period, not the library.                                                                                                                         | Keep 30 days for finished rows; suggest at most 90 days for failed rows as a documented default. Do not delete silently without configuration: data loss would surprise deployers. **Maintainer decides the values.**                           |
| **Q-L-05** | `contact.deleted` vs new `contact.erased`   | Art. 19 GDPR and CCPA § 1798.105(c)(1)[u] require informing recipients of an erasure. An ids-only `contact.deleted` meets that for processors that mirror deletes. The law does not require a distinct name.                                                                                                                              | Best practice: make an Art. 17 erasure distinguishable (new event, or an additive `reason: "erasure"` field), ids only, because independent-controller recipients treat it differently from a business delete. **Maintainer decides the form.** |
| **Q-L-07** | Export and erasure: server-only or HTTP     | Neutral. Art. 32 favors limiting high-impact bulk operations; identity verification of the requester is the deployer's duty (GDPR Art. 12(6); 11 CCR[u] § 7060 ff.).                                                                                                                                                                      | **Server-only in 0.1.5** (ADR 0028 pattern). HTTP exposure later only behind dedicated actions (`contact:export`, `contact:erase`) denied by default.                                                                                           |
| **Q-L-01** | Activity records linked to several subjects | Today an activity record has at most one contact, plus optionally a company and a deal (`activities.md` › Limits). Erasure covers the erased person's data unless an Art. 17(3) exception applies, e.g. a statutory retention duty (17(3)(b)) or legal claims (17(3)(e)), which only the deployer can assess. Detach-only is not erasure. | For an operation labeled erasure: delete the record when the contact is its only subject; when a company or deal link remains, redact `title`/`description` and detach. Offer a documented "keep" option for retention exceptions (OQ-04).      |
| **Q-L-02** | Must export include outbox payloads?        | Yes, in substance. Art. 15(1) GDPR covers all personal data undergoing processing, including stored copies that may hold older values (e.g. before a correction). CCPA § 1798.110(a)(5)[u] asks for "specific pieces". Ids and counts alone are not enough where payloads hold values the export otherwise lacks.                         | Include the personal-data content of stored payloads that reference the contact (deduplicate identical values). This rejects the supplementary proposal of ids and counts only.                                                                 |
| **Q-L-03** | Austrian § 1 DSG for legal persons          | See LEG-016 (unverified, contested).                                                                                                                                                                                                                                                                                                      | One-paragraph note; **counsel**.                                                                                                                                                                                                                |
| **Q-L-04** | CRA / PLD                                   | See OQ-07.                                                                                                                                                                                                                                                                                                                                | **Counsel**, maintainer facts needed.                                                                                                                                                                                                           |

---

## 16. WP-06 review: privacy architecture, gap matrix, roadmap (2026-12-06)

Reviewed on the shared branch at `991fa83`:
`.coordination/v0.1.5/30-privacy-architecture.md` (the design),
`22-technical-gap-matrix.md`, `41-roadmap-v0.1.5.md` and
`40-risk-register.md`. Nothing is implemented yet, so this is a review of
**designed behavior**. VETO-LEG-001 can only be lifted against the
implemented code and its tests.

### 16.1 Decisions on the open questions

**AQ-01 — Redact or delete outbox rows: redact, accepted.** Erasure under
GDPR Art. 17 is met when the personal data is gone. The remaining row (event
id, type, scope, timestamps) holds none. Keeping the delivery rows lets the
deployer tell a data subject which recipients received data (Art. 19, second
sentence). **Condition (Should):** the marker keeps the subject reference,
for example `{ "erased": true, "subject": { "type": "contact", "id": "…" } }`.
Without it the rows can no longer be tied to the person, and the Art. 19
reason for keeping them is lost. Keeping the opaque id is consistent with
§14.2 point 2. Marker rows remain prunable as designed.

**AQ-02 — Window between the final pre-send check and the request: accepted,
with conditions.** No provision requires atomicity across a database and an
HTTP call. Art. 17 asks for erasure "without undue delay" and Art. 32 for
measures appropriate to the risk. A window limited to local CPU work after
the last check is not an undue delay. Conditions:

1. No awaited I/O between the check and the start of the request (the design
   moves secret decryption before the check).
2. Such an attempt's outcome is discarded and it is never retried (designed).
3. ADR 0038 and the R-02 docs state the window.
4. A test covers "erasure after the pre-send check".

**AQ-03 — `lifecycle.stageChanged` out of R-01 scope: accepted.** The payload
holds the record id and configured stage names only, the same class as
`tag.assigned` (§9.2). The stage is information about the person while the
contact exists, but after erasure the id no longer leads to any personal
data in the CRM. Stage names are configuration and must not contain personal
data; R-02 says so.

**AQ-04 — R-06 met by server-only `crmEraseContact`: accepted.** The legal
need (LEG-003) is a supported way for the deployer to erase activity-record
text, not a particular surface. Server-only follows Q-L-07. R-06 is
re-worded in §9. Conditions: the `"keep"` option is documented as a
retention exception the deployer must justify (Art. 17(3)(b) or (e)) and is
not described as erasure of that text (VETO-LEG-001 extension); a hook veto
makes the whole call fail, never succeed partially (designed).

**AQ-06 — Export of records that also mention third parties: accepted,
include whole, deployer reviews.** GDPR Art. 15(4) and DSG-CH Art. 26[u]
protect other people's rights, but the assessment belongs to the controller.
A library cannot tell what in free text concerns someone else. Conditions:
the export docs and the R-13 guide say the output is raw material, not a
response ready to hand over; fields that reference other people (operator
`ownerUserId`, `authorUserId`, `actorUserId`, ids inside timeline
`properties`) stay separate fields so they can be filtered.

### 16.2 Final R-01 wording (closes AUD-015-D03, legal part)

> **R-01.** When a contact is deleted (`crmDeleteContact`) or erased
> (`crmEraseContact`):
>
> 1. Every outbox row whose payload is in scope (§9.2) has its payload
>    replaced by an erasure marker that holds no personal data, and every
>    pending delivery of that row (due, retrying or leased) is canceled.
> 2. **Transactional mode:** step 1 happens in the same transaction as the
>    contact delete, for every in-scope row visible to that transaction.
> 3. **Best-effort mode:** the call reports success only when every in-scope
>    row that existed when its final pass ran has been redacted. On any
>    failure it reports failure, never success. Repeating the call, or the
>    documented recovery call named in the error (§17.6), completes the
>    erasure.
> 4. **Both modes:** fan-out **and every delivery attempt** check that the
>    in-scope event's contact still exists in the scope. If it does not,
>    no deliveries are created or no request is sent, and the event is
>    redacted and its pending deliveries canceled instead. So a row missed by
>    step 1 (written or fanned out concurrently) is never sent after the
>    erasure, and is redacted at the latest by the next dispatcher run.
> 5. **Both modes:** no delivery attempt of an in-scope event starts after
>    the call has returned, except one that passed its **final pre-send
>    check** before then. The final pre-send check comprises the lease check
>    **and** the subject-existence check of point 4, with no awaited I/O
>    between it and the start of the request. Such an attempt's outcome is
>    discarded and it is never retried. A retry of a redacted event is
>    refused (`409 WEBHOOK_EVENT_ERASED`).
> 6. Erasure takes precedence over at-least-once delivery. The documented
>    delivery guarantee says so.

**Correction (WP-06b, AUD-015-A01).** The first version of this section said
that the design in `30` §3.3–§3.5 "meets this wording". That was wrong for
point 5. The design checked the subject only at fan-out. An in-scope event
committed after the erasure's re-scan and fanned out before the erasure
commits passes that guard, is not redacted, and can be sent after the
erasure, repeatedly if its delivery retries. Points 4 and 5 now require the
subject check at **attempt time** as well (the Auditor's option (a)).

**Condition for VETO-LEG-001:** the design and code implement the
attempt-time subject check as part of the final pre-send check, and the
Auditor's A01 concurrency test passes on every adapter kind: an in-scope
event committed between the re-scan and the erasure commit and fanned out in
that window is never sent after the erasure commits, and is redacted.
Serializing writers on the contact row (option (b)) is welcome as an extra
measure, but does not replace the attempt-time check, because adapters
without foreign keys do not serialize note and activity inserts against the
contact delete.

With that change, points 4 and 5 state the remaining residuals honestly: a
stored copy can exist briefly after success, but it is never sent after the
erasure, except an attempt already past its final pre-send check (AQ-02). This is acceptable
because webhooks need a running dispatcher, so the clean-up happens in
normal operation. R-02 must state it and recommend transactional mode to
deployers subject to the GDPR or the Swiss DSG.

### 16.3 Would W1 + W2 (erasure part) + W3 lift VETO-LEG-001?

**Yes, if implemented as designed and with the additions in §16.4.**
Against §10 item 8:

| Condition                                             | Covered by          | Status                                                                      |
| ----------------------------------------------------- | ------------------- | --------------------------------------------------------------------------- |
| (a) T-ERASE-OUTBOX on all adapters, both outbox modes | W1, `30` §3.6       | Designed. Add the two tests of M-3.                                         |
| (b) T-CLAIMS as in §9.1                               | W3                  | Designed.                                                                   |
| (c) Changeset describes erasure accurately            | Release gate 5 only | **Missing as a deliverable.** Name it in W1 or W2, reviewed by Legal (M-5). |
| (d) Legal review of best-effort wording               | §16.2               | Done for the design; to be re-checked against the code.                     |
| R-02 erasure contract                                 | W2 (erasure part)   | Designed. Must contain the list in M-4.                                     |

W5 (`crmEraseContact`) is **not** needed to lift the veto: `crmDeleteContact`
with R-01 suffices, and its G-1 caveat (activity-record text) is already
allowed. Without W5, R-02 must keep the manual activity-record procedure.

### 16.4 Findings: additions required or recommended

- **M-1 (Must for W6, if W6 ships): export omits recipients.** GDPR
  Art. 15(1)(c) entitles the person to the recipients or categories of
  recipients; DSG-CH Art. 25(2)[u] likewise. `webhookEvents` lists events
  but not who received them. Add per event: webhook id, URL or description,
  delivery status and `deliveredAt`.
- **M-2 (Should, W1):** the erasure marker keeps the subject reference
  (AQ-01 condition).
- **M-3 (Must, veto condition (a), W1): two tests are missing** from `30`
  §3.6. (a) An in-scope event written for the contact after the erasure's
  final pass (the best-effort and missed-row residual) is never sent and is
  redacted by the next dispatch. (b) Erasure while a fan-out holds its lease
  on an in-scope row: the fan-out rolls back and nothing is sent.
- **M-4 (Must, veto, W2): the R-02 erasure contract must state** the §9.2
  out-of-scope events including `lifecycle.stageChanged`; the AQ-02 window;
  the best-effort and missed-row residual (§16.2 point 4) with the
  transactional-mode recommendation; that data already delivered is outside
  the CRM's control and receivers must act on `contact.deleted`; G-1 if W5
  does not ship; notes and descriptions on other subjects; segment filters;
  H-4; and that the linked Better Auth user is not deleted.
- **M-5 (Must, veto, W1 or W2):** the changeset wording is a named
  deliverable (§16.3 (c)).
- **M-6 (Should, W6):** `maxRecords` defaults to 10 000 with
  `413 EXPORT_TOO_LARGE`, which would leave large records unexportable. Make
  it configurable, or document the manual fallback, so an access request can
  always be answered.
- **M-7 (Should, traceability):** `22-technical-gap-matrix.md` maps no TGAP
  to LEG-010 (breach) or LEG-016 (Austrian legal persons). LEG-010 needs a
  "no library gap" row; LEG-016 belongs in W4 (the R-13 guide).
- **M-8 (Must, R-13, W4):** the guide uses the `[u]` and `claims-allowlist`
  markers (already in the roadmap; confirmed).

Risk register (`40`): consistent with §11. RR-12 can move to "accepted with
conditions (§16.1 AQ-02)" once W1 meets them.

### 16.5 New vetoes

**None.** The design adds no outbound transmission (VETO-LEG-002 stays
untriggered; `30` §8 "Egress") and no compliance claim. Two existing
safeguards apply to the implementation and are not new vetoes:

- `crmEraseContact` with `activityRecords: "keep"` must not be described as
  full erasure (VETO-LEG-001 extension).
- Export and erasure stay server-only. An HTTP route without dedicated,
  deny-by-default actions would need a fresh legal and security review
  (RR-11).

### 16.6 R-01 scope: classification of every event type (AUD-015-A02)

This completes §9.2. It is the reference for the classification test over
`CRM_EVENT_SOURCES` (`30` §3.2): every event type must appear here.

| Event types                                                                                              | R-01 scope                          | Reason                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contact.created`, `contact.updated`, `contact.linked`, `contact.unlinked`                               | **In**                              | The contact's own data.                                                                                                                                                                                                                                     |
| `note.created`, `note.updated` with `note.contactId` = the contact                                       | **In**                              | Content about the person.                                                                                                                                                                                                                                   |
| `activity.created`, `activity.updated`, `activity.tracked` with `contactId` = the contact                | **In**                              | Free text and `properties` about the person.                                                                                                                                                                                                                |
| `note.*`, `activity.*` of other subjects (company, deal)                                                 | Out, documented                     | Records of another subject; mentions cannot be detected structurally. Same as the stored records (R-02, notes on other subjects).                                                                                                                           |
| `contact.deleted`, `note.deleted`, `activity.deleted`                                                    | Out                                 | Ids only; `contact.deleted` must keep the id for recipient notification (§14.2).                                                                                                                                                                            |
| `deal.contactLinked`, `deal.contactUnlinked`, `tag.assigned`, `tag.unassigned`, `lifecycle.stageChanged` | Out                                 | Ids and configured labels only (§9.2, AQ-03).                                                                                                                                                                                                               |
| `company.*`, `deal.created`, `deal.updated`, `deal.deleted`, `deal.won`, `deal.lost`                     | Out                                 | No contact fields (`30` §3.2, verified by DX). Free-text descriptions are records of another subject, as above.                                                                                                                                             |
| `tag.created`, `tag.updated`, `tag.deleted`                                                              | Out                                 | Tag definitions are labels, not a place for personal data (`security.md` §5); not about one contact.                                                                                                                                                        |
| `attribute.created`, `attribute.updated`, `attribute.deleted`                                            | Out                                 | Attribute _definitions_ (key, label, type, options) are schema metadata, not data about a person. Attribute _values_ travel in `contact.*` payloads, which are in scope.                                                                                    |
| `segment.created`, `segment.updated`, `segment.deleted`                                                  | **Out of R-01, documented residue** | A segment is a separate record the deployer writes. Its `filter` can contain a literal value such as an e-mail address, but that is the deployer's own content and cannot be matched to a contact structurally. Treated like the stored segment row (§7.1). |

**Conditions for the segment residue** (part of R-02, so part of
VETO-LEG-001 item 7):

1. R-02 states that segment filters may hold literal personal data, both in
   the stored segment and in earlier `segment.*` outbox copies, and that
   erasing a contact does not touch them.
2. R-02 gives the procedure: update or delete the affected segment, then
   prune the outbox (older `segment.*` payloads keep the old filter until
   pruned).
3. The R-13 guide recommends filters on ids, tags or attributes rather than
   literal e-mail addresses or names.

A segment-aware erasure (searching filters for a contact's values) is
future work, not a 0.1.5 requirement.

### 16.7 Other updates in WP-06b

- **AUD-015-D05 item 3:** the R-01 acceptance cell in §9 now names all three
  audit tests and points to `30` §3.6 and the A01 test.
- **DPF appeal (C-703/25 P):** the Auditor's sources list a CJEU order of
  4 June 2026 in the case (secondary source, Dalloz). It is **not verified**
  here and appears to be procedural; the Auditor's spot check found the
  appeal still pending. RISK-08 is unchanged.

---

## 17. WP-L2: validation of the Mission 002 backlog and scope decisions (2026-12-06)

Reviewed on the shared branch at `c65a24b`:
`.coordination/v0.1.5/70-implementation-backlog.md` (IMP-01 to IMP-14) and
decisions D-17 to D-22 in `01-status.md`. Nothing is implemented yet.

### 17.1 Coverage of the Musts and of the VETO-LEG-001 conditions

| Requirement or condition                           | Covered by             | Verdict                                                                                                                                       |
| -------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 (§16.2, all points)                           | IMP-02, IMP-03, IMP-14 | Covered. Acceptance criteria adequate together.                                                                                               |
| R-02 (erasure contract, M-4)                       | IMP-08                 | **Partly.** Add the missing M-4 items to the acceptance criteria (F-2).                                                                       |
| R-03 (T-CLAIMS)                                    | IMP-01                 | Covered.                                                                                                                                      |
| R-13 (privacy guide)                               | IMP-09                 | Covered; content conditions in F-5 and F-6.                                                                                                   |
| R-14 (ids-only erasure event)                      | IMP-04                 | **Acceptance test missing (F-1).**                                                                                                            |
| §10 item 8(a): T-ERASE-OUTBOX, all adapters, modes | IMP-02, 03, 14         | Covered. Local Docker runs are accepted as evidence only with the CI database versions (PostgreSQL 16, MySQL 8.4, MongoDB 7), recorded (F-7). |
| §10 item 8(b): T-CLAIMS per §9.1                   | IMP-01                 | Covered.                                                                                                                                      |
| §10 item 8(c) / M-5: changeset wording             | IMP-13                 | Covered (Legal approves wording).                                                                                                             |
| §10 item 8(d): best-effort wording vs code         | IMP-02/03 review       | Covered.                                                                                                                                      |
| M-3 (two tests), A01 test, AQ-02 window test       | IMP-03                 | Covered.                                                                                                                                      |
| AQ-01 marker keeps `subject {type, id}`            | IMP-02                 | Covered.                                                                                                                                      |

### 17.2 Findings

- **F-1 (Must, IMP-04): R-14 has no acceptance test.** IMP-04 tests only
  the classification and latency. Add: `contact.deleted` is recorded in the
  erasure transaction (transactional mode) or before the call reports
  success (best-effort); it is emitted by both `crmDeleteContact` and
  `crmEraseContact`; its payload holds only `contactId`, `scopeId` and the
  optional `reason`; `reason: "erasure"` comes only from `crmEraseContact`.
- **F-2 (Must, IMP-08): complete the M-4 list in the acceptance criteria.**
  IMP-08 names segment filters, the AQ-02 window, in-flight attempts and the
  transactional recommendation. It must also name: data already delivered is
  outside the CRM's control and receivers must act on `contact.deleted`;
  notes and descriptions on other subjects; H-4 user ids in timeline
  properties; the linked Better Auth user is not deleted; stage and tag names
  must not contain personal data (AQ-03); every §16.6 "out" class. Suggested
  form: a checklist in the IMP-08 evidence file, one line per item, each
  with its doc location.
- **F-3 (Should, IMP-05): `"keep"` must still erase outbox copies.** §9.2
  says the outbox copy of a kept activity record serves no retention
  purpose. Add an acceptance test: with `activityRecords: "keep"`, the
  records stay, and their `activity.*` outbox payloads are redacted.
- **F-4 (Should, IMP-07):** `failedOlderThanSeconds` must keep the existing
  safety rule: an outbox row still referenced by a non-failed delivery is not
  removed. State it in the acceptance criteria.
- **F-5 (Must, IMP-09): DSR recipes must require identity verification.**
  The new server-only calls return or destroy a person's data. The guide must
  say the deployer verifies the requester's identity before calling them
  (GDPR Art. 12(6); 11 CCR § 7060 ff.[u]) and never exposes them on a route
  without its own authorization (RR-11).
- **F-6 (Must, IMP-12 / IMP-09): content of the consent and restriction
  recipes.** D-21's approach is legally sound. The recipe must:
  1. Separate the **lawful basis** (consent, contract, legitimate
     interests: GDPR Art. 6(1)) from the **marketing permission** under
     UWG-DE § 7[u], TKG-AT § 174[u] and UWG-CH Art. 3(1)(o)[u], including the
     existing-customer exception, and from **preferences** (channel,
     frequency), which are not consent.
  2. For consent, record purpose, channel, timestamp, source and the version
     of the consent text, because the controller must be able to show
     consent was given (Art. 7(1)); withdrawal must be as easy as giving it
     (Art. 7(3)) and is recorded with its timestamp.
  3. Record an objection to direct marketing (Art. 21(3)) as a suppression
     flag that applies whatever the lawful basis.
  4. Say that EU email marketing generally needs prior opt-in; "opt-out"
     models are the exception, not the default. The CCPA sale/sharing
     opt-out concerns a different activity the library does not perform.
  5. Say that recording consent does not make processing lawful by itself,
     and that the recipe is not legal advice.
  6. Restriction recipe: the hook veto blocks changes; restricted contacts
     are also excluded from segments and queries used for outreach; storage
     and export remain allowed (Art. 18(2)).
- **F-7 (Should, IMP-14):** record database versions with the evidence;
  prefer a CI run once the maintainer allows it (Q-02).
- **F-8 (Should, IMP-13): upgrade notes must explain the behavior change.**
  After 0.1.5, `crmDeleteContact` cancels undelivered events of the contact,
  so receivers may get `contact.deleted` for a contact they never received.
  Integrations that relied on at-least-once delivery for those events must
  be told. This is intended (erasure beats at-least-once, §16.2 point 6).

### 17.3 Legal interpretation behind the IMPs

| IMP / decision     | Verdict                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IMP-05             | Correct (Q-L-01, AQ-04). Add F-3.                                                                                                                                                                                                                                                                                                           |
| IMP-06             | Correct: recipients (M-1), configurable `maxRecords` with an explicit truncation flag (M-6; acceptable because nothing is truncated silently and the deployer can raise the limit), other people's references as separate fields (AQ-06). The export does not include the Better Auth account data of a linked user; the guide must say so. |
| IMP-07             | Correct. Add F-4.                                                                                                                                                                                                                                                                                                                           |
| D-19 defaults kept | Legally acceptable: storage limitation binds the controller and no law fixes a period. **Condition:** the retention docs (IMP-08) say prominently that nothing is pruned unless the deployer schedules it, and that failed rows stay indefinitely without `includeFailed` or `failedOlderThanSeconds`.                                      |
| D-20               | Consistent with Q-L-05.                                                                                                                                                                                                                                                                                                                     |
| D-21               | Correct (consent and restriction as recipes; first-class consent records are not legally required of a library). Content conditions in F-6.                                                                                                                                                                                                 |
| D-18 (patch)       | No legal objection; F-8 covers the behavior change.                                                                                                                                                                                                                                                                                         |

### 17.4 Priorities

No priority I set was downgraded. Every Must maps to a P0 package. Several
Shoulds were raised: R-09, R-15 and R-16 (in IMP-08, P0) and R-10 (in IMP-01,
P0). Coulds (R-11, R-12, R-17) are P2, which matches.

### 17.5 Process note, new risks, vetoes

- **Maintainer approval of D-18 to D-21.** The roadmap assigned M-02 to M-05
  to the maintainer, and D-04 requires the maintainer's approval of the
  scope before implementation. D-17 cites the maintainer for the branch and
  the "Mission 002 brief" for the scope; D-18 to D-21 cite no maintainer
  approval. This is not a legal veto, but the decision log should record the
  approval source for each, so the register's "maintainer decides" items
  (retention values, release type) are traceable.
- **New legal risk:** low. The behavior change of `crmDeleteContact` (F-8);
  server-only DSR calls exposed by a deployer without identity checks (F-5,
  RR-11).
- **Vetoes:** no new veto. VETO-LEG-001 stays **active** until IMP-01 to
  IMP-04, IMP-08 (erasure part) and IMP-13 are implemented and reviewed, and
  IMP-14 evidence exists. VETO-LEG-002 stays armed; IMP-01 implements its
  guard.

### 17.6 Recovery after a best-effort failure (DX question on IMP-02)

**Case.** In best-effort mode the final outbox pass fails **after** the
contact delete has committed. Repeating `crmDeleteContact` returns 404, so
"repeating the call" cannot complete the erasure. The leftover rows are never
sent (attempt-time subject check, §16.2 point 4), but they stay stored
unredacted until a dispatch touches them, and failed or processed rows are
never touched.

**Decision: the proposed recovery satisfies §16.2 point 3.** The law asks
that the controller can complete the erasure without undue delay; it does
not require the same call. Conditions (the Orchestrator's four plus four):

1. (a) The failure is reported as failure, never success.
2. (b) The fixed error code and the docs name the recovery call
   (`crmEraseContact` with the deleted id).
3. (c) A test covers failure, then recovery, in best-effort mode on the
   adapter matrix.
4. (d) Scope isolation holds when no contact row exists: only that scope's
   outbox rows are examined and changed; the scope comes from trusted input.
5. (e) The recovery makes sure `contact.deleted` (R-14) exists for that
   contact. If the failed call never recorded it, the recovery records it.
   A duplicate is acceptable; a missing one is not.
6. (f) The recovery obeys point 3 itself: failure on partial completion,
   idempotent.
7. (g) The recovery path ships in 0.1.5 together with IMP-02. Because
   VETO-LEG-001 needs a complete erasure path, at least this part of
   IMP-05 becomes a **release condition** for lifting the veto, even if the
   rest of IMP-05 were dropped.
8. (h) R-02 (IMP-08) documents the failure and the recovery.

**Benefit and new documentation condition: legacy residue.** Contacts
deleted under 0.1.4 or earlier left full payloads in the outbox. The
attempt-time check only protects rows that are still sent; `processed` and
`failed` rows from those deletions keep the data until pruned. The same
recovery call, run with an old contact id, redacts them. The upgrade notes
(IMP-13) and R-02 (IMP-08) must tell deployers that:

- outbox rows of contacts deleted before 0.1.5 are not redacted
  automatically;
- they can be removed by pruning (`includeFailed`, or
  `failedOlderThanSeconds`) or redacted per known deleted contact id with
  `crmEraseContact`.

This is a documentation condition for VETO-LEG-001 (R-02 accuracy), not a
migration requirement.

---

## 18. Veto-owner review: IMP-02 + IMP-03 and the recovery path (2026-12-06)

Reviewed at commit `5fb4a57` (source as of `d103453`): `src/core/erasure.ts`,
`src/modules/webhooks/erasure.ts`, the `deleteContact` and `eraseContact`
changes in `src/modules/contacts/service.ts`, the server-only endpoint,
error codes, `tests/integration/contact-erasure.test.ts` (test names and the
failure-injection tests), `.changeset/contact-delete-erases-webhook-events.md`
and `docs/architecture/contacts.md` › "Completing an erasure".

**Limits of this review.** I read the erasure modules and the contact
service in full. I did **not** review the dispatcher changes line by line;
for §16.2 points 4 and 5 I rely on the named tests (A01, M-3 (a) and (b),
AQ-02, concurrency) and on the Auditor. Matrix evidence (IMP-14) on
`5fb4a57` is still running. This is a legal-adequacy review, not a code
audit.

### 18.1 §17.6 conditions (a)–(h)

| Cond.                                     | Verdict    | Evidence / finding                                                                                                                              |
| ----------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) failure reported, never success       | **Met**    | `erasing()` turns every step's error into `500 CONTACT_ERASURE_FAILED`; the database message is not exposed. Tests "failure injection…" (both). |
| (b) error and docs name the recovery call | **Met**    | Error text: "…complete the erasure with crmEraseContact"; contacts.md section.                                                                  |
| (c) failure-then-recovery test            | **Met**    | "(c) completes an erasure after a failed delete…" and "(c) … whose final pass failed after the contact delete".                                 |
| (d) scope isolation without a contact row | **Met**    | Every query filters `scopeId` from `crmTrustedAccess`, plus a row-level check; test "(d) scope isolation…".                                     |
| (e) `contact.deleted` ensured             | **Partly** | Ensured in the outbox. **Gap H-1:** see 18.3.                                                                                                   |
| (f) recovery idempotent, fails loudly     | **Met**    | Tests "(c) … idempotent (f)" and "(f) a failure during the recovery…".                                                                          |
| (g) ships with IMP-02                     | **Met**    | Same audit unit (D-26).                                                                                                                         |
| (h) documented                            | **Partly** | The section exists. **Gap H-2:** see 18.3. The full R-02 contract remains IMP-08.                                                               |

### 18.2 §16.2 (final R-01)

| Point                                          | Verdict                                                                                                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 marker, cancel pending deliveries            | Met. Marker `{ erased, subject }` (M-2); every status's payload replaced; pending outbox rows → `processed`, pending deliveries → `canceled`, fresh lock token. |
| 2 transactional: same transaction              | Met (`eraseIn(trx)` after the contact row is deleted, A01 (b)).                                                                                                 |
| 3 best-effort: success only when complete      | Met, with the recovery path (§17.6).                                                                                                                            |
| 4 fan-out and attempt-time subject check       | Met per tests A01 and M-3 (a); code not reviewed line by line.                                                                                                  |
| 5 final pre-send check, no retry; 409 on retry | Met per tests AQ-02, M-3 (b), lifecycle (retry 409).                                                                                                            |
| 6 erasure beats at-least-once, documented      | Pending IMP-08 (docs).                                                                                                                                          |

### 18.3 Required fixes before VETO-LEG-001 can be lifted

- **H-1 (Must): in-process handlers miss `contact.deleted` after a failed
  final pass.** In `deleteContact`, best-effort mode, `finalPass()` runs
  after the delete has committed but **before** `runCrmAfterHooks` and
  `events.emit()`. If it fails, the call throws, so after-delete hooks and
  in-process `events` handlers never run. The recovery then finds the
  `contact.deleted` row in the outbox and does not emit again. A deployer's
  in-process handler that forwards deletions to another system (a recipient
  under GDPR Art. 19) is never told. **Fix (implementer's choice):** once the
  delete has committed, run the after-hooks and emit the committed events
  before reporting the final-pass failure; or have the recovery emit
  `contact.deleted` to in-process handlers when the earlier call failed.
  **Test:** final pass fails → an `events` handler for `contact.deleted` has
  been called by the time the erasure completes (failed call plus
  recovery).
- **H-2 (Must): `crmEraseContact` needs the activity-record caveat.** On a
  live contact it deletes the contact "as `crmDeleteContact` does", so
  activity records keep their free text, detached (G-1). A call named
  "erase" must say so plainly (VETO-LEG-001 extension, §10), in the docs
  section and in the changeset, until IMP-05's activity-record rules land.
  Then the caveat changes to the `"keep"` option only.

### 18.4 Changeset wording (M-5)

No compliance claim; T-CLAIMS patterns not hit. "Erases the contact's stored
webhook events" is accurate because the scope (stored events) is named and
the marker is described. **Changes required:**

- **C-1:** add the H-2 caveat: activity records about the contact are kept,
  with their text, and only detached.
- **C-2:** the sentence "also erases the stored events of a contact deleted
  before this release" can be read as automatic. Say instead: stored events
  of contacts deleted before this release keep their data until they are
  pruned or `crmEraseContact` is called with that contact's id (§17.6
  legacy residue).
- **C-3:** state the behavior change for integrations (F-8): undelivered
  events of a deleted contact are canceled, so a receiver can get
  `contact.deleted` for a contact it never received; erasure takes
  precedence over at-least-once delivery.

### 18.5 Open question: `contact.deleted` for an id that never existed

**Accepted; do not refuse.** There is no reliable signal: a contact deleted
before 0.1.5 with its outbox pruned looks exactly like a typo, and refusing
would block legitimate legacy erasures. An ids-only `contact.deleted` for an
unknown id discloses nothing (server-only call, trusted scope) and costs
receivers nothing.

The real risk is a **false sense of completion**: a typo returns success
while the intended person's erasure was not done. **Conditions:**

1. (Should) The result reports what was found, for example
   `eventsErased: number` and `deletedEventRecorded: boolean` next to
   `contactDeleted`, so the caller can spot "nothing found".
2. (Must) The docs say that success for an unknown id does not prove that
   the intended person was erased, and that the caller must use the id of
   the record actually deleted.

### 18.6 Status

VETO-LEG-001 stays **active**. Remaining for this unit: H-1, H-2, C-1 to
C-3, the §18.5 docs sentence, and IMP-14 matrix evidence on the fixed
commit. Remaining for the veto overall: IMP-08 (R-02 incl. §16.2 point 6 and
the M-4 list), IMP-13, and T-CLAIMS/T-EGRESS on the release commit. No new
veto.

### 18.7 Re-review of IMP-02-R1 (code `c0c4576`, branch head `e6d700f`)

| Item                                   | Verdict     | Evidence                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H-1 handlers after a failed final pass | **Closed**  | `deleteContactErasing`: a final-pass failure is caught; the `afterDelete` hooks run (a hook error is logged by class name only), `events.emit()` delivers `contact.deleted`, then the `500` is thrown. Verified in the code, plus the "H-1 (legal §18.3)" and throwing-hook tests (names reported in the evidence; not run by me). |
| H-2 activity-record caveat             | **Closed**  | contacts.md "What it does not cover"; changeset sentence "kept with their text and only detached, by both calls".                                                                                                                                                                                                                  |
| C-1 caveat in the changeset            | **Closed**  | As H-2.                                                                                                                                                                                                                                                                                                                            |
| C-2 legacy residue wording             | **Closed**  | "keep their data until they are pruned or `crmEraseContact` is called with that contact's id" (changeset and docs).                                                                                                                                                                                                                |
| C-3 integration behavior               | **Closed**  | "Erasure takes precedence over at-least-once delivery … a receiver can get `contact.deleted` for a contact it never received."                                                                                                                                                                                                     |
| §18.5 Should: result counts            | **Closed**  | `eventsErased`, `deletedEventRecorded` returned.                                                                                                                                                                                                                                                                                   |
| §18.5 Must: docs sentence              | **Closed**  | "Success is not proof" paragraph.                                                                                                                                                                                                                                                                                                  |
| `eventsErased` wording                 | **Matches** | The docs say it counts rows that hold the marker after the call, including ones erased earlier, which is what the Orchestrator reports the code does. Correct for its purpose: it lets the caller tell "nothing stored" (0) from "events erased".                                                                                  |

**Changeset wording (M-5): accepted** for this unit. It names the scope of
"erases" (stored webhook events), describes the marker, states the residues
(activity records, legacy rows, data already delivered), the best-effort
failure behavior and the at-least-once exception, and makes no compliance
claim. IMP-13 reviews the final release text as a whole.

**VETO-LEG-001 status.** All my findings on IMP-02 and IMP-03 (§18) are
closed. For this unit, the veto conditions are met **subject to** the IMP-14
matrix evidence on `e6d700f` passing on every adapter in both outbox modes,
and the Auditor's closure of P01 and P08. The veto as a whole stays
**active** until these remain:

1. IMP-14 evidence (all adapters, CI database versions, §17 F-7).
2. IMP-08: the R-02 erasure contract with the M-4 list (§17 F-2), §16.2
   point 6 in the webhook delivery guarantee, the §16.6 classes, the
   segment residue procedure, the transactional-mode recommendation and the
   §17.6 legacy-residue note.
3. IMP-13: final changeset and upgrade notes.
4. T-CLAIMS and T-EGRESS passing on the release commit.

## 19. Decision on AUD-015-A04: receivers not subscribed to `contact.deleted` (2026-12-06)

Request: Orchestrator, after the Auditor's §R6.2 (`50-audit-report.md`).
Evidence: the Auditor's probe "AUD-015-A03/A04" in
`tests/audit/imp02-erasure-probes.test.ts` (not run by me). The subscription
gate is `subscribes()` in `src/modules/webhooks/records.ts`: a webhook gets an
event only if it lists that name or `"*"`.

### 19.1 Legal assessment

- **Who owes the notification.** GDPR Art. 19 obliges the **controller** to
  tell each recipient to whom the data was disclosed about an erasure,
  unless this proves impossible or involves disproportionate effort.
  "Recipient" (Art. 4(9)) includes processors. CCPA § 1798.105(c)(1)[u] has
  a comparable duty towards service providers and contractors. DSG-CH[u] is
  not assessed further here. The controller is the deployer (§3), not the
  library. Art. 19 does not prescribe automated means, so **no provision
  requires the library to send `contact.deleted` to a webhook that did not
  subscribe to it.**
- **What the library does owe.** Its documentation must be accurate (§14.3,
  VETO-LEG-001 extension). The register so far said recipients learn of an
  erasure "through `contact.deleted`" (§9 R-14, §6 DSR-07, §14.2,
  §16.4 M-4). That holds only for webhooks subscribed to `contact.deleted`
  or `"*"`. Left uncorrected, deployers could rely on a notification that
  never happens.
- **Privacy by design (Art. 25).** This binds the controller too, but a
  tool that makes the right configuration easy supports it. That is best
  practice, not a legal duty.

### 19.2 Decision

| ID     | Class                           | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Verification                                                                                |
| ------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| A04-M1 | **Must** (docs; veto condition) | The IMP-08 R-02 contract and the R-13 privacy guide (IMP-09) state: (1) a webhook gets `contact.deleted` only if it subscribes to it or to `"*"`; (2) every webhook that receives in-scope events (§16.6: `contact.*`, `note.*`, `activity.*` with a contact) should also subscribe to `contact.deleted`; otherwise the deployer must tell that recipient about erasures by other means (Art. 19); (3) a webhook that was disabled, deleted or re-subscribed after it received a contact's data gets no `contact.deleted` either, for the same reason. No wording may say that the library "notifies recipients" without this qualification. | Legal review of the IMP-08 and IMP-09 text; T-CLAIMS                                        |
| A04-S1 | **Should** (v0.1.5 if in scope) | `crmCreateWebhook` and `crmUpdateWebhook` warn (through the existing logger, if DX confirms it can reach these calls) when the subscription contains an in-scope event name but neither `contact.deleted` nor `"*"`. The warning holds the webhook id and event names only, never the URL or secret. Warning only: no change to what is stored or delivered.                                                                                                                                                                                                                                                                                 | Test: such a subscription logs one warning; a subscription with `contact.deleted` logs none |
| A04-C1 | **Could** (future; maintainer)  | Erasure enqueues `contact.deleted` for every webhook that had a delivery of an erased event, whether or not it subscribes to it. This matches Art. 19 most closely ("each recipient to whom the data was disclosed"). It changes delivery behavior and the subscription contract, so it needs a maintainer decision and a fresh audit. Recorded in §13.                                                                                                                                                                                                                                                                                      | —                                                                                           |

**Rejected for v0.1.5:**

- **Refusing such subscriptions:** this breaks existing configurations
  (D-18: patch release, no breaking change) and goes beyond what the law
  asks of a tool.
- **Implicitly adding `contact.deleted`:** this silently changes a stored
  deployer configuration and sends events the deployer did not choose. It is
  a product decision (maintainer), not a legal need.

Whether A04-S1 ships in v0.1.5 is a scope decision for the Orchestrator and
the maintainer (D-21). It is new code, so the changed functions need
re-audit. A04-S1 is **not** a veto condition.

### 19.3 Effect on the register and the veto

- §9 R-14, §6 DSR-07 and §16.4 M-4: "receivers must act on
  `contact.deleted`" is read with the A04-M1 qualification (subscribed
  webhooks only). The M-4 list for IMP-08 gains A04-M1.
- VETO-LEG-001: condition (2) (IMP-08) now includes A04-M1. The R-13 guide
  (IMP-09) must carry it as well. **No new veto.** VETO-LEG-002 is not
  affected: A04-S1 and A04-C1 add no new destination. A04-C1 would send an
  ids-only event to URLs the deployer configured, which already received
  the data.
- AUD-015-A03 (DX, IMP-02-F1): the legal need is that `deletedEventRecorded`
  is true only when an event was actually stored, and that the docs say
  in-process handlers can be notified more than once on recovery calls
  (§18.5). No objection to either option in the Auditor's corrective action.

## 20. IMP-07 review: `failedOlderThanSeconds` (2026-12-06)

Reviewed at `534bb91`: `src/modules/webhooks/maintenance.ts` (doc comment
and cutoff), `docs/api/webhooks.md`, `docs/guides/webhooks.md`,
`docs/architecture/webhooks.md` and `.changeset/prune-failed-older-than.md`.
I did not run the tests.

**Question: must the payload follow the dead-letter age?** **No.** The
current behavior is acceptable. The payload of a dead letter's event is
deleted once both ages have passed: `failedOlderThanSeconds` for the dead
letter, `olderThanSeconds` for the event. Reasons:

- Storage limitation (GDPR Art. 5(1)(e)) binds the controller, and no law
  fixes a period (§15 Q-L-06). The deployer sets both values.
- A payload is never kept longer than the period the deployer chose for the
  payloads of successful events (`olderThanSeconds`), or longer than its
  dead letter. So no payload outlives every period the deployer set.
- Keeping the payload while a delivery references it is what makes a manual
  retry possible. This is the F-4 safety rule, and the code keeps it: "events
  with a remaining delivery" are never deleted.
- Erasure does not depend on pruning. Erased payloads are already redacted
  (R-01).

**Condition (Should, docs):** the guide (`docs/guides/webhooks.md`, "Clean
up") states the effect in one sentence, as the API reference already does.
For example: "The payload of a dead letter's event is deleted once both
`failedOlderThanSeconds` and `olderThanSeconds` have passed. To delete it
with the dead letter, set `failedOlderThanSeconds` at least as long as
`olderThanSeconds`." This is not a veto condition.

**Documentation and changeset: accepted.**

- They describe the option accurately.
- They keep the D-19 default statement: without `includeFailed` or
  `failedOlderThanSeconds`, dead letters and their payloads are kept
  indefinitely.
- They make no compliance or retention-law claim (diff scanned for privacy
  and law terms: none).
- F-4 is met.
- The IMP-08 condition from §17 (D-19: say prominently that nothing is
  pruned unless the deployer schedules it) is still open. It belongs to the
  retention section of IMP-08, not to IMP-07.

No new veto. VETO-LEG-002 is not affected (no egress).

## 21. IMP-10 review: published data inventory (R-04) (2026-12-06)

Reviewed at `31409a9`: `docs/legal/data-inventory.md` and
`.coordination/v0.1.5/impl/IMP-10.md`. I checked the text against this
register. I did not check every field row against the code (the DX unit
test does that for field coverage) and did not run the tests.

**Verdict: accepted with two Musts and four Shoulds.**

What is right:

- The document carries a "not legal advice" sentence and makes no compliance
  claim.
- Retention is stated as behavior, without recommended values (D-19): "The
  plugin deletes nothing on a schedule", and failed rows are kept
  indefinitely without `includeFailed` or `failedOlderThanSeconds`.
- It states the known residues: activity-record text, notes on companies or
  deals, segment filters, timeline `properties`, linked user not deleted,
  legacy rows, and logs and URLs.

### 21.1 The three points DX flagged

1. **Timestamps "personal data together with that row": accepted.** Data
   relating to an identified person is personal data (GDPR Art. 4(1)). A
   row's timestamps relate to the person the row is about. The sentence
   says this correctly, and the "—" category in the table is consistent
   with it.
2. **Company fields for sole traders: accepted, with a wording Should
   (I-S1).** Data about a legal person is generally not personal data under
   the GDPR (Recital 14). It becomes personal data when it identifies a
   natural person: a sole trader, a firm named after its owner, or a
   one-person company. In Austria, § 1 DSG may also protect data of legal
   persons (LEG-016, contested). That note belongs in the R-13 guide
   (IMP-09), not in this technical inventory.
3. **"Separate recipients": change required (I-M2).** A webhook receiver is
   a recipient whether it is the deployer's own system, a processor or
   another controller (Art. 4(9): "whether a third party or not").
   "Separate" suggests another controller, which depends on the setup.

### 21.2 Required changes (Must)

- **I-M1 (A04-M1, §19):** two sentences say, without the qualification,
  that receivers learn of a deletion from `contact.deleted`:
  - after the `crmWebhookDelivery` table: "it learns of the deletion from
    the `contact.deleted` event";
  - in the event table: "`contact.deleted` tells receivers".

  Both must say that only webhooks subscribed to `contact.deleted` (or `"*"`)
  get it. Example: "A receiver keeps what it received. It learns of the
  deletion only if its webhook subscribes to `contact.deleted` (or `*`);
  otherwise you must tell it another way." This falls under the VETO-LEG-001
  extension on release wording.
- **I-M2:** replace "They are separate recipients of the data, chosen by the
  operators who configure webhooks" with, for example: "They receive copies
  of the data, chosen by the operators who configure webhooks. Whether a
  receiver is one of your own systems, a service provider working for you,
  or another organization depends on your setup."

### 21.3 Recommended changes (Should)

- **I-S1:** company `name`, `domain` and `website`: "— (identifies a person
  for a sole trader, or a firm named after its owner)".
- **I-S2:** `crmContact.phone` is "CD" only, but the legend lists a phone
  number as an example of DI. Make it "DI, CD", like `email`.
- **I-S3:** the FT legend "It can hold anything" should add "including
  sensitive data such as health information". This matches the
  `crmAttributeValue` note and the special-category risk (Art. 9).
- **I-S4:** state the scope limit in the introduction: Better Auth's own
  tables (users, sessions, accounts) and your application's tables are not
  covered. This supports AQ-06 (export does not include Better Auth account
  data).

**For DX to verify (not a legal point):** the "Logs" bullet says errors from
your own hooks "are logged as they are". The §18.7 evidence says that on the
erasure path a hook error is logged by class name only. Make sure the bullet
is true for every path, or narrow it.

No new veto. VETO-LEG-002 is not affected. I-M1 must be fixed before the
release (VETO-LEG-001 extension). The rest of R-04 stays a Should.

### 21.4 Re-check IMP-10-R1 (`a19c182`)

All closed: I-M1 (both sentences now limited to webhooks subscribed to
`contact.deleted` or `*`, with "otherwise you must tell it another way"),
I-M2 (neutral recipient wording), I-S1 to I-S4. The "Logs" bullet is
narrowed as requested. **IMP-10 accepted.**

AUD-015-A05 and the §R7 note: from a legal view, I agree that IMP-08
should repeat that a shorter dead-letter age keeps the payload until
`olderThanSeconds` (§20 Should). A prune job must loop while `hasMore` is
true. Otherwise rows can outlive the ages the deployer set. The retention
docs (IMP-08) say so next to the D-19 "nothing is pruned unless scheduled"
statement. Restoring the v0.1.4 order when the new option is unset is a
technical matter. I have no objection.

## 22. RR-20: erasure latency with a large outbox, if the maintainer chooses option D (2026-12-06)

Question from the Orchestrator, for the Auditor. Evidence:
`.coordination/v0.1.5/impl/IMP-04.md`, Orchestrator runs at `2123e8c` and
IMP-04-A. These are measurements reported by others; I did not repeat them.
With 10,000 retained outbox rows in the scope, one erasure takes 7–9 s on
MySQL 8.4 and MongoDB 7 and about 1.7 s on PostgreSQL 16. On MySQL and
MongoDB the cost grows by 27–75× for 10× the rows. The discovery scan runs
outside the transaction, so in transactional mode the transaction stays
short.

### 22.1 Is the timing acceptable?

**Yes. The duration of one call is not the legal issue.**

- GDPR Art. 12(3): the controller acts on a request "without undue delay
  and in any event within one month", extendable by two further months.
  The period covers the whole response, including identity verification and
  the controller's own process. Seconds, or even minutes, per call do not
  approach it.
- Comparable periods: DSG-CH Art. 25(7)[u] 30 days for access requests;
  CCPA § 1798.130(a)(2)[u] 45 days, extendable once by 45 days. The same
  reasoning applies.
- Art. 17(1) "without undue delay" is also met. A delay caused by a
  computation that finishes is not "undue".

**The real risk is an erasure that cannot finish.** The cost grows faster
than linearly, roughly quadratically on MySQL. A larger retained outbox
could push one call past a limit of the deployer's runtime: an HTTP request
timeout, a serverless function limit, or a database statement timeout. If
that happens on every attempt, repeating the call (R-01 point 3, §17.6) no
longer completes the erasure. The library would then no longer offer a
working way to erase (LEG-003).

Mitigations already in place:

- R-01 point 4: rows that were not redacted are never sent.
- An interrupted call does not report success.

So the residual is stored copies, not new disclosure.

### 22.2 Decision

Option D is **legally acceptable**, as a documented residual risk (RR-20),
**provided** the IMP-08 Musts below are met. Option A (additive index) is
the better privacy-by-design choice (Art. 25: it keeps erasure usable at
any scale). I recommend it as **Should**, but it is not a legal condition.
The choice between A and D is the maintainer's (Q-05).

If D is chosen, IMP-08 (R-02 / R-07 docs) **must**:

- **L-M1 (cost and scale limit):** state that erasure time grows with the
  number of stored webhook events in the scope, faster than linearly on
  MySQL and MongoDB. Give the measured values as indications, with the
  machine caveat. State the tested scale limit: measured up to 10,000
  retained rows per scope, with nothing said about larger sizes.
- **L-M2 (no silent failure):** state that an erasure cut off by a timeout
  has not succeeded. The caller must not treat a timeout as success, and
  must repeat the call (or use the `crmEraseContact` recovery path) until it
  reports success. Deployers should run erasure where it is not cut off,
  for example in a background job rather than in a short HTTP request.
- **L-M3 (keeping it bounded):** state that scheduled pruning
  (`crmPruneWebhookEvents`, looping while `hasMore`) keeps the retained
  outbox, and with it the erasure time, bounded. Put this next to the D-19
  "nothing is pruned unless scheduled" statement.

The docs must not promise a duration or describe erasure as instant.

If A is chosen: every "no schema change" statement must be corrected
(Auditor item 6). IMP-13 must say a migration is needed. I review that text
under IMP-13. No other legal condition applies.

No new veto. RR-20 should be recorded as a residual risk with the L-M1
scale limit, owner maintainer, and reviewed when outbox size is measured
beyond 10,000 rows.

### 21.5 Auditor §R8 notes on IMP-10 (2026-12-06)

- **AUD-015-A07(1): agreed.** "over HTTPS" is a factual statement the code
  does not guarantee: `webhooks.allowHttp` allows `http`, and a custom
  transport sends however it is written. The reworded text (IMP-10-F1) must
  say HTTPS unless the deployer enables `allowHttp` or supplies its own
  transport. With plain `http`, the payloads travel unencrypted, which is a
  matter for the deployer's Art. 32 assessment. The I-M2 recipient wording
  stays as accepted. I will re-check the new text.
- **AUD-015-A04: not closed by the inventory alone.** A04-M1 (§19.2) names
  the IMP-08 R-02 contract and the R-13 guide (IMP-09). The inventory now
  carries the qualification, which is necessary but covers only one of the
  three places. A04 closes on the legal side when IMP-08 and IMP-09 carry
  A04-M1. A04-S1 is not a closure condition.

### 19.4 Review of A04-S1 as implemented (`9eb3a36`, 2026-12-06)

Reviewed: `warnIfErasureNotSubscribed` in `src/modules/webhooks/service.ts`
(diff only), `docs/guides/webhooks.md`, `docs/api/webhooks.md`, and
`.changeset/webhook-erasure-subscription-warning.md`. I did not run the
tests.

**Accepted.**

- The warning holds the webhook id and event names only, never the URL,
  description or secret (as A04-S1 requires).
- It is a warning only. A logger failure is caught and does not change the
  request.
- The in-scope list matches §16.6.
- No text says the library "notifies recipients". Every text states the
  negative case ("is not told when the contact is erased"), which is
  accurate. The guide example now subscribes to `contact.deleted`.

**Should (wording):** the guide paragraph should end with the deployer
consequence from A04-M1 point (2): "Subscribe such webhooks to
`contact.deleted`, or tell the receiver about erasures another way." This
is not a condition here. A04-M1 itself is checked in IMP-08 and IMP-09.

IMP-07-F1 (`1607080`, AUD-015-A05): no legal remark. It makes the "default
unchanged" statements true, which §20 relied on.

### 21.6 Re-check IMP-10-F1 (`2ba213c`, 2026-12-06)

**Accepted.**

- **(a) A07(1):** accurate. The text names both exceptions to HTTPS
  (`allowHttp`, custom transport). It leaves the assessment to the deployer
  (Art. 32) without claiming that either option is or is not acceptable.
  I-M2 stays met: "Receivers get copies" changes nothing in substance.
- **(b) A07(2) "Logs":** acceptable. It names the exceptions instead of
  promising "no data". The statement that the two driver errors carry no
  record values is a technical claim; the Auditor verifies it.
- **(c) Renamed tables and fields:** fine. It closes a gap a deployer with
  renamed tables could otherwise misread.
- **(d) Attribute values as "FT":** accepted. "any" was not a legend code,
  and the free-text legend already says "including sensitive data such as
  health information". **Should:** write "FT (any data, including direct
  identifiers or sensitive data, depending on the attribute definition)",
  because a typed value (for example a date of birth) is not free text in
  the usual sense. This is not a condition.

## 23. IMP-05 design decisions: `crmEraseContact` activity records (2026-12-06)

The DX design, as the Orchestrator reports it (no code yet):

- `crmEraseContact({ contactId, activityRecords?: "erase" | "keep" })`.
- **"erase":**
  - a record whose only subject is the contact is deleted;
  - a record also linked to a company or deal gets `title` replaced by a
    fixed placeholder, `description` set to `null` and `contactId` set to
    `null`;
  - this happens in the contact-delete transaction.
- **"keep":** behaves as today. The records stay unlinked with their text,
  and their outbox copies are still erased.

This matches §15 Q-L-01, R-06 and AQ-04.

| Q   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1  | **Default `"erase"`: confirmed.** R-06 already sets it. An operation called erasure must erase by default. `"keep"` is the exception the deployer chooses and must justify (Art. 17(3)(b) or (e)). The call has never been released, so there is no compatibility concern.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Q2  | **Recovery is a no-op for records: accepted, with conditions.** Once `contactId` is cleared, the library cannot tell which records concerned the person. Guessing from text would be unreliable and risky. Conditions: (a) **Must (IMP-08/09):** the proposed text, plus a statement that `crmDeleteContact` (and every 0.1.4 delete) leaves the text in unlinked records that the CRM can no longer find by contact, so the deployer must find them some other way (for example by date, owner, company or deal, or by searching the text). (b) **Must:** a recovery call reports `activityRecordsDeleted: 0` and `activityRecordsRedacted: 0`, and the docs say that 0 on a recovery call means "nothing could be found", not "nothing existed". (c) Test as proposed. |
| Q3  | **Placeholder `"[erased]"`: accepted.** It must be a fixed constant with no personal data, never derived from input, and the same in every locale. It must be documented, so receivers and UIs can recognize it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Q4  | **Hooks: no objection.** A veto fails the whole call with nothing written; this is the AQ-04 condition. Erasing records created after the pre-check without a before-hook ("completeness first") is the right priority. A hook cannot hold back a record nobody knew about, and the person's data must not stay behind because of a race. **Must (docs):** state it. Note for deployers who use before-hooks as a retention hold: such a hold covers only records that existed when the call started, and `"keep"` is the supported way to keep records.                                                                                                                                                                                                                 |
| Q5  | **Events: no objection,** under these conditions. `activity.updated` carries the record as it is after redaction (the placeholder, `description: null`, `contactId: null`) and no previous values. `activity.deleted` carries ids only. Earlier `activity.*` outbox copies of these records are redacted by the existing contact-scope erasure (§16.6), because they carried the `contactId`. A test should cover this for a redacted record (F-3 already covers `"keep"`).                                                                                                                                                                                                                                                                                              |

Further conditions carried forward:

- **AQ-04:** `"keep"` is documented as a retention exception and is never
  described as erasure of that text. The result shows which mode ran.
- **F-3:** with `"keep"`, the records stay and their outbox copies are
  redacted (acceptance test).
- **§18.5 H-2:** once IMP-05 ships, the `crmEraseContact` docs and the
  changeset replace "kept with their text and only detached, by both calls"
  with the per-mode behavior. `crmDeleteContact` keeps the caveat. I review
  that wording under IMP-13.

No new veto. IMP-05 is not a VETO-LEG-001 condition (§16.3: W5 is not
needed to lift it). Once it ships, the labelling rules apply to it.

### 23.1 Review of IMP-05 as submitted (`9b80e48`, 2026-12-06)

Reviewed: `docs/architecture/contacts.md`, the `crmActivityRecord` cells of
`docs/legal/data-inventory.md`, and
`.changeset/contact-delete-erases-webhook-events.md`. I read the text only:
I did not review `src/modules/activities/erasure.ts` or run the tests (the
Auditor does that).

**The §23 doc Musts are met in `contacts.md`:**

- 0/0 means "could not be found";
- how to find detached records;
- the limit of a retention hold, with `"keep"` as the supported exception;
- the `"[erased]"` constant;
- `"keep"` described as a retention exception, never as erasure;
- the mode returned in the result.

The data inventory cells are accurate and consistent with it.

**Must (changeset, A04-M1 / VETO-LEG-001 wording):** the last sentence but
one, "receivers act on `contact.deleted`", is the unqualified form A04-M1
forbids. Replace it with, for example: "Data already delivered to receivers
is outside the CRM; a receiver learns of the deletion only if its webhook
subscribes to `contact.deleted` (or `"*"`)." The rest of the changeset is
accepted for this unit, including the per-mode text that replaces the H-2
caveat. IMP-13 reviews the final release text as a whole.

**Shoulds:**

- **S1 (consistency):** `contacts.md` says the record changes run "in the
  delete's transaction (in the `"best-effort"` outbox mode: before the
  contact row is deleted)". The changeset says "in the delete's
  transaction" without the qualification. Use the same statement in both. If
  in best-effort mode the record changes are not atomic with the contact
  delete, say what a failure leaves behind and that a repeat completes it
  (as R-01 point 3 does for the outbox).
- **S2 (after-hooks):** after-update and after-delete hooks receiving the
  previous text in process is **acceptable**: it is the deployer's own code,
  nothing is stored or sent by the library, and it matches every other
  update or delete. One sentence would help: "An after-hook that stores or
  forwards the previous text keeps the erased data alive; do not persist it."

**Activities module off:** `activityRecords` being accepted with no effect
is acceptable, because there are no activity records to erase. The docs
already say the counts are 0 in that case.

No new veto.

## 24. IMP-06 design decisions: `crmExportContactData` (2026-12-06)

The DX design, as the Orchestrator reports it (no code yet):

- **Call:** server-only, read-only `crmExportContactData({ contactId,
  scopeId?, maxRecords? })`. Unknown or other-scope ids return `404`.
- **Output:** JSON with format and version, `exportedAt`, a `complete` flag
  and limits.
- **Sections:**
  - the contact and its attributes;
  - tags;
  - deals (ids and role only);
  - notes about the contact;
  - timeline entries with its `contactId`;
  - linked activity records;
  - `webhookEvents`: the in-scope set (§16.6), each with its recipients.

Legal basis: GDPR Art. 15(1) and (3), Art. 20 (DSR-01/02), CCPA
§ 1798.110[u] and § 1798.100(d)[u], DSG-CH Art. 25[u] and Art. 28[u]. These
oblige the deployer. The call is a tool for answering (R-05, Should), not
the answer itself (AQ-06).

| Q   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | **Truncation flag instead of `413`: accepted, preferred.** M-6 asked that an access request can always be answered, and a flag that never throws does that better. **Must:** `complete: false` and each `truncated` are documented. A truncated export is not a complete answer: repeat it with a higher `maxRecords` or complete it by hand. Default 10,000 with no upper cap: accepted.                                                                  |
| Q2  | **Counting per list section: accepted.**                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Q3  | **Erased markers: exclude their (empty) content and report `erasedEventCount`: accepted. Their recipients must still be listed (Must).** Art. 15(1)(c) covers recipients to whom the data "have been … disclosed", and that includes disclosures before the erasure. This is why the delivery rows were kept (AQ-01). For each erased event list `eventId`, the event name and its recipients (same fields as Q8, with delivery status and `deliveredAt`). |
| Q4  | **Confirmed.** `linkedUserId` is included; Better Auth's tables are not. **Must (docs):** say that the deployer must add the Better Auth account data (user, sessions, accounts) itself (§21 I-S4, AQ-06). If the person is also an operator, data they created as an operator (notes, records, timeline entries with their user id) is personal data about them too, and must be found by user id.                                                        |
| Q5  | **No deduplication: acceptable.** The "deduplicate identical values" in Q-L-02 was a convenience for the reader, not a legal requirement. Listing every stored event is more complete and shows historic values (for example, before a correction). Deduplication is not a Must.                                                                                                                                                                           |
| Q6  | **Timeline limited to entries with `contactId`: accepted, documented.** Scanning `properties` across the scope is out of proportion for a library call. The data stays reachable through the deployer's own query. **Must (docs):** deal and company timeline entries can name the contact's id inside `properties` (for example earlier deal links). A "mentions" section is a **Could** (future).                                                        |
| Q7  | **Confirmed. Must (docs):** list each exclusion as "search yourself": notes and records on deals or companies; ids-only events; segment filters naming the person; records detached by an earlier delete (§23 Q2); timeline `properties` mentions (Q6); Better Auth data (Q4).                                                                                                                                                                             |
| Q8  | **Recipient URL reduced to origin and path, plus `webhookId` and `description`: accepted (superseded by §24.2: origin only).** Art. 15(1)(c) asks for recipients or categories of recipients, not endpoints, and query strings can carry secrets. **Should (docs):** the export lists technical endpoints; the deployer names the recipient (the organization or category behind each endpoint) in its answer.                                             |
| Q9  | **Separate queries, no snapshot: acceptable, documented.** A record changed during the export may show in one state in one section and another state in another. A repeat gives a consistent view if nothing changes in between.                                                                                                                                                                                                                           |

**Further point: deals.** "Ids and role only, never deal content" leaves out
data that is about the person when a deal is made with them as a private
customer: name, amount, status and dates (data inventory: "linked to people
through the deal's contacts"). AQ-06 chose "include whole, deployer
reviews".

- **Should:** include the core fields of each linked deal (`name`, `stage`,
  `status`, `amount`, `currency`, `expectedCloseDate`, `closedAt`), and the
  contact's company `name`.
- **Must, if they stay out:** list them under Q7's "search yourself".

**Conditions carried forward:**

- **AQ-06:** fields that reference other people stay separate.
- **F-5 (IMP-09):** the deployer verifies identity before calling.
- **RR-11 (security):** server-only. An HTTP route needs its own
  deny-by-default action and a fresh review.
- **New Must:** the library does not log the export content. The output is
  personal data, and the deployer delivers it securely.
- **Wording:** the docs do not call the output "a complete Art. 15
  response" (§14.3).

No new veto. IMP-06 is not a VETO-LEG-001 condition.

### 23.2 Re-check IMP-05-R1 (`021f08f`, 2026-12-06)

**§23.1 is satisfied. No Must remains.**

- **A04-M1 (Must):** closed. The changeset now ends "a receiver learns of
  the deletion only if its webhook subscribes to `contact.deleted` (or
  `"*"`)". DX found no other unqualified form in `docs/`, `.changeset/` or
  the README; T-CLAIMS on the release commit confirms it.
- **S1:** closed. Both texts say the same: in the delete's transaction,
  before the contact row is deleted, in both outbox modes. For an adapter
  without real transactions, they state what a failure leaves behind (some
  records erased while the contact still exists), that the call fails, and
  that a repeat completes the rest. This meets R-01 point 3 by analogy.
  The Orchestrator's code reference is noted; I did not read the code.
- **S2:** closed in both texts.

**For IMP-13:** the changeset still says "No migration is needed". That
holds only if the maintainer does not choose option A (index) under Q-05
(§22). I re-check it with the final release text.

### 24.1 Review of IMP-06 as submitted (`f5b9789`, code `468e91e`, 2026-12-06)

Reviewed: the export section of `docs/architecture/contacts.md` and
`.changeset/contact-data-export.md`. For the code I rely on the DX mapping
the Orchestrator reported. I did not read the code or run the tests; the
Auditor does that.

**Verdict: accepted. Every §24 docs Must is met.**

- **Q1:** truncation is documented, and "a truncated export is not a
  complete answer".
- **Q3:** erased events are listed with their recipients.
- **Q4:** the docs name Better Auth data and operator-created data.
- **Q6 and Q7:** the "Not in the export (search yourself)" list is complete
  against §24.
- **Q8:** the URL is reduced, with "name the organization or category".
- **Q9:** the consistency note is there.
- **Other people's fields** stay separate.
- **Raw material:** the output is described as "not a response ready to hand
  over", and the docs never call it a complete answer.
- **Identity verification (F-5):** there is a pointer to IMP-09.
- **No logging:** stated.
- **Server-only:** stated.

The deals Should is **taken**: core fields and the company name are
included. Deal description, owner and custom attributes are listed as
exclusions. Nit: "Tags on companies and Tags on deals" should have a
lowercase second "tags".

**(1) Recipients lost when a webhook is deleted or pruned: docs-only is
acceptable for v0.1.5. No Must.**

- Knowing the recipients is the controller's duty. The deployer must be able
  to name the recipients, or at least categories, under GDPR Art. 15(1)(c).
  It keeps the categories in its records of processing (Art. 30(1)(d)).
  According to CJEU C-154/21[u], it must name the actual recipients when
  asked, unless that is impossible.
- The deployer configures the webhooks and decides whether to delete or
  prune them. It can keep that record itself.
- §24 Q3 relied on AQ-01. AQ-01 kept delivery rows on **erasure**, which
  still holds. It never promised to keep them on webhook deletion or
  pruning.
- Changing the v0.1.4 cascade would be a behavior change, and it is not
  needed by law.

**Should (docs):** make the sentence concrete: "Before you delete a webhook,
record its URL, description and the period it was active (for example in
your records of processing)." **Could (future, maintainer):** keep a minimal
recipient record (webhook id, origin, description, active period; §24.2)
when a webhook is deleted.

**(2) No export after the contact is deleted: docs-only is acceptable.** The
ordering is a process duty of the deployer.

**Must (IMP-09 guide):** when a person asks for both access and erasure,
export first, then erase.

**Should (IMP-09):** after an erasure, the recipients of erased events can
still be found by the deployer's own query of `crmWebhookDelivery` for the
marker events (subject id), as long as the rows have not been pruned.

**O-1 (export latency): agreed.** IMP-08 item 10 states that the export's
webhook section scans the scope's outbox, so the RR-20 cost and scale limit
(§22 L-M1) apply. A `500 CONTACT_EXPORT_FAILED` or a timeout means "repeat",
never "nothing found".

**For IMP-13:** "No migration is needed" depends on Q-05, as in §23.2.

No new veto.

### 23.3 Review of IMP-05-F1 (`ea92974`, AUD-015-A08, 2026-12-06)

**Accepted: the changeset clause and the `contacts.md` failure paragraph.**

- **Accuracy:** the text states the residue the Auditor found. In
  best-effort mode, a failed call can leave the contact and its records in
  place while their stored events are already redacted and their pending
  deliveries canceled. It also says how to complete the erasure (repeat).
  This is the R-01 point 3 pattern. It never reports success after a partial
  erasure.
- **Legal effect of the early redaction:** no concern. The outbox copies
  serve no retention purpose (§9.2), so erasing them early cannot defeat a
  retention exception. A hook veto, which is the supported retention hold
  together with `"keep"`, fails before anything is written in both modes.
  The cost is completeness of delivery to receivers, not privacy, and the
  text says so ("receivers do not get those events").
- **Wording:** no compliance claim. "Data is erased early, never late" is
  accurate for this path.

## 25. IMP-08 outline check: structure against the Legal Musts (2026-12-06)

This checks the outline only, as the Orchestrator reported it, not the
text. The final review of the text is VETO-LEG-001 condition (2).

**Verdict: the structure covers the Musts, with three placement fixes and
four additions.**

| Must                                                                                           | Where in the outline                          | Status                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M-4: §9.2 and §16.6 out-of-scope classes, incl. `lifecycle.stageChanged`                       | A2 (outbox rows)                              | Covered                                                                                                                                                                                      |
| M-4: AQ-02 window                                                                              | A3; ADR 0038                                  | Covered (AQ-02 condition 3 also needs it in ADR 0038)                                                                                                                                        |
| M-4: best-effort and missed-row residual, transactional recommendation                         | A3                                            | Covered                                                                                                                                                                                      |
| M-4: data already delivered is outside the CRM                                                 | A4                                            | **Add:** state it in A4 as its own sentence, before the A04-M1 text                                                                                                                          |
| M-4: G-1, notes on other subjects, segment filters, H-4, linked user not deleted               | A2                                            | Covered                                                                                                                                                                                      |
| §16.2 point 6 (erasure takes precedence over at-least-once)                                    | Outline puts "§16.2 pt 6" in the segments row | **Misplaced.** Point 6 is about delivery, not segments. It belongs in A3 or A4 **and** in the delivery-guarantee section of `webhooks.md`. The segment residue stays in A2 (§16.6, §17 F-2). |
| §16.6 classes                                                                                  | A2                                            | Covered                                                                                                                                                                                      |
| Segment residue procedure                                                                      | A2                                            | Covered; also step in the A8 flow ("check segment filters")                                                                                                                                  |
| §17.6 legacy rows                                                                              | A6                                            | Covered                                                                                                                                                                                      |
| D-19 "nothing pruned unless scheduled"                                                         | B                                             | Covered. **Place it at the top of B, prominently** (§17 condition), and link to it from A2 and A7                                                                                            |
| A04-M1                                                                                         | A4                                            | Covered (the guide links to it)                                                                                                                                                              |
| §22 L-M1 to L-M3 (cost, timeout, pruning bounds it)                                            | A5, A7, B                                     | Covered. L-M3: link A7 to B                                                                                                                                                                  |
| §23 Q4 hook limit (retention hold covers only existing records; `"keep"` is the supported way) | not named                                     | **Add to A1**                                                                                                                                                                                |
| §23 Q2 finding detached records; §23.3 A08                                                     | A5 / A2                                       | Covered by "0/0" and "A08". Add the finding hints (date, owner, company or deal, text search) to the G-1 row                                                                                 |
| §24.1 (2) export first, then erase                                                             | IMP-09 (F-10)                                 | **Add a step to the A8 flow:** "if access was also requested, export first". The IMP-09 guide links to A, so A8 is where the order must be visible                                           |

**Further points:**

- **Recommended retention values (Q-03 marker):** acceptable. They must be
  worded as a recommended starting point. No law fixes a period (§15
  Q-L-06), so the values are best practice and must not be presented as
  mandatory. The "pending maintainer confirmation" marker is fine.
- **A8 flow:** it should start with identity verification (F-5) and the
  `"keep"` decision (retention exception assessed by the deployer). These
  can be links to IMP-09.
- **A4 Shoulds:** mention the A04-S1 warning, and F-11 (record a webhook
  before deleting it, so past recipients stay known).
- **No compliance claims:** A, B and ADR 0038 are not under the
  `docs/legal/**` allowlist. Law references must describe deployer duties,
  never compliance. T-CLAIMS checks this.

**Item 12 (H-2) closed by item 14: agreed, on two conditions.**

1. Page A cites the renamed P02 documented-behavior test as evidence for
   "`crmDeleteContact` detaches and keeps the text".
2. The text of A1 and of the G-1 row says so in words. The test alone does
   not inform a reader.

No new veto.

### 24.2 Q8 narrowed to the origin (AUD-015-A09, D-50, 2026-12-06)

**Accepted:** recipients are exported as origin (scheme, host, port),
`webhookId` and `description`. The path is dropped, with no opt-in.

- GDPR Art. 15(1)(c) asks for "recipients or categories of recipient", not
  endpoints. The origin and the deployer's description identify the
  recipient at least as well as the path. The deployer's own `crmWebhook`
  row still holds the full URL.
- Handing over a working credential would harm the receiver and the
  deployer (Art. 32). Art. 15(4) also allows withholding what would
  adversely affect the rights of others. The path is not personal data of
  the requester.
- **Must (docs), raised from the §24 Q8 Should:** the export docs say the
  path is left out because it can carry a credential, and that the deployer
  names the recipient, meaning its organization or category, in its answer.
  The origin alone (for example a shared automation host) may not identify
  the recipient.

**Erased-events-only export for a deleted contact (Auditor note (2)):** not
reopened for v0.1.5. §24.1 (2) stands: export first, then erase; after an
erasure, use the deployer's own query of the delivery rows. Recorded as a
**Could** for the future (F-12): an export of erased events and their
recipients by `subject.id`. It needs no schema change.

Auditor note (1), where recipient history is limited by prune age, is
covered in IMP-08 item 16. It belongs with the F-11 advice to keep your own
record of recipients.

## 26. IMP-08-R1 final text review: VETO-LEG-001 condition (2) (2026-12-06)

Reviewed at the feature-branch merge of `3f79491`: `docs/guides/erasure.md`,
`docs/guides/retention.md` and `docs/adr/0038-contact-erasure-contract.md`
in full, and the erasure passages of `docs/architecture/webhooks.md`,
`security.md` and `docs/guides/webhooks.md`. I did not run the tests or the
evidence-citation test (DX reports a pass). I did not verify that each cited
test proves what the row says; that is the Auditor's job.

**Verdict: condition (2) is not yet met. Three small Musts remain.** The
guide covers nearly every condition, and its structure is right.

| Condition                                                                     | Where                                                  | Status                                                               |
| ----------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------- |
| M-4 out-of-scope classes incl. `lifecycle.stageChanged`                       | erasure.md §3, §2                                      | Met                                                                  |
| M-4 data already delivered is outside the CRM                                 | erasure.md §4, first sentence                          | Met                                                                  |
| M-4 G-1, notes on other subjects, segments, H-4, linked user                  | erasure.md §2, §5, §6, §10                             | Met                                                                  |
| §16.2 point 6                                                                 | erasure.md §3; webhooks.md "takes precedence"; ADR §2  | Met                                                                  |
| §16.6 classes                                                                 | erasure.md §3 (with the classification test)           | Met                                                                  |
| Segment residue procedure                                                     | erasure.md §2, §5, §10 step 5; retention.md            | Met                                                                  |
| Transactional recommendation; best-effort and missed-row residual             | erasure.md §3                                          | Met                                                                  |
| §17.6 legacy rows                                                             | erasure.md §8                                          | Met                                                                  |
| AQ-02 window                                                                  | erasure.md §3; ADR 0038 §2 (AQ-02 condition 3)         | Met                                                                  |
| D-19                                                                          | top of retention.md; linked from erasure.md §2, §7, §9 | Met                                                                  |
| A04-M1                                                                        | erasure.md §4; guides/webhooks.md                      | **Not met in `docs/architecture/webhooks.md`** (L-1)                 |
| §22 L-M1 (cost, scale limit)                                                  | erasure.md §9                                          | **Partly** (L-3)                                                     |
| §22 L-M2, L-M3                                                                | erasure.md §7, §9; retention.md                        | Met                                                                  |
| §23 Musts (0/0, finding detached records, hook limit, `"[erased]"`, `"keep"`) | erasure.md §1, §2, §6, §10                             | Met                                                                  |
| §25 fixes (all)                                                               | as listed in IMP-08.md                                 | Met                                                                  |
| H-2 / P02 (item 12)                                                           | erasure.md §1 and G-1 row, in words and with the test  | Met: item 12 closed                                                  |
| Q-03 values worded as a recommendation, not mandatory                         | retention.md                                           | Met ("not mandatory; no law fixes a period"), PENDING marker present |
| No compliance claim                                                           | all files                                              | Met in my reading. Law references describe controller duties         |

**Musts:**

- **L-1 (A04-M1):** `docs/architecture/webhooks.md`, end of the "takes
  precedence" paragraph, says "Receivers learn of the deletion from
  `contact.deleted`." This is the unqualified form. Write instead: "A
  receiver learns of the deletion only if its webhook subscribes to
  `contact.deleted` (or `"*"`); see the erasure guide." The DX grep missed
  this occurrence. T-CLAIMS does not cover it, so I recommend adding the
  sentence pattern to the evidence-docs test or to T-CLAIMS.
- **L-2 (accuracy, ADR 0038):** "With `"best-effort"`, … data may be erased
  early, never late." This is not true in general. When the final pass fails
  after the contact delete, stored copies remain unredacted until the call
  is repeated or the next dispatcher run (R-01 points 3 and 4; erasure.md
  §7). They are never sent. Write instead: "data may be erased early. A
  failure after the delete is reported, and the copies it leaves are never
  sent and are erased by a repeat or the next dispatcher run." (The guide's
  §3 sentence is limited to the A08 path and is correct.)
- **L-3 (§22 L-M1):** the §9 table shows SQLite, PostgreSQL and memory
  only. L-M1 asks for the measured values, and MySQL and MongoDB are the
  worst cases. Add the IMP-04 Orchestrator figures: MySQL 8.4 and MongoDB 7
  at 10,000 stored events, about 7–9 s per erasure (and about 0.1–0.3 s at
  1,000), with their machine (4 vCPU, database on the same host) and source.
  "Steeper" alone understates the cost a deployer must plan for.

**Lift condition (2):** met once L-1 to L-3 are fixed and confirmed by
me. The two changes announced for IMP-06-R1 ("URL" to "origin";
ADR PENDING marker) are noted and were not flagged.

No new veto.

### 24.3 Residual: a credential in the host name (Auditor §R17, 2026-12-06)

**Accepted as a residual.** An origin can still carry a secret when a
receiver puts a token in its host name, for example in a subdomain. This is
rare. Removing the host as well would leave no technical pointer to the
recipient at all. The export is raw material that the deployer reviews
before handing it over (AQ-06).

**Should (docs, IMP-06-F1 or later):** one sentence in the export docs: "If
a receiver's host name itself contains a secret, remove it before you hand
the export over."

§24 Q8 and the F-11 "Could" now say "origin", matching §24.2 (Auditor nit).

### 26.1 Re-check IMP-08-R2 (`e737aa6`, merge `91b8f22`, 2026-12-06)

- **L-1: closed.** `docs/architecture/webhooks.md` and erasure.md §4 carry
  the qualifier. The new A04-M1 guard in
  `tests/unit/erasure-contract-docs.test.ts` (README, `.changeset`, `docs/`
  except `docs/legal`) prevents a regression. DX reports a mutation check;
  I did not run it.
- **L-3: closed.** erasure.md §9 gives the MySQL 8.4 and MongoDB 7 figures
  (up to about 10 s at 10,000 stored events), with their source and the
  "not a benchmark" caveat, and the transaction share.
- **L-2: closed in substance, with one wording correction.** DX reports an
  edge case: a copy of an event that was **already delivered** before the
  failure stays stored until a repeated call, because the dispatcher does
  not revisit processed events. The ADR's "erased by a repeat or the next
  dispatcher run" then reads as if waiting were enough. It is not, for that
  copy. The edge must be named. The ADR sentence becomes, for example: "A
  failure after the delete is reported. The copies it leaves are never sent:
  those not yet delivered are erased by the next dispatcher run, and the
  others only by repeating the call (or by pruning)." erasure.md §7 already
  says "repeat until it reports success", which is consistent.
  `contacts.md` "fails before the delete … early, never late" is correctly
  scoped.

**Lift condition (2): met**, subject to the one-sentence ADR correction
above. I do not need to re-review it: the Orchestrator may confirm the
sentence landed as written, or with the same meaning. The three PENDING
markers (Q-03, Q-05, ADR 0038) are maintainer items under the release gate,
not Legal conditions.

VETO-LEG-001 remains **active**. Open: (3) IMP-13 final changeset and
upgrade notes, and (4) T-CLAIMS and T-EGRESS on the release commit.
Condition (1) is closed on the Legal side: the Auditor has closed P08, and
P01 was held open only for D01 (IMP-08, now met) and the release text
(IMP-13). The Auditor confirms P01.

## 27. IMP-09 outline check: integrator privacy guide (R-13) (2026-12-06)

This checks the outline only, as the Orchestrator reported it. Lift
condition (2) is recorded as met (D-63, ADR 0038 sentence landed).

**Verdict: the structure covers R-13, §5, LEG-016, F-5, F-10, M-8 and
§14.3. F-6 is incomplete. P1 needs an applicability statement.**

| Item                                | Where   | Status                                                                                                                                                                                                                                                            |
| ----------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-13 role statement                 | P1      | Covered. **Add (Should):** a deployer that runs the CRM for its own customers (SaaS) is usually their **processor**, and needs an Art. 28 agreement with each customer (§3)                                                                                       |
| **Applicability (role limit)**      | P1      | **Missing (Must).** One paragraph: which laws apply depends on the deployer (establishment, whom it targets or monitors, CCPA thresholds). The guide names the GDPR, BDSG, DSG-AT, DSG-CH and CCPA as examples and does not assume any of them applies            |
| R-13 inventory link, Art. 9 warning | P2      | Covered                                                                                                                                                                                                                                                           |
| §5 checklist 1–11                   | P3      | Covered                                                                                                                                                                                                                                                           |
| F-5                                 | P4      | Covered                                                                                                                                                                                                                                                           |
| F-10 (Must and Should)              | P4      | Covered. The lookup example must also say that it shows recipients only while the delivery rows are not pruned and the webhook is not deleted (§24.1, F-11)                                                                                                       |
| A04-M1                              | P4, P7  | Covered (the guard test runs on the page)                                                                                                                                                                                                                         |
| F-6 points 1–4                      | P5      | Covered; wording for 3 and 4 below                                                                                                                                                                                                                                |
| **F-6 point 5**                     | P5      | **Missing (Must):** "Recording consent does not by itself make processing lawful." Not only "not legal advice"                                                                                                                                                    |
| **F-6 point 6**                     | P5      | **Incomplete (Must):** besides attribute and hook veto, restricted contacts must also be excluded from segments and queries used for outreach, and storage and export stay allowed (Art. 18(2))                                                                   |
| Retention, D-19                     | P6      | Covered                                                                                                                                                                                                                                                           |
| Webhooks as recipients, transfers   | P7      | Covered. **Add (Should):** adequacy decisions can change (the EU-US Data Privacy Framework is under appeal, C-703/25 P). Check the transfer basis when it does. For CCPA businesses, a receiver acting for you needs a service-provider or contractor contract[u] |
| Segment filters                     | P8      | Covered                                                                                                                                                                                                                                                           |
| Security split                      | P9      | Covered                                                                                                                                                                                                                                                           |
| R-16                                | P10     | Covered                                                                                                                                                                                                                                                           |
| LEG-016                             | P11     | Covered                                                                                                                                                                                                                                                           |
| §14.3, M-8                          | P0, P12 | Covered                                                                                                                                                                                                                                                           |
| R-13 links                          | —       | **Add (Must, R-13 verification):** link the guide from `README.md` and `docs/README.md`                                                                                                                                                                           |

**P5 under the PENDING Q-03 marker:** acceptable. The recipes rest on D-21,
which the maintainer has not confirmed. If the maintainer rejects D-21, F-6
still applies to whatever replaces the recipes.

**P5 wording: yes, use this text verbatim.** Adjust only link targets and
formatting.

> **Marketing permission.** Under EU and Swiss rules on electronic
> marketing (for example UWG-DE § 7[u], TKG-AT § 174[u], UWG-CH
> Art. 3(1)(o)[u]), marketing e-mail generally needs the recipient's prior
> consent (opt-in). Narrow exceptions exist, for example for similar
> products offered to existing customers who were told they can object and
> did not. Check the conditions that apply to you. Opt-out models are the
> exception, not the default. The CCPA's opt-out of the sale or sharing of
> personal information concerns a different activity, which this library
> does not perform.

> **Objection to direct marketing.** When a person objects to direct
> marketing (GDPR Art. 21(2) and (3)), their data may no longer be used for
> that purpose, whatever the lawful basis of your other processing. Record
> the objection as a suppression flag (for example a custom attribute) and
> make every outreach query and segment exclude flagged contacts. Keeping a
> minimal suppression entry after other data is erased is how many
> controllers keep honoring the objection. Whether you may keep it is your
> assessment.

> **Consent is evidence, not a lawful basis by itself.** Recording consent
> does not by itself make processing lawful. If you rely on consent, record
> its purpose, channel, time, source and the version of the text the person
> agreed to (GDPR Art. 7(1)), make withdrawal as easy as giving consent
> (Art. 7(3)), and record the withdrawal with its time. Preferences such as
> channel or frequency are not consent. This recipe is not legal advice.

No new veto.

### 26.2 ADR 0038 sentence: the Auditor's precision (§R20, 2026-12-06)

**Agreed: adopt the Auditor's wording.** It replaces mine: "A failure after
the delete is reported. The copies it leaves are never sent: those with a
delivery still pending are erased by the next dispatcher run; all others
only by repeating the call (or by pruning)."

- It is more accurate. Copies for a disabled or deleted webhook, and dead
  letters past `maxAttempts`, are also not reached by the dispatcher.
- The instruction to the deployer (erasure.md §7: repeat until success) is
  unchanged and correct in every case.

This may be applied in the IMP-13 text pass. It does not change condition
(2).

### 27.1 IMP-09 text review, first pass (`c6d1341`, merge `3f783fc`, 2026-12-06)

Reviewed `docs/guides/privacy.md` in full, except the parts §27 already
asks to change (IMP-09-R1: P1 applicability, the three P5 blocks, the F-6
point 6 completion, the three Shoulds). I did not compile the code examples
or run the tests.

**Accepted as written:**

- P0: the "not legal advice" text and the `[u]` explanation (§14.3, M-8).
- P2: the Art. 9 warning and the R-16 pointer.
- P3: the §5 items with their `[u]` markers.
- P4:
  - F-5 first, with the server-only and own-authorization note;
  - the F-10 Must in bold;
  - the F-10 recipe, with its "may change" label, the cost, background-job
    and repeat notes, and the webhook-delete caveat;
  - the A04-M1 wording.
- P6: D-19.
- P7: the permission names.
- P8 and P9.
- P10, with the cited test.
- P12, inside the allowlist markers.

**DX question (1), the P1 role sentence: reword it (Must).** It is a legal
conclusion stated without its factual basis, and it is too broad: a
maintainer could act as a processor under a separate support or hosting
arrangement. Proposed text:

> The library runs entirely in your own infrastructure and sends nothing to
> its maintainers (no telemetry). Through the library, the maintainers
> therefore do not receive or process your CRM data, and they are not your
> processor for it. A separate service under which someone gets access to
> your data is a separate question.

The P12 sentence "The maintainers are not your processor and do not offer a
DPA" should get the same scope: "for the library".

**DX question (2), P11: no `[u]` on the citation, but name what is
unverified (Should).** The consolidated DSG-AT text was retrieved from the
official source (RIS, §2), so the citation is verified. Two things are not:

- the reading that § 1 protects legal persons;
- the history of the failed 2018 amendment.

Replace "This is unverified:" with: "The wording of § 1 was checked; how
far it protects legal persons is not settled, and the account of the 2018
amendment below was not checked against an official source:". Keep "ask
counsel".

**Shoulds:**

- **P4 recipe:** "Look up each `webhookId` … for its URL" should add: "Name
  the recipient (organization or category) in your answer, not the URL. A
  URL can contain a credential (§24.2)."
- **P3 item 10:** "Not triggered by an ordinary B2B CRM" should read
  "Usually not triggered by an ordinary B2B CRM", because this depends on
  the deployment. "Counsel to confirm" stays.
- **P5:** consent evidence kept in timeline entries is deleted with the
  contact (as cited). If you must keep proof of consent after an erasure,
  for example for legal claims, keep a minimal record outside the contact
  under a retention exception you have assessed. This sits next to the
  objection block's suppression-entry sentence.

No new veto. The R1 pass needs to show the §27 items and the P1 Must.

### 27.2 IMP-09-R1 confirmation (`e06fa04`, `b5adfac`, head `b9a440c`, 2026-12-06)

**IMP-09 accepted. No Must remains.** I checked these against the text:

- §27 (a): the applicability paragraph, "Do not assume that any of them
  applies, or that none does".
- §27 (b): the three P5 blocks, verbatim, with their `[u]` markers.
- §27 (c): outreach exclusion, Art. 18(2), and "not enough" stated. The
  outreach recipe is runtime-tested; DX reports this and I did not run it.
- §27 (d): links from `README.md` and `docs/README.md`.
- The §27 Shoulds: SaaS processor, F-10 lookup limits, DPF appeal, CCPA
  contract with `[u]`.
- §27.1: the P1 role text (verbatim, now with its factual basis and the
  egress test), P12 scoped "for the library", the P11 wording, the P4
  recipient by organization, P3 item 10 "usually", and the P5 minimal
  consent record.

The true-or-null flag design, forced by the top-level `isNull` limit, is
legally neutral. It is explained, and it is tested for "set or unset".

**Shoulds (wording, not conditions):**

- In the restriction paragraph, "the contact can still be read and
  exported" should read "remains technically readable and exportable, for
  example to answer the person's own request". Under Art. 18(2), use
  during restriction is limited to the listed grounds.
- The sentence starting "The attribute and the hook alone are not enough"
  runs into the next one on the same source line. This is cosmetic.

**Effect on AUD-015-A04 (§21.5):** A04-M1 is now in IMP-08 (erasure.md §4,
webhooks.md), IMP-09 (P4, P7) and the data inventory. A04 is **closed on the
legal side**. The A04-M1 guard test keeps it closed.

No new veto. VETO-LEG-001 stays **active** on (1) P01 (waiting for IMP-13),
(3) IMP-13, and (4) T-CLAIMS and T-EGRESS on the release commit.

### 27.3 Restriction and erasure: wording for AUD-015-D09 (2026-12-06)

**The proposed sentence is not accurate enough.** "Erasure must remain
possible while processing is restricted" is true as a technical choice. As
a legal statement it misleads. Under GDPR Art. 18(1)(b) and (c), processing
is restricted because the person wants the data **kept**: they oppose
erasure of unlawfully processed data, or they need it for legal claims.
Erasing the contact in that case defeats the restriction. Under 18(1)(a)
and (d), erasure can still become due, for example when the person later
asks for it.

**Use instead (Must, IMP-09-R2):**

> Deleting and erasing a restricted contact are deliberately not blocked by
> this recipe, because erasure can become due while processing is
> restricted (for example when the person asks for it). But a restriction
> under GDPR Art. 18(1)(b) or (c) exists because the person wants the data
> kept: do not delete or erase such a contact unless the person asks for it
> or the restriction ends. If your process needs a hard stop, add a
> `beforeDelete` veto that your erasure procedure can lift.

**AUD-015-D08:** no legal remark. The F-10 Must ("export first, then
erase") does not depend on the recipe, and the recipe stays a Should. I
re-check the corrected text with R2.

## 28. IMP-13 release text review: VETO-LEG-001 condition (3) (2026-12-06)

Reviewed at `3bf3f04`: every file in `.changeset/` (the erasure, export,
prune, warning and upgrade-notes changesets). I did not run the citation or
claims tests; DX reports that both pass.

**Verdict: accepted, with one Must.**

| Check                                                                                   | Status                                                                                               |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| No compliance claim; "erasure" is scoped to what the CRM stores (§14.3, veto extension) | Met. The heading names stored webhook events; residues are listed                                    |
| F-8 behavior change of `crmDeleteContact`, upgrade notes                                | Met                                                                                                  |
| Legacy residue (§17.6)                                                                  | Met (changeset and upgrade notes)                                                                    |
| §16.2 point 6 (erasure over at-least-once)                                              | Met                                                                                                  |
| A04-M1                                                                                  | Met (changeset "Receivers"; upgrade notes "Known limitations"; the warning changeset)                |
| H-2 / C-1 activity-record caveat; `"keep"` as a retention exception                     | Met                                                                                                  |
| Best-effort failure residue (A08, §26.2), unknown-id caveat, 0/0 meaning                | Met                                                                                                  |
| Export: raw material, origin only, truncation, not logged                               | Met                                                                                                  |
| D-19 "nothing pruned unless scheduled", loop on `hasMore`                               | Met                                                                                                  |
| RR-20 cost (known limitations)                                                          | Met                                                                                                  |
| Q-05 "No migration is needed"                                                           | Met as **PENDING** with a visible note (F-9). It must be resolved, true or corrected, before release |
| RR-11 / S-R11 (server-only calls never on an unauthenticated route)                     | **Partly** (I-13-M1)                                                                                 |

**Must I-13-M1:** the upgrade notes say the new calls have "no HTTP route …;
the `authorize` policy is not consulted". That is accurate, but it does not
give the instruction that RR-11 and F-5 require. Add: "Never expose them on
a route without your own authentication, authorization and, for requests
from data subjects, identity verification ([privacy guide
§4](docs/guides/privacy.md#4-requests-from-the-people-in-your-crm))." The
same clause should be added to the export and erasure changesets (Should).

**Not a legal point, for the maintainer (Q-03):** whether a behavior change
of `crmDeleteContact` ships as a patch (D-18) is the maintainer's decision.
The text flags the change prominently, which is what the law-facing side
needs.

**Lift condition (3): met** once I-13-M1 lands. The Orchestrator may confirm
it without a further Legal pass. That closes the last Legal dependency of
condition (1) (P01). The Auditor confirms P01. Condition (4), T-CLAIMS and
T-EGRESS on the release commit, remains.

### 28.1 Condition (3) confirmed; IMP-09-R2 re-check (2026-12-06)

- **I-13-M1** is present in all three changesets ("Never expose …"),
  including the Should in the export and erasure changesets. **Lift
  condition (3) is met** (D-80).
- **IMP-09-R2 (`e0bd166`, `21b5fdf`): accepted.**
  - §5 now covers the six further veto points (user link and unlink, tag
    assign and unassign, deal link and unlink).
  - The §27.3 text is verbatim. The test it cites shows that a
    `beforeDelete` veto stops both delete calls and that erasure works once
    the veto is lifted, which supports the "hard stop that your erasure
    procedure can lift" advice.
  - The §27.2 Should ("technically readable and exportable") landed.
  - The F-10 recipe now unwraps `{ json }`, and its label names the wrapper.
    DX reports a runtime test; I did not run it. AUD-015-D08 and D09 are met
    on the legal side; the Auditor closes them.
  - §4 now correctly limits "server-only" to the export and erase calls.

VETO-LEG-001 remains **active**. The only conditions left are (1) the
Auditor's closure of P01 and (4) T-CLAIMS and T-EGRESS passing on the
release commit. When both are reported, I issue the lift decision with the
release commit hash.

## 29. IMP-11 review: scope purge (R-08, LEG-011) (2026-12-06)

Reviewed `docs/guides/scope-purge.md` at `8fac3d9` (prose; I did not run the
guide test).

**Verdict: accepted. No Must.** The guide states its limits honestly:

- it is not one transaction;
- no hooks run, no events are written and no notice goes to receivers;
- a write during the purge can leave rows, which the verification step
  finds;
- it is "information, not legal advice";
- it makes no compliance claim.

The "does not reach" list covers Better Auth data, delivered copies,
backups and replicas, and the deployer's own tables and copies.

**Processor framing: correct, with two precisions (Should).** GDPR
Art. 28(3)(g) obliges the processor to delete **or return**, at the
**controller's choice**, all personal data after the end of the services,
and to delete existing copies, unless Union or Member State law requires
storage. Suggested sentence: "If you run the CRM for that customer as its
processor, your contract usually requires you, at the customer's choice, to
return or delete its data at the end of the service and to delete existing
copies, unless a law requires you to keep them (GDPR Art. 28(3)(g))."

**Further Shoulds:**

- **Receivers (step 1 or 2):** the purge sends no notice. Before purging,
  give the customer (the controller) the list of webhook receivers from the
  delivery rows read in step 2, so it can tell them (Art. 19 is the
  controller's duty, §19).
- **Better Auth users (step 5):** "under your own rules" should add: "as the
  customer's processor, the end-of-service deletion usually covers users who
  belong only to that customer, too".
- **Backups (step 5):** add "State in your contract how long backups keep
  the data", because Art. 28(3)(g) also covers existing copies.

No new veto. R-08 is a Should and not a VETO-LEG-001 condition.

## 30. IMP-12 review: special categories, user-id residue, issue templates, restriction cascades (2026-12-06)

Reviewed at `a1e774e`:

- the privacy guide's new §2 and §10 text and the §5 cascade list;
- `.github/ISSUE_TEMPLATE/*`;
- the `SECURITY.md` paragraph.

I did not run the tests.

**Verdict: accepted, with one Must (d) and three Shoulds.**

**(a) LEG-015, special categories and children: accepted.** The
free-text locations are complete against the data inventory.

- **Should:** add criminal convictions and offences (GDPR Art. 10), which
  may only be processed under official authority or where Union or Member
  State law authorizes it. They reach a CRM through the same free text.

**(b) LEG-013 / R-12 / R-16, user-id residue and scrub: accepted.**

- The residue is named per built-in entry type.
- The recipe is labelled as direct row access.
- Stored events are stated as not rewritten and pruned instead.
- **Should:** say when to run it. The id alone is pseudonymous. Scrubbing
  matters where the id can still be linked to the person, for example in
  your logs, backups or another system. Running the scrub is your decision,
  and it alters an otherwise unchanged timeline. Without this, deployers
  may think it is always required, or never.

**(c) R-17, issue forms and SECURITY.md: accepted.**

- **Should:** `blank_issues_enabled: true` lets a reporter skip the form,
  including its personal-data warning and checkbox. Set it to `false`, or
  rely on the `CONTRIBUTING`/`SECURITY.md` text and accept that gap.

**(d) Deleting the `processing_restricted` definition: yes, warn more
strongly (Must).** It is more serious than the other cascades:

1. It removes the restriction mark from every contact at once. The outreach
   segment of §5 filters on `isNull`, so restricted contacts silently
   re-enter outreach.
2. The same holds for the `marketing_objection` definition. Deleting it
   puts every contact that objected to direct marketing back into marketing
   segments. That would breach Art. 21(3), whose "shall no longer be
   processed" is unconditional.

**Required text** (§5, next to the cascade list, emphasized). Adjust the
wording, not the content:

> **Never delete the `processing_restricted` or `marketing_objection`
> attribute definitions while they are in use.** Deleting a definition
> deletes its values from every contact: restricted contacts and people who
> objected to direct marketing then fall back into your outreach segments,
> silently. Grant `attribute:delete` only to administrators, and if you
> retire these flags, move them to their replacement first.

No new veto. These items are Shoulds in the register (R-11, R-12, R-16,
R-17) and not VETO-LEG-001 conditions. The (d) text is a Must for the
correctness of the guide's own recipe.

### 30.1 I-12-M1 wording and the send check (2026-12-06)

1. **DX's wording is accepted.** It is more accurate than mine. The silent
   path is the send check, which lets former objectors and restricted
   contacts through immediately. A saved segment fails with
   `409 SEGMENT_INVALID` until its filter changes or the flag is defined
   again, and then includes them. The content of the Must is unchanged:
   never delete the two definitions while in use, `attribute:delete` for
   administrators only, and migrate before retiring.
2. **IMP-09-F3: agreed.** Under Art. 18(2) a restricted contact may, apart
   from storage, be processed only on the listed grounds, and marketing is
   not one of them. The send check must therefore refuse it, whatever the
   consent. That is a gap in a recipe I accepted (§27.2, §28.1), now
   corrected. Nothing more is needed beyond the test assertion. The guide's
   lead sentence should say "Check the flags", in the plural, so it covers
   restriction as well as objection; it already does.

### 29.1 Scope purge after AUD-015-D10 and D11 (`fd5f304`, 2026-12-06)

The new text is accepted, and it corrects a basis of my §29 acceptance.

- §29 relied on "verification catches leftovers". On databases without
  foreign-key cascades, an orphaned link row written during the purge is
  not found by the check or by a rerun. The guide now says stopping all
  writes is **required**, and why. That is accurate. An orphaned link row
  holds ids only (§21 inventory: `crmContactTag`, `crmDealContact`), so the
  residue is pseudonymous. The instruction is still right.
- D10 (paging): before the fix, the rows returned to a customer, and the
  recipient list, were silently cut at 100 rows. Under Art. 28(3)(g) that
  would have been an incomplete return, and under Art. 15(1)(c) an
  incomplete recipient list. This is now fixed.
- IMP-09-F3 is in the send check (§30.1).

## 31. Maintainer decisions D-100: legal pre-check (2026-12-06)

The Orchestrator asked whether any decision in D-100 (`ff0047b`) raises a
legal concern before DX writes the text. None of the decisions is
objected to. One decision (Q-03 D) needs a documentation Must, and several
need wording guards. Source checked: `src/modules/contacts/service.ts`
(the `crmEraseContact` recovery path).

### 31.1 Q-03 D: `reason?: "erasure"` on `contact.deleted`

The field itself is acceptable. It helps a controller tell recipients of
an erasure (GDPR Art. 17(2), Art. 19) without a new event type, and it
reveals no more than the event already does.

**Concern.** Receivers may read a missing `reason` as "this was not an
erasure, the data may be kept". That reading is wrong in three cases:

1. A controller can answer an erasure request with `crmDeleteContact` and
   handle the remaining records itself; the event then has no `reason`.
2. If a contact was deleted with `crmDeleteContact` and its
   `contact.deleted` event is still stored, a later `crmEraseContact`
   finds that event and records no new one (`service.ts`, recovery path:
   `if (!stored)`). Receivers never see `reason: "erasure"` for that
   contact.
3. A receiver that was not subscribed when the event was recorded never
   gets it (A04-M1).

**R-31-M1 (Must, docs: erasure guide, webhooks guide, changeset).** State
that `reason: "erasure"` means only that the event was recorded by
`crmEraseContact`. Its absence does not mean that the receiver may keep
the contact's data, nor that no erasure request exists. Telling recipients
of an erasure remains the controller's duty (Art. 19); the field is a
help, not a notification under that article. Name case 2.

**R-31-M2 (Must, docs and types).** Never describe a `contact.deleted`
without `reason` as "not erased" or "soft"; never describe
`crmDeleteContact` as complete erasure (maintainer, Q-03 A). Describe the
field as optional and absent on every other path, so receivers built for
0.1.4 keep working.

**R-31-S1 (Should, technical: for DX and the Auditor, not a legal
requirement).** Consider whether case 2 should record a second
`contact.deleted` with `reason: "erasure"`. This is a design decision, not
mine; R-31-M1 is sufficient without it.

### 31.2 Q-03 A: delete versus erase wording

Accepted. Wording guard: `crmDeleteContact` also erases the contact's
stored events, so "pending contact events may not be delivered" applies
to both calls. Write "after a contact is deleted or erased", not "after
erasure", where the sentence covers both.

### 31.3 Q-03 B: retention values

Accepted; this matches §22 and D-19. Guards: the values stay "recommended
starting point, not mandatory; no law fixes a period" (current
`retention.md` wording), and no text may imply that using them makes a
deployment compliant.

### 31.4 Q-03 C: no first-class consent

Accepted. This matches the §27 P5 blocks. Musts for IMP-17:

- Keep the four concepts apart: legal basis (Art. 6), marketing consent or
  permission (Art. 7; for e-mail also national rules such as § 7 UWG in
  Germany, § 174 TKG 2021 in Austria, Art. 3(1)(o) UWG in Switzerland),
  communication preferences, and evidence and history of consent or
  withdrawal.
- State that a mutable custom attribute is not, on its own, evidence of
  consent under Art. 7(1): it holds the current state, not who consented
  to what text, when and how, or when consent was withdrawn. The deployer
  keeps that evidence elsewhere.
- Under CCPA/CPRA, an opt-out of sale or sharing is not consent and is not
  stored by the CRM; do not suggest otherwise.

### 31.5 Q-04: re-enable warning

Accepted. Guards: the warning is advisory; A04-M1 (docs) remains the
Must. The warning text must not say that the receiver "will be notified"
or "is compliant" once subscribed. Suggested text:
`webhook <id> is enabled and receives contact data, but is not subscribed
to "contact.deleted": it is not told when a contact is deleted or erased`.
The upgrade note must tell operators to review v0.1.4 subscriptions by
hand (maintainer).

### 31.6 Q-05: outbox index and migration

Accepted. Legal relevance is limited to release text:

- "No migration is needed" must disappear from every file. That is now a
  check for VETO-LEG-001 condition (4) (T-CLAIMS).
- Until the migration has run, erasure and export still work but are not
  faster. The upgrade notes must say so; the L-M1 and L-M2 texts (§22)
  stay true and stay in.
- Do not claim the index makes erasure "fast" or "scalable" beyond what
  the measurements in IMP-15 show. The index orders by scope and time; it
  does not find a contact's events, so erasure still reads the scope's
  whole outbox unless IMP-15 shows otherwise.

### 31.7 ADR 0038 and release authorization

ADR 0038: accepted in principle. It must carry R-31-M1 in substance, and
replace the "no schema change" constraint with the index.

Lifting VETO-LEG-001 does not authorize a release. The maintainer has
authorized a draft PR only (no merge, tag, publish or announcement). My
lift decision will say so.

No veto change. VETO-LEG-001 condition (4) is unchanged.

## 32. IMP-15 release text review: outbox index (Q-05, D-104) (2026-12-06)

Reviewed at `4065252` (IMP-15 commit `86bb47b`): `docs/guides/upgrading.md`
(new), the changesets `contact-data-export`,
`contact-delete-erases-webhook-events` and `upgrade-notes-0-1-5`, erasure
guide §9, and `docs/architecture/better-auth-compatibility.md` (1.6
limitations). Evidence read: `.coordination/v0.1.5/impl/IMP-15.md` §8.

**Verdict: accepted, with one Must (R-32-M1).** The Q-05 item of my
VETO-LEG-001 condition (4) ("No migration is needed" resolved) is **met**:
the phrase is gone from `src`, `docs/guides`, `docs/architecture`,
`docs/adr`, `README.md` and `.changeset`, and it is replaced by an accurate
migration path.

### 32.1 Checked against §31 and T-CLAIMS

| Check                                                 | Result                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| No "fast" or "scalable" claim                         | Met. "not faster" before the index; "No duration is promised"; "never instant"                                 |
| Measurements labelled                                 | Met. "One machine, one run per row, not a benchmark"; MongoDB's tainted run footnoted                          |
| MongoDB "little difference"                           | Met. Stated, with the reason (same 6,800 reads)                                                                |
| Index does not find a contact's events (§31.6)        | Met. "The scan still reads every stored event of the scope" (upgrading guide, §9, changesets)                  |
| Works before the migration, not faster (§31.6)        | Met in all three changesets, the upgrading guide and §9                                                        |
| Better Auth 1.6 guard (D-104 reply)                   | Met. "Installing 0.1.5 on Better Auth 1.6 does not create it", in bold, and in the upgrade notes               |
| RR-21 pre-existing, tested manual step, no workaround | Met. "already happens with 0.1.4"; "tested manual step"; "No workaround for the older indexes has been tested" |
| L-M1, L-M2, L-M3 (§22) still present                  | Met in §9 and the upgrade notes' known limitations                                                             |

### 32.2 R-32-M1 (Must): the per-scope cost statement is incomplete without the index

Erasure guide §9 and the upgrade notes say an erasure's time grows "with
the number of events the scope retains". IMP-15 §8 Setup A measured one
scope of 10,000 events inside a 200,000-row table (20 scopes) **without**
the index: 145 s on MySQL and 13.7 s on PostgreSQL. §9 quotes about 10 s
and 1.2 s for a database holding one scope of 10,000. IMP-15 calls the two
shapes different and does not isolate the cause (other scopes in the same
table, timestamp ties, or the target's event count).

That matters legally: a deployer plans an erasure or access request within
one month (GDPR Art. 12(3)) from the figures we publish. A service
provider with many customers in one database reads "10,000 per scope" and
underestimates the cost by an order of magnitude on MySQL, until the index
exists. On Better Auth 1.6, and on MySQL databases hit by RR-21, that lasts
until the deployer runs the manual step.

**Text required** in erasure guide §9 (after the L-M1 sentence or in the
index paragraph) and, in short form, in the upgrade notes' first known
limitation:

> Without the index, the time can also depend on the other scopes stored in
> the same table: one scope of 10,000 events in a table of 20 scopes took
> 145 s on MySQL and 14 s on PostgreSQL (one run each, see the
> [upgrading guide](upgrading.md#what-was-measured)), against about 10 s
> and 1.2 s above. If several customers share one database, create the
> index before you rely on these figures.

The wording may change; the content may not: (1) without the index the
figures above are not an upper bound when other scopes share the table,
(2) the 145 s figure, labelled as one run, (3) the advice to create the
index first in a shared database. Do not state a cause that IMP-15 has not
shown.

### 32.3 Shoulds

- **R-32-S1.** Upgrade notes, warning-log bullet: "Such a webhook is not
  told when the contact is erased" → "is not told when the contact is
  deleted or erased" (§31.2 guard). The same applies to the warning text
  under IMP-16.
- **R-32-S2.** The `crmEraseContact` bullet of
  `contact-delete-erases-webhook-events` ("stores `contact.deleted` if
  none exists") must change with IMP-04 and D-105 (a second event with
  `reason: "erasure"`). I will check it under IMP-04 and IMP-17.

### 32.4 Quotes of "No migration is needed" in this register

Four lines quote the phrase: §23.2 (line ~1790), §24 (~1860), §28
(the table row, ~2300) and §31.6. They record what earlier text said and
what I required at the time; rewriting them would falsify this record.
They stay. This section records that the requirement is met. The register
is not release text: the npm package ships `dist`, `README.md`, `LICENSE`
and `CHANGELOG.md` only (`package.json` `files`). T-CLAIMS may exclude
`docs/legal/privacy-requirements-v0.1.5.md` and `.coordination/` from the
"No migration is needed" check, and must include everything else.

No veto change. VETO-LEG-001 stays ACTIVE; condition (4) still waits on
T-CLAIMS and T-EGRESS on the release commit, after IMP-04, 16, 17 and 18
and R-32-M1.

### 32.5 IMP-15-F1 (`e4b2aba`, 2026-12-06)

**R-32-M1 met.** Erasure guide §9 has all three required points, and
states no cause:

- a bold lead saying the figures are not an upper bound when other scopes
  share the table;
- 145 s on MySQL and 14 s on PostgreSQL, one run each, in a 20-scope table
  of 200,000 events;
- the advice to create the index first in a shared database.

The upgrade notes' first known limitation carries the short form and cites
§9 and the upgrading guide.

**R-32-S1 met.** The warning-log bullet now reads "not told when the
contact is deleted or erased".

R-32-S2 moves to IMP-04. No veto change.

## 33. IMP-04 review: `reason: "erasure"` on `contact.deleted` (2026-12-06)

Reviewed at `c477cde` (commit `221cc6f`): erasure guide §4 (the new
subsection) and §7, `docs/guides/webhooks.md`,
`docs/architecture/contacts.md`, `.changeset/contact-deleted-erasure-reason.md`,
the upgrade-notes bullet, the `crmEraseContact` bullet of
`contact-delete-erases-webhook-events`, and the `src/core/events.ts`
docblock. Checked against D-100 Q-03 D, D-105, §31 and R-32-S2.

**Verdict: accepted. No Must.**

| Requirement                                                | Result                                                                                                                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-31-M1: `reason` means only "recorded by crmEraseContact" | Met in every reviewed file                                                                                                                                                   |
| R-31-M1: absence ≠ data may be kept, ≠ no request          | Met in the changeset, the upgrade notes, §4, the webhooks guide, contacts.md and the `events.ts` docblock                                                                    |
| R-31-M1: Art. 19 duty stays with the controller            | Met (changeset, §4, webhooks guide); §4 adds receivers that are not subscribed                                                                                               |
| R-31-M1: name case (b)                                     | Met, as it now behaves under D-105: a second event with `reason`, once, in either order, with the two tests cited                                                            |
| R-31-M2: never "not erased" or "soft"                      | Met. §4 says a `contact.deleted` without `reason` "is no weaker signal"                                                                                                      |
| R-31-M2: optional, absent elsewhere, 0.1.4-compatible      | Met. Key missing, not `null`; type change noted for exact key checks                                                                                                         |
| Q-03 A: `crmDeleteContact` not complete erasure            | Met (§4: "not a complete erasure on its own", citing activity records)                                                                                                       |
| R-32-S2                                                    | Met. The `crmEraseContact` bullet now says "with `reason: \"erasure\"` unless one with that reason exists"                                                                   |
| `events.ts` docblock                                       | **Confirmed.** "Its absence does not mean that the data may be kept or that no erasure request exists" is accurate and sufficient for a type comment; it points to the guide |

Data minimisation: `reason` adds one constant and no personal data; the
erasure matcher still classifies `contact.deleted` as ids only.

### 33.1 Shoulds

- **R-33-S1.** The changeset, the upgrade notes and the webhooks guide say
  "treat the one with `reason` as the erasure signal". Read alone, that
  could suggest the event without `reason` asks for nothing. §4 rules this
  out ("no weaker signal"), so this is not a Must. Better: "handle both;
  the one with `reason` is not an error".
- **R-33-S2.** Webhooks guide: "first without `reason` and later with it,
  in either order" contradicts itself. Drop "first" and "later".

No veto change. IMP-04 is accepted from the legal side.

### 32.6 Hold on §32.5 after Auditor R28 (D15–D17) (2026-12-06)

**§32.5 "R-32-M1 met" is suspended** until IMP-15-F2 is re-reviewed.

- **D17.** The Auditor found that Setup A's 145 s comes from `createdAt`
  ties (3 events per second in the seeded data), not from other scopes in
  the table. With unique timestamps the same 20-scope table, without the
  index, erased in 485 ms on PostgreSQL and 4,132 ms on MySQL. The F1 lead
  ("not an upper bound when other scopes share the table") therefore
  implies a cause that is wrong. I accepted it although §32.2 said "do not
  state a cause that IMP-15 has not shown". That was my review error, and
  I record it here.
- **D15.** "Little difference on MongoDB", which §32.1 marked met, relied
  on a run that was not clean. A clean run gives about 70 s without the
  index against 9 s with it. The claim must go.
- **D16** (MySQL `scopeId` column length, 191 on a fresh database against
  255 on an upgraded one) has no privacy impact.

**R-32-M1 restated for F2.** The purpose is unchanged. The content now has
four points:

1. The published figures are not an upper bound.
2. The 145 s MySQL figure is labelled as one run, with its data shape.
3. The cause is stated as shown: many events with the same `createdAt`
   second. The text must also say that ordinary use produces such ties
   (imports, bulk updates, batch jobs), so a deployer cannot assume its
   data has none.
4. Create the index first, before relying on the figures. This applies in
   any database, not only shared ones, since the cause is not sharing.

Also: corrected MongoDB figures, with no "little difference".

**Risk id.** The MySQL 1.6→1.7 migration risk that §32 calls "RR-21" is
RR-31 (D-114). RR-21 is the unverified-citations risk. The §32 text
stays as written; this note corrects the reference.

## 34. IMP-16 review: re-enable warning (Q-04) (2026-12-06)

Reviewed at `622f896` (commit `7cc1611`): `src/modules/webhooks/service.ts`
(warning text and branch), `.changeset/webhook-erasure-subscription-warning.md`,
the upgrade-notes bullet, `docs/guides/webhooks.md` and erasure guide §4.
Checked against D-100 Q-04, §31.5 and R-32-S1.

**Verdict: accepted. No Must.**

| Requirement (Q-04, §31.5)                          | Result                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Keep the A04-S1 warning                            | Met. The create/update text now says "deleted or erased" (R-32-S1)                                                 |
| Warn on re-enable without changed subscriptions    | Met (`service.ts` line ~281; test "warns once, with the webhook id only, when a disabled webhook … is re-enabled") |
| No personal data, URL or secret in the warning     | Met. Re-enable variant: webhook id only; create/update: id and event names                                         |
| Never add `contact.deleted` silently; never reject | Met, and stated in the changeset, upgrade notes, webhooks guide and §4                                             |
| Upgrade docs: review v0.1.4 subscriptions by hand  | Met: "checked only when they are re-enabled or their events are updated: review … by hand"                         |
| Advisory only; A04-M1 (docs) stays the Must        | Met. Docs still state who is and is not told                                                                       |
| No promise of compliance in the text               | Met. The text is my §31.5 suggestion; it states a fact, not a remedy's effect                                      |

**Observation (no requirement).** The branch fires on any update with
`enabled: true` and no `events`, including one sent to a webhook that is
already enabled. The docs say "re-enables a disabled webhook". This only
errs towards more warnings, which is harmless for an advisory log. Whether
to match the docs exactly is a technical choice for DX and the Auditor.

No veto change. IMP-16 is accepted from the legal side.

### 34.1 Correction to the §34 observation (2026-12-06)

My §34 observation was wrong. `update.enabled` is set only when the
requested value differs from the stored one (`service.ts` line 246), so the
re-enable warning fires only for a webhook that was disabled. The docs'
"re-enables a disabled webhook" is accurate. Checked in the source.

### 33.2 IMP-04-F1 (`ade303f`, 2026-12-06)

- **R-33-S1 met.** The text now reads "handle every one of them: the one
  with `reason` is not an error, and the one without it is not a request
  to keep the data". That states R-31-M1 positively. The upgrade notes use
  the short form, which is enough next to their "absence does not mean the
  data may be kept".
- **R-33-S2 met.**
- **D18.** "Nothing more" is now limited to the time the event with
  `reason` stays stored, and the text says "more than once". This is
  accurate.

No veto change.

### 32.7 IMP-15-F2 (`9ec180f`, 2026-12-06): R-32-M1 met

I re-reviewed the restated R-32-M1 (§32.6) in the upgrading guide ("What
was measured"), erasure guide §9 and the upgrade notes' first known
limitation.

1. **Not an upper bound.** Met, as a bold lead in §9 and the opening
   sentence of "What was measured".
2. **145 s, one run, with its data shape.** Met. The text gives 20 × 10,000
   rows and every `createdAt` shared by three events, stored exactly equal.
3. **Cause as shown, and ties in ordinary use.** Met. Ties are named as the
   cause, with the read counts (about 6,800 against about 100). The text
   says "imports, bulk updates and batch jobs … do not assume that your
   outbox has none". The unique-timestamp run rules out the other scopes
   as the cause, which corrects the F1 text.
4. **Index first, on every database.** Met. The text adds that even with
   the index the time grows with the number of events and with the ties,
   and that no duration is promised.

Also checked:

- "Little difference" is gone everywhere. The MongoDB row is the
  Auditor's clean, labelled run (about 68–70 s without the index, 9 s
  with it). That corrects my §32.1 tick.
- On Better Auth 1.6 with MongoDB, the text states plainly that no index
  exists and gives the `mongosh` step.
- No internal RR ids remain in the release docs.

**For the Auditor, not a legal requirement.** §9 says its own figures
"were measured with few `createdAt` ties". I have not verified that
against the seed of those earlier runs.

§32.5 is replaced by this section. The IMP-15 release text is accepted
from the legal side. No veto change.

## 35. IMP-17 review (Q-03 A/B/C docs) and IMP-15-F3 decision (2026-12-06)

### 35.1 IMP-17 (`68ecd6d`): accepted, no Must

- **Q-03 A.** Erasure guide §3 now says "After a contact is deleted or
  erased, its pending events may not be delivered" (my §31.2 guard).
  "Complete erasure" appears only in §4: "`crmDeleteContact` … is not a
  complete erasure on its own" (`grep`, guides, architecture, changesets,
  README).
- **Q-03 B.** `retention.md` meets every point. "Nothing is pruned unless
  you schedule it" is both a heading and bold. Dead letters are kept
  "indefinitely". The text says "loop until `hasMore` is `false`". It
  gives 30 days and at most 90 days, with `failedOlderThanSeconds ≥
  olderThanSeconds`, as a recommended starting point, adding "no law fixes
  a period, and using them does not by itself make your retention lawful"
  (§31.3 guard). The plugin defaults are stated correctly and unchanged.
  The Q-03 marker is removed.
- **Q-03 C.** Privacy guide §5 keeps the four concepts apart (Art. 6;
  Art. 7 with national e-mail rules, cited at line ~234: UWG-DE § 7,
  TKG-AT § 174, UWG-CH; preferences "are not consent"; evidence and
  history). "A custom attribute is not, on its own, evidence of consent
  (GDPR Art. 7(1))". The text adds a point I had not asked for: timeline
  entries are deleted with the contact, so they are not a complete record
  either. That is correct and welcome. On CCPA/CPRA: "an opt-out of sale
  or sharing is not consent, and the CRM does not store it" (§31.4).

The only remaining PENDING marker is ADR-0038 (IMP-18).

### 35.2 IMP-15-F3: R-32-M1 point (3) adjusted

DX's probe (`impl/imp15/ties.test.ts`, `4bab97c`) shows two things. First,
my §32.6 wording ("many events with the same `createdAt` second") points
the wrong way: small tie groups spread through the outbox are what cost
reads (k = 2: 10,199 reads; k = 200: 249; unique: 100). Second, §9's "few
ties" claim is false (its seed wrote batches of 200 with one timestamp).
I accepted both texts, so I correct my own requirement.

**Decision: F3 is approved as DX proposes.** Point (3) of R-32-M1 now
reads: the cause is stated as shown, which is `createdAt` values tied in
small groups throughout the outbox. The text says that ordinary use
produces such ties, so a deployer cannot assume its outbox has none.
Points (1), (2) and (4) are unchanged.

Conditions on the wording (purpose of the Must):

- Keep "do not assume your outbox has none" and "create the index before
  you rely on any of these figures, on every database".
- Do not suggest that large batches are safe or that deployers should
  shape their writes to avoid small ties. Deployers do not control the
  tie pattern, and the probe is one run on SQLite. Label the figures as
  that.
- §9's seed sentence ("groups of up to 200") replaces "few ties" in full.

No veto change.

## 36. IMP-18 review: ADR 0038 Accepted (2026-12-06)

Reviewed at `94db64c` (commit `b5c7db5`): `docs/adr/0038-contact-erasure-contract.md`.

**Verdict: accepted. No Must.** No PENDING marker remains in `docs`, `src`,
`README.md` or `.changeset`. A `grep` finds only the error code
`WEBHOOK_DELIVERY_PENDING` and quotes in this register.

| Requirement                                       | Result                                                                                                                                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-31-M1 in substance (§31.7)                      | Met in decision 6, with every element: set only by `crmEraseContact`; absence ≠ keep, ≠ no request; Art. 19 stays with the controller; "a help, not a notification"; unsubscribed receivers; two events in either order; another one after pruning |
| R-31-M2: never "not erased" or "soft"             | Met                                                                                                                                                                                                                                                |
| Q-03 A: `crmDeleteContact` not a complete erasure | Met (decision 1)                                                                                                                                                                                                                                   |
| Erasure precedence, check-to-send window          | Met (decision 2, AQ-02 test cited)                                                                                                                                                                                                                 |
| No-schema-change constraint replaced (§31.7)      | Met: one index (decision 7), "not faster" before it                                                                                                                                                                                                |
| Index does not find the contact's events (§31.6)  | Met (Consequences), with the tie dependence referred to §9                                                                                                                                                                                         |
| Q-04 warning advisory                             | Met (decision 8, and in the alternatives)                                                                                                                                                                                                          |
| §26.2 edge sentence (best-effort leftovers)       | Kept verbatim                                                                                                                                                                                                                                      |
| Deployer responsibilities                         | Listed: pruning, subscriptions and other recipients, the index on 1.6, data outside the CRM                                                                                                                                                        |

### 36.1 Shoulds

- **R-36-S1.** Decisions 1 and 3 call `crmEraseContact` "the complete
  operation". That matches the maintainer's wording ("the complete
  server-only operation"), and decision 5 lists what it does not reach.
  But the sentence can be quoted alone. Better: "the CRM's complete
  erasure operation; it does not reach what decision 5 lists, and with
  `activityRecords: \"keep\"` it keeps that text".
- **R-36-S2.** Add to the deployer responsibilities: "never expose
  `crmEraseContact` or `crmExportContactData` without your own
  authentication, authorization and, for requests from data subjects,
  identity verification". I-13-M1 is met in the changesets and guides,
  so this is only for completeness of the ADR.

The MySQL `scopeId` length (191 characters on a fresh database) has no
privacy impact.

No veto change. All implementation packages are now accepted from the
legal side. VETO-LEG-001 condition (4) waits only on IMP-15-F3 as landed
and on T-CLAIMS and T-EGRESS on the release commit.

### 35.3 IMP-15-F3 as landed (`c9396eb`, 2026-12-06): accepted

I checked the upgrading guide ("Why ties matter"), erasure guide §9, the
upgrade notes line 18 and ADR 0038 against the §35.2 conditions:

- **Both required sentences kept.** "Do not assume … your outbox has
  none" and "create the index before you rely on any of these figures, on
  every database" are present in all three texts.
- **Nothing suggests large batches are safe.** Only k = 1, 2, 3 and 10 are
  given; the k = 50 and k = 200 counts are not shown, and there is no
  advice to shape writes.
- **Labelled.** The text says "one run on SQLite", with the evidence file
  cited.
- **"Few ties" fully replaced** by the seed sentence. A `grep` for "few
  ties" and "many events share" finds nothing.
- **Points (1), (2) and (4) unchanged.**

ADR 0038 changes in the same commit:

- The consequences use the F3 cause.
- Decision 7 adds that Better Auth 1.6 with MongoDB creates no index, and
  that the MySQL 1.6→1.7 migration fails and applies nothing; in both
  cases the deployer creates the index by hand.

Both are accurate and match the upgrading guide. They do not affect my
§36 acceptance.

**R-32-M1 is closed.** No veto change. VETO-LEG-001 condition (4) now
waits only on T-CLAIMS and T-EGRESS on the release commit. R-36-S1 and
R-36-S2 (IMP-18-F1) are Shoulds and do not block.

### 35.4 How the "No migration is needed" check is covered (2026-12-06)

The Orchestrator reported that T-CLAIMS (`tests/unit/claims-guard.test.ts`)
does not check this phrase. It scans for compliance and certification
phrases only. My §32.4 and §35.3 had assumed otherwise. A `grep` at
`e24b07b` finds the phrase only in this register.

**Accepted remedy (IMP-19).** Add a guard to T-CLAIMS: the exact phrase,
case-insensitive, must not appear in any file T-CLAIMS scans, with only
this register excluded (`.coordination/` is not scanned). The guard gets a
positive and a negative fixture, and the Auditor checks it.

Two coverage points I need:

- The scan must include `CHANGELOG.md` as it exists on the release commit,
  after the changesets are applied. It is already in the scan list.
- The exclusion is this one file, not all of `docs/legal`, so that
  `docs/legal/data-inventory.md` is covered.

The guard passing on the release commit then satisfies the Q-05 part of
VETO-LEG-001 condition (4).

### 35.5 IMP-19 scope and release-commit procedure (2026-12-06)

`CHANGELOG.md` line 56 has "no migration is needed" in the 0.1.3 entry.
That is accurate history and must stay. I accept the Orchestrator's
IMP-19 scope:

- `CHANGELOG.md` is checked only from the top to the first `## 0.1.4`
  heading.
- The only excluded path is this register.
- Four fixtures cover it.

I also accept the procedure:

- (a) Run the full suite on the release-candidate commit.
- (b) In a throwaway worktree of the same commit, run `changeset version`,
  then T-CLAIMS, T-EGRESS and IMP-19 against the generated CHANGELOG.
  Nothing from (b) is committed, because the version bump is not
  authorized.
- (c) Send me both outputs with the commit hash.

Two conditions:

- **The lift decision names that commit hash.** Any later change to
  release text (`README`, `CHANGELOG`, `.changeset`, `docs/**`,
  `SECURITY.md`) or to outbound-traffic code needs a fresh (a)–(c) run
  before the lift applies to it.
- **The `## 0.1.4` boundary must fail closed.** If the heading is missing,
  the guard checks the whole file instead of passing.

### 36.2 IMP-18-F1 (`80305c5`, 2026-12-06)

R-36-S1 and R-36-S2 are met as I suggested. Decisions 1 and 3 now say
"the CRM's complete erasure operation", with its limits (what decision 5
lists, and `"keep"`). The deployer responsibilities now include the
I-13-M1 sentence, linked to privacy guide §4. No veto change.

### 35.6 IMP-15-F4 (`9de3c25`, 2026-12-06): accepted

- **D20.** The mechanism sentence now reads "a page costs about two reads
  per tie group in it", in both the upgrading guide and §9. That is
  consistent with the k = 2 figure. The seed text now reads "created within
  one or a few milliseconds".
- **§35.2 conditions kept.** A `grep` finds each required sentence once in
  each of the three texts. The probe figures, the "one run on SQLite"
  label and the 145 s figure are unchanged, and nothing suggests large
  batches are safe.
- **Two new known limitations** (tied sort values in every list since
  0.1.4; scope ids over 191 characters on MySQL). Both are stated as
  limitations with no fix promised. Neither has privacy impact, and
  neither makes a compliance claim.

No veto change. This was the last planned text change. VETO-LEG-001 now
waits only on the release-commit run (a)–(c) of §35.5.

## 37. VETO-LEG-001: lift decision (2026-12-06)

**Decision: VETO-LEG-001 is LIFTED for commit
`624ba54a800e4bf7873fc9ca7579ac5df3caa714`** (head of
`feature/v0.1.5-privacy-compliance`, draft PR #41), on the terms below.

### 37.1 Conditions

| #   | Condition (§18.7, restated)                                     | Status and evidence                             |
| --- | --------------------------------------------------------------- | ----------------------------------------------- |
| 1   | Auditor closes AUD-015-P01 / P08                                | **Met**: Auditor R23                            |
| 2   | IMP-08 erasure contract passes Legal review                     | **Met**: §26.1, D-63                            |
| 3   | IMP-13 changeset and upgrade notes pass Legal review            | **Met**: §28, D-80; later release text: §31–§36 |
| 4   | T-CLAIMS and T-EGRESS pass on the release commit; Q-05 resolved | **Met**: §37.2                                  |

### 37.2 Evidence for condition (4)

- **Orchestrator run (§35.5 steps a–c).**
  - (a) A detached worktree of `624ba54`: the full suite passed (2,967
    tests, 21 skipped, no type errors), and so did T-CLAIMS with T-EGRESS
    (154 of 154).
  - (b) A second throwaway worktree after `changeset version`, with the
    generated CHANGELOG (`## 0.1.5` at line 3): T-CLAIMS with T-EGRESS
    passed, 154 of 154. Nothing was committed and there is no version bump
    on the branch.
- **My own check.** I ran `tests/unit/claims-guard.test.ts` and
  `tests/unit/egress-guard.test.ts` on a tree whose only difference from
  `624ba54` is this register (`git diff --stat 624ba54 HEAD`), and the
  guard excludes the register. Result: 2 files and 154 tests passed, no
  type errors. All IMP-19 cases passed, including the fail-closed fixture,
  `docs/legal/data-inventory.md` being covered, and the register exclusion.
  A `grep` finds "No migration is needed" only in the accurate 0.1.3
  CHANGELOG entry, in the test file and in this register.
- **Package contents** (DX, `pnpm pack --dry-run`): `CHANGELOG.md`,
  `LICENSE`, `package.json`, `README.md` and `dist/*`. This register and
  `.coordination/` are not shipped.

### 37.3 What this decision does not do

1. **It does not authorize a merge, tag, npm publish, publication or
   announcement.** The maintainer has authorized a draft PR only (D-100).
   A release needs the maintainer's own decision.
2. **It covers only `624ba54`.** Under the standing rule (§35.5), any
   later change needs a fresh run of steps (a)–(c) before this lift
   covers it. That means changes to `README.md`, `CHANGELOG.md`,
   `.changeset/`, `docs/**`, `SECURITY.md`, or to code that sends data
   out.
3. **It does not replace other gates.** CI run 47702392188, the adapter
   matrix (PostgreSQL 16, MySQL 8.4, MongoDB 7) and the Auditor's verdict
   on IMP-15-F4 were still pending when this was written. This decision
   does not depend on them, and it does not vouch for them. If any of them
   leads to a change in release text or egress code, point 2 applies.
4. **It is not a statement that the product, or any deployment, is
   legally compliant.** It says only that the release materials of
   `624ba54` meet the testable requirements in this register. Whether a
   deployment complies depends on how the deployer uses it: legal basis,
   retention periods, recipients, identity checks, contracts, and data
   outside the CRM (see the deployer responsibilities in ADR 0038 and the
   guides). Applicability of GDPR, BDSG, DSG-AT, DSG-CH and CCPA/CPRA has
   to be decided per deployment.
5. **It is not legal advice.** Citations marked `[u]` in the guides are
   not verified against official sources (risk RR-21). The open questions
   Q-L-01 to Q-L-07 (`10-legal-assessment.md`) remain open. Before
   publishing, the maintainer should have qualified counsel review the
   guides' legal statements, at least `docs/guides/privacy.md` §1–§5 and
   the `[u]` citations.

### 37.4 Other vetoes

- **VETO-LEG-002** (telemetry or any new outbound transmission the
  deployer has not configured) stays **armed, not triggered**. T-EGRESS
  passes at `624ba54`. Any change to egress code triggers it for review.
- No new veto is raised.

### 37.5 Status after CI run 47702392188 failed (2026-12-06)

The Orchestrator reports that `624ba54` will not be the release candidate.
The "Better Auth 1.6.0" CI job failed: 90 tests in 12 files. The cause so
far looks like test gating, with the new suites not switching to
best-effort mode on Better Auth 1.6. T-CLAIMS, T-EGRESS and IMP-19 passed
in that job.

- §37 stays as written. It covers `624ba54` only (§37.3 point 2), so it
  does not cover the new candidate.
- **For the new candidate commit:** a fresh run of steps (a)–(c), then a
  new short decision naming that hash. If the change is test-only, I need
  only to confirm the diff and the run. If it changes release text or a
  documented recipe, for example because a recipe fails on Better Auth
  1.6, I review that text first.
- Until then, VETO-LEG-001 counts as **not lifted** for any commit other
  than `624ba54`, and `624ba54` is not a candidate.

### 37.6 Clarifying which later commits the lift covers (2026-12-06)

§37.3 point 2 and §37.5 can be read differently, and the Orchestrator's
D-136 reading ("test-only fixes do not trigger term 2") falls between
them. To settle it:

- The lift extends to a later commit **without a new review** only if its
  diff against `624ba54` touches nothing but `tests/**`,
  `.coordination/**` and `docs/legal/privacy-requirements-v0.1.5.md`. I
  still confirm that commit by hash, which is a check of the diff, not a
  review.
- A change to anything under `src/` needs my look before the lift covers
  it, not only a change to egress code. Erasure and export behaviour is
  what the guides describe, so a change to it (for example a fix for the
  MySQL erasure-hook timeout) can make release text untrue even when no
  text changes.
- A change to release text or egress code needs a fresh run of steps
  (a)–(c) and a review, as before.

## 38. Ruling: failure inside the best-effort "transaction" step after the contact delete (2026-12-06)

**Observation (DX, not yet reproduced).** In `"best-effort"` mode, on an
adapter without transactions, suppose the event erasure fails in the step
that would be the transaction, after the contact row is deleted. Then:

- `crmEraseContact` returns `500 CONTACT_ERASURE_FAILED`, and the contact
  is gone.
- The `afterDelete` hooks and the in-process `contact.deleted` handlers do
  not run.
- A retry completes the outbox erasure, but never runs them.

### 38.1 Why it matters

The in-process handler is the deployer's signal to clean up downstream
(§18.3, H-1). Current release text says it always runs before such a
failure is reported:

- erasure guide §7, lines ~280–285: "The in-process `contact.deleted`
  handler and the `afterDelete` hooks ran once, with the failed call; the
  recovery does not call them again";
- changeset `contact-delete-erases-webhook-events`: "A failure after the
  delete has committed is reported only after the `afterDelete` hooks and
  the in-process `contact.deleted` handler have run".

If the observation holds, a deployer who follows the documented recovery
gets success and assumes its downstream cleanup ran. In fact the copies
held by its own systems are never erased. That is an incomplete erasure
(GDPR Art. 17(1)) caused by release text that says the opposite. The
failure is not silent (500), but the documented next step hides it.

### 38.2 Answer to question (1): blocking until resolved, by text or by fix

This falls within VETO-LEG-001 ("anything labelled erasure"). It blocks
the new candidate **until one of the two remedies below has landed**. It
does not need a src fix. Which remedy to use is a technical decision for
DX, the Auditor and the maintainer. Both need:

- **R-38-M1 (evidence first).** A test that reproduces the case, or
  disproves it, on an adapter without transactions in `"best-effort"`
  mode. No release text may describe this behaviour, either way, without
  that test. This follows from the rule that every guide statement cites
  its test (§37.3 point 4; "do not claim without evidence").

**Remedy A (documentation).** If the case is confirmed and not fixed:

- **R-38-M2.** Correct the two sentences in §38.1, and say the same in
  `docs/guides/privacy.md` and `docs/architecture/contacts.md` where they
  cover recovery. The required content:
  1. When `crmEraseContact` or `crmDeleteContact` fails with
     `500 CONTACT_ERASURE_FAILED` and the contact no longer exists, the
     `afterDelete` hooks and the in-process `contact.deleted` handler may
     not have run.
  2. A repeated call completes the CRM's own erasure but never runs them.
  3. Run your own downstream cleanup for that contact id yourself, in
     every such case, and do not treat the repeated call's success as
     proof that it ran.
- The sentence "never reports success after a partial erasure" (ADR 0038,
  decision 3) stays true only for the CRM's own data. The ADR must say
  that the handlers are outside it in this case.

**Remedy B (src fix).** If DX fixes the code, these constraints apply.
Under §37.6 the fix comes to me before the lift covers it.

- No schema change, and no new outbound transmission (VETO-LEG-002).
- No personal data in any new log or error.
- If the fix makes a recovery run the handlers, a handler may now run more
  than once for one contact. The docs must say that handlers must be
  idempotent, and must name when a second run happens.
- After the fix, the §38.1 sentences must match the new behaviour, with
  the test cited.

### 38.3 Answer to question (2)

See the remedy B constraints. Whichever remedy is chosen, the candidate
needs my review under §37.6. For remedy A that is because the release text
changes; for remedy B, because `src/` changes.

### 38.4 IMP-20 design review: Remedy B (D-141, 2026-12-07)

R-38-M1 is met: DX's test (`c43688b`, on Better Auth 1.7.28 and 1.6.0,
with a control run) confirms the case, and the Auditor's probe (R36/R37)
confirms it independently. The maintainer chose Remedy B.

**The design is accepted from the legal side** (src in `deleteContactErasing`
only, after-delete failures caught when `trx === adapter`, then the
existing final pass, `afterCommit`, H-1 branch, `afterDelete` hooks,
`emit()`, and the 500 still thrown). It meets every §38.2 Remedy B
constraint: no schema change, no new transmission, existing log paths,
and the idempotency note widened.

**Residual edge: `events.record` fails after the delete.** The hooks
run, but the in-process `contact.deleted` handler does not. I do not
require the handler to receive it. Whether to emit without a stored
record is a technical choice, and DX's reason (keeping webhooks and
in-process consistent) is sound. Acceptable **with documentation**, under
R-38-M3 below.

**Further conditions for IMP-20:**

- **R-38-M3 (Must, docs).** Keep one general rule in erasure guide §7, the
  privacy guide's recovery text and the changeset, independent of which
  paths the fix covers:
  > After any `500 CONTACT_ERASURE_FAILED`, check that your own downstream
  > cleanup ran for that contact id, and run it if not. A repeated call
  > completes the CRM's own erasure; it never runs your hooks or handlers
  > again.

  Also name the residual edge: if the `contact.deleted` event itself could
  not be recorded, the `afterDelete` hooks run but the in-process
  `contact.deleted` handler does not. Deployers who clean up downstream
  should do it in an `afterDelete` hook, or check after every 500. An
  `afterDelete` hook that throws is logged by class name and does not
  stop the 500, so the same rule covers it.
- **R-38-M4 (Must, code).** The call never returns success on these
  paths. The caught error is only deferred: a test asserts the 500 in both
  the erasure-failure and the record-failure variants.
- **R-38-M5 (Must, tests).** The inverted R-38-M1 assertions (hooks and
  event run once, a repeat runs neither) and the record-failure variant
  run on Better Auth 1.6.0 and 1.7.x. Each documented sentence cites its
  test by name. The control run (an atomic adapter keeps today's
  behaviour) stays.
- **R-38-S1 (Should).** ADR 0038 decision 3: add one sentence saying
  that on adapters without transactions a failure after the delete still
  runs the `afterDelete` hooks and, where the event was recorded, the
  in-process handler, and is still reported as 500.

Then the §37.6 procedure applies: the src diff, the release text, and a
fresh run of steps (a)–(c) come to me before the lift covers the new
candidate. No veto change: VETO-LEG-001 is still not lifted for any
commit other than `624ba54`.

### 38.5 Placement of the R-38-M3 rule in the upgrade notes (2026-12-07)

DX put the R-38-M3 rule into the upgrade notes' "Use the transactional
outbox" bullet rather than into "Known limitations". **That is accepted.**
After IMP-20 the behaviour is documented and tested, not a defect, and the
transactional bullet is where an operator choosing a mode reads it. No
"Known limitations" entry is needed. Conditions:

- The general rule must also be in `contact-delete-erases-webhook-events`,
  in its "Failures in `\"best-effort\"` mode" bullet (line ~20). That is
  where the false sentence of §38.1 was, and it must not survive there in
  any form.
- Naming the record-failure edge in erasure guide §7 and privacy guide §4
  is enough. The changesets may refer to §7 for it.

I check both when the candidate arrives.

## 39. Candidate `9a7f40b`: IMP-20 review and VETO-LEG-001 lift (2026-12-07)

Candidate: `9a7f40bc082e878089574acaf09a45fd18fa3153` on
`feature/v0.1.5-privacy-compliance`. Its diff against `624ba54`, outside
`.coordination/` and `tests/`, touches `src/modules/contacts/service.ts`,
two changesets, ADR 0038, erasure guide, privacy guide and this register
(`git diff --stat`). It changes no README, no `SECURITY.md` and no egress
code.

### 39.1 src review (§37.6)

In `deleteContactErasing` only:

- After the row delete, recording `contact.deleted` and the in-transaction
  erasure run inside `afterRowDelete`. When `trx` is the adapter itself (no
  real transaction), a failure is kept in `failure`. Otherwise the
  callback throws as before, and a real transaction rolls back.
- The final pass then runs (`failure ??= error`), then `afterCommit`. On
  any failure the H-1 branch runs the `afterDelete` hooks (a throwing hook
  is logged as before), then `emit()`, then `throw failure`.
- **R-38-M4 met.** No path that reaches `failure` returns. A failure is
  always rethrown, which gives the 500.
- **Remedy B constraints met.** No schema change, no new import, log or
  network call (the src hunk shows none), and no personal data in errors
  (the existing paths are reused). An atomic adapter keeps today's
  behaviour, because the callback still throws.

### 39.2 Release text (R-38-M3, §38.5, R-38-S1)

- **R-38-M3 met.** The general rule ("after any `500
  CONTACT_ERASURE_FAILED`, check that your own downstream cleanup ran for
  that contact id, and run it if not; a repeated call … never runs your
  hooks or handlers again") appears in four places: erasure guide §7, the
  privacy guide, the `crmEraseContact` and "Failures" bullets of
  `contact-delete-erases-webhook-events`, and the upgrade notes'
  transactional bullet. All four name the record-failure edge or refer to
  §7. The thrown-hook case is in §7, the privacy guide and the changeset.
  The text advises doing cleanup in an `afterDelete` hook or checking after
  every 500, and adds that hooks must be safe to run when an erasure is
  then repeated.
- **§38.5 met.** The old sentence "reported only after … have run" is gone
  from the changeset in every form. The Orchestrator's generated
  CHANGELOG, line 21, shows the new text.
- **R-38-S1 met.** ADR 0038 decision 3 adds the adapter-without-transactions
  behaviour.
- **R-38-M5 met.** Each new sentence cites its test by name. My own run on
  `9a7f40b` (a worktree with this repository's dependencies):
  `contact-erasure.test.ts`, `claims-guard` and `egress-guard`, 3 files,
  258 tests, all passed, no type errors. That includes "the outbox-erasure
  step fails after the contact row is deleted: 500, and the hook and
  handler run once" and the H-1 cases. Better Auth 1.6.0 is covered by
  the Orchestrator's `scripts/compat.sh 1.6.0` run (2,932 passed).

### 39.3 Steps (a)–(c)

- (a) Orchestrator, clean worktree: lint, typecheck, `pnpm test` (2,979
  passed), build, `check:package` and `compat.sh 1.6.0` all pass.
- (b) A versioned throwaway tree: claims-guard and egress-guard pass, 154
  of 154. Nothing was committed.
- (c) The Orchestrator's message of 2026-12-07, together with my own run
  above.

### 39.4 Decision

**VETO-LEG-001 is LIFTED for commit
`9a7f40bc082e878089574acaf09a45fd18fa3153`**, on the terms of §37.3,
points 1–5, which apply unchanged:

1. No merge, tag, publish or announcement is authorized; that is the
   maintainer's decision.
2. Only this commit is covered, subject to the §37.6 rule for later
   commits.
3. The lift is independent of CI run 47767846141 (PostgreSQL, MySQL,
   MongoDB) and of the Auditor's verdict. If either leads to a src,
   release-text or egress change, point 2 applies.
4. It is not a statement that the product or any deployment is compliant.
5. It is not legal advice. The `[u]` citations and Q-L-01 to Q-L-07 remain
   open, and a review by counsel is recommended before any publication.

§37 (the lift for `624ba54`) is superseded, because that commit is not the
candidate. §38 is closed. VETO-LEG-002 stays armed, not triggered.

### 39.5 Lift extended to `d9c45cb` (2026-12-07)

Candidate: `d9c45cbc4f55fb5f1aa1d180bcbdd216efb80319`. Its diff against
`9a7f40b`, which I checked with `git diff`, is:

- **Test.** In `tests/integration/contact-erasure.test.ts`, one ordered
  assertion becomes a set comparison (length 2, with the same two
  payloads). The assertion is no weaker.
- **ADR 0038, decision 3.** It now says "the in-process handlers once
  where `contact.deleted` was recorded", which matches the §38.4 edge. The
  text is more precise and claims nothing new.
- **This register.** My own entries only.

The fresh run of steps (a)–(c) passes: the full suite, compat 1.6.0, and
claims-guard with egress-guard at 154 of 154 on the versioned tree. The
CHANGELOG is unchanged.

**VETO-LEG-001 stays lifted and now covers `d9c45cb`**, on the §37.3
terms. That lift does not authorize a merge, tag or publish.

### 39.6 Lift extended to `5f1773d` (2026-12-07)

Candidate: `5f1773d46131b146788bbb72560c835a1bbc5aa2`. Its diff against
`d9c45cb`, outside `.coordination/`, which I checked with `git diff`, is:

- `vitest.config.ts`: the 30 s `testTimeout` now also applies when
  `CRM_TEST_ADAPTERS` names postgres or mysql, and the comment is updated.
  This is test configuration and has no legal effect. The docs promise no
  duration.
- this register (§39.5).

It qualifies under §37.6 as pre-agreed, so no fresh run of steps (a)–(c)
is needed. **VETO-LEG-001 stays lifted and covers `5f1773d`**, on the
§37.3 terms. This is subject to CI run 47792583809 passing: if it fails
and the fix touches src, release text or egress code, §37.6 applies again.

## 40. AUD-015-D25 and D26: scope purge on MySQL (2026-12-07)

Source: the Orchestrator's routing of Auditor R43 (`0c45ac0`; D-157;
feature `facd459`). The Auditor suspended its approval of `5f1773d`.

### 40.1 What I checked

On `facd459`, `docs/guides/scope-purge.md` (IMP-11, R-08) filters the
scope's rows only with `where: [{ field: "scopeId", value: scopeId }]`. The
filter appears in `scopeIds` (:97), `scopeRows` (:116) and the final
`deleteMany` of `purgeScope` (:162) **[V: file read]**. The step-4 check
calls `scopeRows` again, so it uses the same filter and cannot catch a row
from another scope.

I have not reproduced the MySQL behaviour myself. The Auditor reports that
probes reproduced it, and the Orchestrator confirmed the lines. That
utf8mb4_0900_ai_ci is MySQL's default collation and compares strings
without regard to case or accents is the Auditor's technical finding, not
mine. I rely on it here.

The guide entered the repository in `8fac3d9` (2026-12-06), as v0.1.5 work.
The latest published version, 0.1.4, does not contain it. No published
user has run this recipe.

### 40.2 Legal assessment [I]

Under D25, on MySQL with the default collation, the recipe for a scope
called "tenant-a" does two things:

- `purgeScope("tenant-a")` deletes rows of another scope, for example
  "Tenant-A". For the other customer, this is accidental destruction of
  personal data. Where the deployer is the other customer's processor,
  this would probably be a personal data breach in the sense of GDPR
  Art. 4(12). Art. 33(2) then requires the processor to notify that
  controller without undue delay (see also Art. 28(3)(f)).
- `scopeRows("tenant-a")`, which the guide offers for returning data to
  the departing customer, lists the other customer's rows. Handing them
  over discloses one customer's personal data to another, which raises
  the same breach question for confidentiality.

The library's own API paths do not show this behaviour, according to the
Auditor. The defect sits in a published procedure whose only purpose is to
delete or return one customer's data. The guide also cites a test,
"leaves another scope untouched", as evidence. As written, that test does
not hold on MySQL with the default collation. A deployer can reasonably
rely on that statement. I rate D25 as material to R-08 and to R-03, the
rule against assurance-type statements the code does not support.

D26 (LOW): without MySQL strict mode, a scope id of 192 characters or more
is truncated to 191, and its rows become readable by the scope whose id
equals those 191 characters. That is a confidentiality issue. It needs an
unusual id length that the deployer chooses, so the likelihood is low. The
release text (upgrade notes :22; `upgrading.md` :150–158) says such ids
"fail". That is true only in strict mode, so as written it is incomplete.

None of this is legal advice. Whether a given event is a breach, and what
notification it needs, depends on the deployment and is for the deployer
and their counsel. I add D25 to the counsel briefing (see §40.5).

### 40.3 Effect on VETO-LEG-001

The lift in §39.6 rested on the release text as it stood. D25 is a new
fact about that release text. It concerns R-08 and is not covered by any
of the §37.3 terms.

**The lift for `5f1773d` is ON HOLD** for release purposes, in the same
way as §37.5. It is not revoked. My review of IMP-20 and of the other items
in §§37–39 stands. The hold ends when one of these lands on the feature
branch and I have reviewed it:

- (a) a fix to the recipe and the release text that meets R-40-M1 to
  R-40-M5; or
- (b) removing the scope-purge recipe from the 0.1.5 release text. That
  means removing the guide and every reference to it, and recording R-08
  as deferred in the traceability file. R-08 is a Should requirement, so
  deferring it is legally acceptable. It must not be described as met.

Which option to take, and how to build it, is for the maintainer and the
technical roles. Under §37.6, a docs change to release text needs a fresh
run of steps (a)–(c) and my review, even without any src change. Both (a)
and (b) need the maintainer's approval first, as the Orchestrator noted.
This hold does not authorize any implementation.

VETO-LEG-002 is unaffected.

### 40.4 Requirements for the fix

- **R-40-M1 (Must).** On every adapter and database the guide names as
  supported, including MySQL with its default collation, neither the
  purge nor the read may delete, return or count a row whose `scopeId`
  differs from the requested one, even by case or accents only. The
  guide's test references must name tests that demonstrate this under
  those conditions, or must say which conditions they do not cover.
- **R-40-M2 (Must).** If the procedure meets a row of another scope, it
  must stop, before any further delete. It must not hand that row over and
  must tell the operator plainly what happened. The guide then says, in a
  sentence or two, that rows of another customer may already have been
  read or deleted by an earlier run. The operator should check that and
  consider whether that customer must be informed. It must not state
  whether a breach occurred, or what notification is due.
- **R-40-M3 (Must).** The step-4 check must not be able to report "empty"
  while rows of the scope remain, and must not report another scope's rows
  as the scope's own. Equivalently, it must not rely on the same lenient
  filter it is meant to check.
- **R-40-M4 (Must).** The release text must tell MySQL deployers that
  scope ids that differ only in case or accents can be treated as equal
  by the database. It must tell them what to do about it, in terms the
  technical roles choose. It must not say that the CRM keeps scopes
  apart on MySQL in every case.
- **R-40-M5 (Must, D26).** The upgrade notes and `upgrading.md` must not
  say without condition that long scope ids "fail". They must say what
  happens without strict mode, including that the rows can become readable
  by another scope, and keep the 191-character advice.
- **R-40-S1 (Should).** One line in the guide's "Before you start" list
  should remind the operator that deleting or returning the wrong
  customer's data is itself a data-protection matter (integrity and
  confidentiality, GDPR Art. 5(1)(f), Art. 32 **[I]**), and that the
  procedure should be tested on a copy first. It must not say that the
  library or the recipe ensures Art. 32.

Claims rules (R-03) apply to all the new text. The text must not say
"safe", "guaranteed" or "compliant", and must contain no phrase the
IMP-19 guard rejects.

### 40.5 Counsel briefing

D25 and D26 are added to `external-review-briefing-v0.1.5.md`: §4.8, a row
in §7, and question G-11.

### 40.6 D-163: `crmPruneWebhookEvents` and other database-only scope comparisons (2026-12-07)

**What I checked [V].** `crmPruneWebhookEvents({ scopeId })` filters by
scope through `scopeClause` in `src/modules/webhooks/maintenance.ts`, which
compares in the database only. The same function exists in v0.1.4
(`a5f98e4`), so the behaviour is not new in v0.1.5. The prune deletes only
rows that are finished, or failed or canceled, and older than the age the
caller sets. The MySQL collation behaviour is the Auditor's finding. I have
not reproduced it.

**Assessment [I].** With the default MySQL collation, a per-scope prune can
also delete old outbox and delivery rows of a scope whose id differs only in
case or accents. This is less serious than D25: nothing is disclosed, and
live CRM records are not touched. It still matters where a deployer runs
different retention periods per customer, for example because each
customer's contract sets one. Another customer's delivery history can then
disappear early. That history is what `crmExportContactData` uses to name
recipients (Art. 15(1)(c)), and it can serve as the deployer's own
evidence.

The other database-only paths the Auditor lists, uniqueness checks, limit
counts and stats, cause interference, not deletion. A uniqueness conflict
or a count can reveal to one scope that something exists in a case-variant
scope. For linked users, that could concern a person. The likelihood is
low, because it needs case-variant scope ids, which the deployer chooses.

**Ruling.**

(1) Naming prune in the release text, with the advice to use distinct ids
or a binary collation, meets R-40-M4 for v0.1.5, on three conditions:

- **R-40-M6 (Must).** The text must say what can happen: on MySQL with the
  default collation, a per-scope prune can also delete old finished,
  failed or canceled rows of scopes whose ids differ only in case or
  accents. The same point must also appear in `docs/guides/retention.md`,
  where per-scope pruning is described, not only in `upgrading.md`.
- **R-40-M7 (Must).** The MySQL note must cover the other database-only
  comparisons in general terms. Uniqueness checks, limits and statistics
  may treat such scopes as one. No sentence may say that scopes are always
  kept apart on MySQL.
- **R-40-S2 (Should).** The v0.1.6 follow-up, re-checking the scope
  strictly on these paths, should be recorded in the risk register under
  RR-33.

(2) Yes, this belongs in the counsel briefing. I will add it to §4.8 and
the D25/D26 row when I update them for IMP-21, marked as pre-existing
since v0.1.4.

VETO-LEG-001 stays on hold under §40.3. My review of IMP-21 under §37.6
will include R-40-M6 and R-40-M7.

## 41. Candidate `75adf81`: IMP-21 review and VETO-LEG-001 (2026-12-07)

Candidate: `75adf81c6c550e10fd83dec687aa6aae5ad3a0ca`, the feature branch
after IMP-21 (DX `2983904`; D-178). I read the diff `5f1773d..75adf81`
outside `.coordination/` with `git diff`. It touches 11 files. None of
them is under `src/`, `package.json` or egress code. The release text
changed: the changeset, ADR 0038, and the retention, scope-purge and
upgrading guides. The other files are tests and my own two files.

### 41.1 Against §40.4 and §40.6 [V: files at `75adf81`]

- **R-40-M1.** `scopeIds`, `scopeRows` and `rowsWhereIn` compare
  `scopeId`, and the ids of link rows, exactly in JavaScript and throw
  before returning anything. `purgeScope` reads every id, and every row
  each delete will match, before its first delete. It then deletes by id,
  never by `scopeId`. The guide lists its tests and says on which databases
  they run. CI runs the suites with postgres, mysql and mongodb
  (`.github/workflows/ci.yml`). It also states what is not covered: links
  written during the purge; the CRM's own uniqueness checks, limits,
  statistics and per-scope prune on MySQL; and pairs MySQL treats as equal
  that the step-4 `review` list does not show (`æ`/`ae`). **Met.**
- **R-40-M2.** The stop message (`foreignScopeRow`) says that the run
  deleted and returned nothing. It says that an earlier run, an earlier
  version, or other code querying by `scopeId` may already have read or
  deleted another customer's rows, and asks the operator to check this and
  consider informing that customer. It makes no breach statement and names
  no scope id. Guide §6 repeats this and suggests a backup or run logs as
  evidence. **Met.**
- **R-40-M3.** `checkScopeGone` reads without the scope filter, compares in
  JavaScript, and pages by `id` after the last id read. `left` holds the
  exact scope; `review` holds look-alike scopes and is not counted as left.
  Both return ids only, and the guide tells the operator to look only as far
  as needed. The claim that it cannot skip is limited to SQLite,
  PostgreSQL, MySQL and MongoDB, as what the tests show. The memory adapter
  is excluded next to that claim (D-174). **Met.**
- **R-40-M4 and R-40-M7.** `upgrading.md` has a new section on scope ids
  that differ only in case or accents. It lists the paths compared only in
  the database and gives the advice. It says the database "does not keep
  such scopes apart". The changeset says the same, and no text claims
  separation. "Practically impossible" is used only for Better Auth's random
  default ids, with ids derived from names named as the risk. **Met.**
- **R-40-M5 (D26).** The changeset, ADR 0038 and `upgrading.md` now
  separate strict mode (rejected) from non-strict mode (cut off, and
  readable by the scope whose id is those 191 characters). They advise
  keeping strict mode on and ids at 191 characters or fewer. **Met.**
- **R-40-M6.** `retention.md` states the per-scope prune effect, with an
  example and a link. **Met.**
- **R-40-S1.** "Before you start" names Art. 5(1)(f) and Art. 32 without
  claiming either, and says to run on a copy first. §6 says to take a
  backup and test on a copy, then use a maintenance window. **Met.**
- **R-40-S2.** Recorded under RR-33 in the risk register (verified on the
  remote, D-167). **Met.**
- **R-03.** No "safe", "guaranteed" or "compliant". §6 says the ALTER
  statements "cannot fail because of duplicate keys" and gives the
  reasoning: exact comparison only separates values. It also names other
  ways the statements can fail and cites the MySQL 8.4 test. This is a
  technical statement with its basis given. Its accuracy is the Auditor's
  to confirm. I see no assurance problem in it.

### 41.2 Steps (a)–(c) and tests

The Orchestrator ran (a)–(c) on the versioned text (D-178): the guards
passed 154 of 154, and lint, typecheck and build passed. I re-ran the
scope-purge and RR-33 tests locally on SQLite and memory: 40 passed and
2 failed. Both failures are the audit probe "a link written during the
purge, after the link phase (OBSERVED per adapter)" in
`tests/audit/imp11-scope-purge-probes.test.ts`. The probe injects its
write when the purge deletes from `crmWebhookDelivery`. The new purge
deletes by id and makes no delete call for a model where the scope has no
rows, so the injection never fires (`injected` stays false). That is a
stale test hook, not a defect in the recipe. The guide's step-1 and step-4
text still says plainly that such a link is not covered. The Orchestrator
reports these as expected.

### 41.3 Decision

**The §40.3 hold ends. VETO-LEG-001 is lifted for `75adf81`**, on the
§37.3 terms. The lift does not authorize a merge, tag or publish. It is not
a compliance statement and not legal advice, and counsel review is still
recommended (`external-review-briefing-v0.1.5.md`).

This is subject to CI run 47828836528. If CI fails only on the stale probe
above, a fix that touches only `tests/**`, `.coordination/**` or this
register qualifies under §37.6 without a new review. A fix that weakens the
guide's step-1 or step-4 statements, or that touches src, release text or
egress code, needs my review.

VETO-LEG-002 is unaffected. The briefing's §4.8 and D25/D26 row are updated
with this section, including the prune behaviour that has existed since
0.1.4 (§40.6).

### 41.4 CI and the probe fix; D27 (2026-12-07)

CI run 47833355771 on feature `324fd99` completed with success
**[V: GitHub API]**. That commit carries the Auditor's probe fix `56977b8`.
Outside `.coordination/` and `docs/legal/`, the diff `75adf81..324fd99`
touches only `tests/audit/**`, so it qualifies under §37.6. Both conditions
I set for it hold on the diff:

- The rr33 probe now asserts that `scopeRows` and `purgeScope` stop with
  the guide's message on MySQL, and that both scopes' rows remain. On every
  adapter it asserts that the other scope's row is never deleted.
- The imp11 probe still pins the late link. `checkScopeGone`'s `left` is
  empty while the link remains, except on SQLite and PostgreSQL, where the
  foreign-key cascade removes it. That matches guide step 1.

**The §41.3 lift for `75adf81` stands, and it covers `324fd99`**, on the
§37.3 terms. It does not authorize a merge, tag or publish.

**D27** (non-blocking). In guide §6, the duplicate-scope query should list
every spelling, with `GROUP_CONCAT(DISTINCT scopeId COLLATE
utf8mb4_0900_bin)`. The guide is release-adjacent documentation. A change
limited to that one query expression is pre-agreed under §37.6, with no
review from me, if two conditions hold:

- no other line of the guide changes;
- the claims and IMP-19 guards pass.

Any wider change to the guide, such as new prose or a changed claim, needs
my review.

**N46-1** (2026-12-07). Guide §6, line 437: "and Better Auth's migration
(1.6 and 1.7) planned nothing afterwards" becomes "… planned nothing
afterwards on the databases each created". The change only narrows a
statement. It is pre-agreed on the same terms as D27. The D27 and N46-1
changes may land in one commit, provided only those two expressions in
the guide change and the claims and IMP-19 guards pass.

### 41.5 Docs candidate `b8e389a`: D27, N46-1, N48-1, D28 (2026-12-07)

Candidate: DX `b8e389a`, on the remote. I read the diff from `324fd99` to
`b8e389a` outside `.coordination/` and `docs/legal/` **[V]**. Only two
files change: `docs/guides/scope-purge.md` and
`docs/guides/upgrading.md`. Nothing changes in `src/`, the changeset or
egress code.

- **D27, N46-1.** Exactly the two pre-agreed expressions (§41.4). Met.
- **N48-1** (scope-purge §6). The statements cover only the `scopeId`
  columns that exist when they are run, and the guide says to run the
  generator again after each upgrade. There is no claim that one run is
  enough. Met.
- **D28 / RR-31** (upgrading.md, "Moving such a database to Better Auth
  1.7"):
  - It is stated as tested on MySQL 8.4, with Better Auth 1.6.0 to 1.7.28
    and the data shape named. Backup and a run on a copy come first
    (R-40-S1).
  - Step 1 makes `scopeId` compare exactly before any duplicate check. It
    says the rows of case-variant scopes "belong to different customers.
    Do not delete them".
  - Step 2 groups by the index columns and lists every exact spelling. If
    it finds more than one scope id, the operator must not touch the rows
    and must run step 1 instead. Rows are resolved within one scope only.
    Before any change, the row is selected by id and exact scope id. "Never
    change or remove another scope's rows". Renaming or merging within a
    scope must be agreed with the customer where the deployer acts as its
    processor (Art. 28(3)(a), D-188).
  - Steps 3 and 4 narrow `status` and `eventId`, not `scopeId`. The guide
    says to stop if a value is too long and never to cut it, and to run
    with strict mode on, with the check and the `SET SESSION` statement
    given. It records the non-strict truncation as tested.
  - A failure part way through is described with how to resume, and there
    is no guarantee wording.
  - The statement that no workaround was tested is removed. The new text
    calls the steps "the alternative" to creating the index by hand, so
    the unchanged changeset bullet (`.changeset/upgrade-notes-0-1-5.md:28`)
    stays accurate. All of this is met.

The register's quote at §31 ("No workaround for the older indexes has been
tested", in the RR-21 row) is historical. It records the text as it stood
at that review, and D28 replaces it.

**Decision.** Once `b8e389a` is merged into the feature branch, the §41
lift covers the merged commit, on the §37.3 terms. This holds if the merge
brings nothing outside `.coordination/` and `docs/legal/` beyond the
reviewed diff, and if CI on the merged commit passes. A tests-only fix to
make CI pass qualifies under §37.6. Anything else needs my review. No
merge, tag or publish is authorized.

### 41.6 Merged head `bf9d954` (2026-12-07)

The feature branch is at `bf9d9546f93a9a93667eb91b8625b0404eaeb450`; it
merges `b8e389a` in `1e387c0` **[V: git]**. Against `324fd99`, outside
`.coordination/` and `docs/legal/`, the diff for `docs/guides/` is
byte-identical to the diff I reviewed in §41.5. The only other change is
`CONTRIBUTING.md`, which adds a "Test before commit and push" section
(45 lines). That is contributor process text. It makes no legal, privacy
or compliance statement, and it is not in the published package
(`package.json` `files`: `dist`, `README.md`, `LICENSE`, `CHANGELOG.md`).
It has no legal effect on the release, so I accept it without conditions.
CI run 47864991264 on `bf9d954` completed with success **[V: GitHub API]**.

**The §41 lift for VETO-LEG-001 covers `1e387c0` and `bf9d954`**, on the
§37.3 terms. No merge to main, tag, publish, announcement or contact with
counsel is authorized.
