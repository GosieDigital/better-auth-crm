# v0.1.5 — Legal applicability assessment and legal requirements (WP-01)

Owner: Legal & Privacy Agent · Status: **draft for Auditor/Orchestrator review (WP-03)** · Date: 2026-12-05
Baseline: `v0.1.4` (`2533f41`), branch `feature/v0.1.5-privacy-compliance`

> **Not legal advice.** This is an engineering-oriented assessment written to
> derive library capabilities and documentation requirements. It does not
> advise any deploying organisation, data subject or the maintainer on their
> legal position. Deployers must get their own advice. Nothing here states or
> implies that the library, or any deployment of it, is "compliant".

## 0. Citation status legend

| Mark  | Meaning                                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **V** | Verified in this session against an official or reputable source (source given).                                                                                |
| **K** | Well-established citation from the agent's knowledge, **not re-verified online in this session**. Treat as _unverified_ until the Auditor or counsel checks it. |

Online verification was attempted; Fedlex (official Swiss text) did not render
for the fetch tool, so Swiss citations rely on secondary commentary where marked V.

Verified in this session:

- CCPA business revenue threshold (§ 1798.140(d)(1)(A)) raised to **USD 26,625,000** from 1 Jan 2025 by CPI adjustment under § 1798.199.95(d); it counts worldwide revenue. Source: CPPA, "Updated Monetary Thresholds in CCPA", https://www.cppa.ca.gov/regulations/cpi_adjustment.html (**V**). Next adjustment due 1 Jan 2027 (figure not found).
- revDSG Art. 25(7): access "in der Regel" within **30 days**; DSV Art. 18(1) implements it (controller must say when a reply will take longer) — **K, unverified** (DSV text not fetched; see OQ-08, AUD-015-D04). revDSG Art. 28: right to receive/transfer data "in einem gängigen elektronischen Format" (data the person disclosed). Sources: onlinekommentar.ch (DSG 25, DSG 28), weka.ch, BJ FAQ (**V**, secondary).

Everything else below is **K** unless marked otherwise.

---

## 1. Verified facts (from the repository, at `2533f41`)

| #    | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Evidence                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| F-01 | MIT-licensed npm library, Better Auth plugin; runs in the integrator's process against the integrator's database. Not a hosted service.                                                                                                                                                                                                                                                                                                                                                                                    | `package.json` (`"license": "MIT"`), `00-project-baseline.md`                                   |
| F-02 | No telemetry, analytics or phone-home code found.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `grep -rli "telemetry\|analytics\|posthog\|sentry" src package.json` → no hits                  |
| F-03 | The only outbound network traffic the library initiates is webhook delivery to URLs configured by CRM users of the deployer (opt-in module `webhooks: true`).                                                                                                                                                                                                                                                                                                                                                              | `src/core/options.ts:118`, `docs/architecture/webhooks.md`, `src/modules/webhooks/transport.ts` |
| F-04 | Personal data fields: `crmContact` (firstName, lastName, email, phone, jobTitle, description, linkedUserId, ownerUserId); `crmCompany.phone/description` (sole traders); `crmNote.content` (≤ 10,000 chars); `crmActivityRecord.title/description`; `crmActivity.properties` (opaque JSON ≤ 16 KiB); `crmAttributeValue.*`; `crmDealContact.role`; `crmOutbox.payload`; `crmWebhookDelivery.lastError`/`crmOutbox.lastError` (sanitized); Better Auth user ids in ownerUserId, actorUserId, authorUserId, createdByUserId. | `docs/architecture/data-model.md`                                                               |
| F-05 | Webhook/event payloads carry **full records**: `contact.created/updated/linked/unlinked` carry the whole `CrmContact` (name, email, phone, …); `note.created/updated` the note content; `activity.created/updated` the activity record (free text); `activity.tracked` the timeline entry with `properties`. `*.deleted` events carry only ids.                                                                                                                                                                            | `src/core/events.ts:58-110`                                                                     |
| F-06 | `crmOutbox` holds the only copy of each payload; it survives deletion of the source record and is removed only by explicit `crmPruneWebhookEvents` ("Nothing is pruned automatically").                                                                                                                                                                                                                                                                                                                                    | `webhooks.md` › Data model, Retention, Limitations                                              |
| F-07 | Deleting a contact: notes, timeline entries (`crmActivity`, cascade), tag assignments and attribute values (cascade) are removed; **activity records are kept** with the link cleared (set null) and keep their free text.                                                                                                                                                                                                                                                                                                 | `data-model.md`, `activities.md` › lines 198–206, `security.md` §5                              |
| F-08 | Deleting a Better Auth user never deletes CRM data; references are set null (`user.delete.after` hook).                                                                                                                                                                                                                                                                                                                                                                                                                    | `security.md` §5, `src/core/relationships.ts:53`                                                |
| F-09 | Timeline/`*.updated` events record changed field **names**, never values.                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `security.md` §5, `events.ts` comments                                                          |
| F-10 | `lastError` stores only a sanitized reason (e.g. `HTTP 503`), never response body, headers, payload or secret. Errors carry fixed messages without record data.                                                                                                                                                                                                                                                                                                                                                            | `webhooks.md` ~l. 285–288, `security.md` §7                                                     |
| F-11 | Security controls present: deny-by-default authorization, scope isolation, Zod validation, SSRF protection (https-only, address classification at connect time, no redirects), HMAC-signed webhooks, webhook secrets encrypted at rest (AES-256-GCM, HKDF from Better Auth secret).                                                                                                                                                                                                                                        | `security.md` §§1–14, › Webhooks                                                                |
| F-12 | No data-subject export API, no single erasure API, no restriction marker, no dedicated privacy documentation; no existing "GDPR/CCPA compliant" or "certified" claim in README or docs.                                                                                                                                                                                                                                                                                                                                    | `grep -rni "gdpr\|ccpa\|complian\|certif" README.md docs` → no hits                             |
| F-13 | Webhook module is opt-in; outbox rows are only written for scopes with an enabled, subscribed webhook.                                                                                                                                                                                                                                                                                                                                                                                                                     | `webhooks.md` › Limitations                                                                     |

---

## 2. Role analysis

### 2.1 Maintainer (GosieDigital / project)

- **GDPR:** neither controller nor processor for deployers' CRM data. A controller determines purposes and means of processing (Art. 4(7)); a processor processes _on behalf of_ a controller (Art. 4(8)). Publishing software that others run on their own infrastructure is neither (F-01, F-02, F-03): the maintainer never receives the data. (EDPB Guidelines 07/2020 on controller/processor; Recital 78 addresses "producers" only by _encouragement_.) (**K**)
- Art. 25 (data protection by design and by default) binds **controllers**, not producers. Recital 78 encourages producers to take the right to data protection into account so that controllers can meet their obligations. Its significance here is market-driven and indirect: deployers must choose tools that let them comply, so the library's value depends on enabling L-xx below. (**K**)
- **revDSG:** same analysis — "Verantwortlicher" (Art. 5 lit. j) / "Auftragsbearbeiter" (Art. 5 lit. k) require processing; the maintainer does none. Art. 7 (privacy by design/default) binds the controller. (**K**)
- **CCPA:** the maintainer is not a "business" (§ 1798.140(d)) _with respect to deployers' data_ (it does not collect it), and not a "service provider" (§ 1798.140(ag)) or "contractor" (§ 1798.140(j)), which require receiving PI from a business for a business purpose under contract. (**K**)
- **Residual maintainer-as-controller surface (own data):** GitHub issues, PRs, discussions, e-mail. If an integrator pastes real CRM data into a bug report, the maintainer becomes controller for that copy. Out of v0.1.5 library scope; see L-15 (issue-template warning).
- **Adjacent, non-data-protection regimes (flag only, not assessed in depth):** EU Cyber Resilience Act (Reg. (EU) 2024/2847) — free/open-source software not monetised in the course of a commercial activity is outside "manufacturer" obligations; reporting obligations (Art. 14) apply from 11 Sep 2026, the rest from 11 Dec 2027 (**K**). New Product Liability Directive (EU) 2024/2853 covers software but excludes FOSS supplied outside a commercial activity (**K**). Whether the maintainer acts "in the course of a commercial activity" (e.g. paid support, use in own commercial products) is an **open question** (Q-L-04).

### 2.2 Deploying organisation

- Controller (GDPR Art. 4(7); revDSG Art. 5 lit. j) for the CRM data it stores. If it runs the CRM for its own customers (multi-tenant SaaS using `scopeId` per customer), it is typically **processor** for each tenant (Art. 28; revDSG Art. 9) — the library's scope model supports this but does not decide it.
- CCPA "business" if it meets § 1798.140(d) thresholds and does business in California; otherwise CCPA does not apply to it. If it hosts the CRM for other businesses it may be a service provider.
- Webhook endpoint operators are **recipients** (Art. 4(9)) and, depending on the arrangement, processors or independent controllers of the payloads; if located outside the EEA/CH, Chapter V GDPR (Art. 44–49) / revDSG Art. 16–17 apply to the deployer. Under CCPA, disclosure to a webhook third party could be a "sale" or "sharing" (§ 1798.140(ad), (ah)) unless the recipient is a service provider/contractor under a compliant contract (§ 1798.100(d); 11 CCR § 7051). This is a deployer decision; the library must make the data flow transparent and minimisable (L-09).

---

## 3. Applicability matrix

| Framework                                                                                              | Applies to maintainer?                                                                                                                                                 | Applies to deployers?                                                                                                                                                                                                                                                                                                                                                                                                | Conditions / reasoning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Confidence                             |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **EU GDPR** (Reg. (EU) 2016/679)                                                                       | **No** for deployers' data (no processing; F-01–F-03). Yes only for own incidental data (issues, e-mail) if maintainer is established in the EU or Art. 3(2) triggers. | **Yes**, typically                                                                                                                                                                                                                                                                                                                                                                                                   | Art. 3(1): deployer established in the EU, regardless of where processing happens; Art. 3(2)(a)/(b): non-EU deployer offering goods/services to, or monitoring, people in the EU. Material scope Art. 2: B2B contact data of natural persons (names, business e-mails, phones) is personal data (Art. 4(1)). Household exemption Art. 2(2)(c) practically irrelevant for a CRM.                                                                                                                                                                                                                                                       | High                                   |
| **Germany BDSG** (2018)                                                                                | No                                                                                                                                                                     | **Yes**, as a supplement, for deployers subject to German law                                                                                                                                                                                                                                                                                                                                                        | Only where GDPR opening clauses are used: e.g. § 26 employee data (scope narrowed after CJEU C-34/21, 30 Mar 2023 — **K**); § 38 DPO appointment (≥ 20 persons regularly engaged in automated processing); § 34/§ 35 limits to access/erasure (§ 35(1): restriction instead of erasure only for _non-automated_ storage with disproportionate effort — does not help a database). No extra library requirements beyond GDPR, except that operator (employee) data in owner/actor fields is employee data (L-13). Marketing rules (UWG § 7, TDDDG § 25) are deployer usage issues; the library sends no marketing and sets no cookies. | Medium                                 |
| **Austria DSG** (2018) + § 1 DSG                                                                       | No                                                                                                                                                                     | **Yes**, as a supplement                                                                                                                                                                                                                                                                                                                                                                                             | § 1 DSG is a constitutional fundamental right worded for "jedermann"; it is argued to cover **legal persons** too, so company data (`crmCompany`) may be protected in Austria beyond GDPR (contested since 2018; **K**, open question Q-L-03). DSG otherwise mostly procedural/penal for GDPR. **TKG 2021**: § 165 (cookies/terminal equipment) not triggered by the library; § 174 (unsolicited electronic marketing) is a deployer usage issue — **not relevant** to library requirements.                                                                                                                                          | Medium (§ 1 legal-person scope: low)   |
| **Switzerland revDSG/nDSG** (SR 235.1, in force 1 Sep 2023) + **DSV** (SR 235.11)                      | No                                                                                                                                                                     | **Yes** when processing has effects in Switzerland (Art. 3(1) effects doctrine)                                                                                                                                                                                                                                                                                                                                      | Private controllers anywhere whose processing has effects in CH. Foreign controllers may need a Swiss representative (Art. 14). Legal persons are **not** protected (natural persons only). Records of processing (Art. 12) with exemption for enterprises < 250 employees and low risk (DSV Art. 24). Criminal fines up to CHF 250,000 against **responsible natural persons** (Art. 60–66), e.g. Art. 61 lit. c for disregarding minimum data-security requirements (Art. 8(3) + DSV) — increases deployer demand for documented security properties.                                                                               | High (scope), Medium (article details) |
| **California CCPA as amended by CPRA** (Cal. Civ. Code § 1798.100 ff.) + CPPA regs (11 CCR § 7000 ff.) | **No** (not a business, service provider or contractor for deployers' data; no collection; no sale/share — F-02)                                                       | **Only if** the deployer is a "business": for-profit, does business in California, collects California consumers' PI, and meets one of § 1798.140(d)(1): (A) annual gross revenue > USD 26,625,000 (**V**), (B) annually buys/sells/shares PI of ≥ 100,000 consumers or households, (C) ≥ 50 % revenue from selling/sharing PI. B2B and employee exemptions expired 1 Jan 2023, so B2B CRM contacts are "consumers". | High (thresholds), Medium (regs detail)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

---

## 4. Legal sources mapped to the library (deployer obligations the library must _enable_)

| Theme                                                             | GDPR                                                               | BDSG / DSG (AT) | revDSG / DSV                                                                               | CCPA/CPRA                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Principles, minimisation, storage limitation, accuracy, integrity | Art. 5(1)(c),(d),(e),(f), 5(2)                                     | — / § 1 DSG     | Art. 6(2)–(5) (incl. 6(4) destroy/anonymise when no longer needed)                         | § 1798.100(a)(3) (retention disclosure), (c) (reasonably necessary & proportionate); 11 CCR § 7002 |
| Lawfulness                                                        | Art. 6, Art. 9 (special categories in free text)                   | BDSG § 22, § 26 | Art. 5 lit. c (sensitive data), Art. 30(2)                                                 | § 1798.121 (SPI), § 1798.140(ae)                                                                   |
| By design / default                                               | Art. 25(1),(2); Recital 78                                         | —               | Art. 7                                                                                     | — (§ 1798.100(c))                                                                                  |
| Transparency                                                      | Art. 12, 13, 14 (incl. recipients, retention)                      | —               | Art. 19, 20                                                                                | § 1798.100(a), § 1798.110, § 1798.130                                                              |
| Access / copy                                                     | Art. 15 (incl. 15(3) copy), 12(3) one month (+2)                   | BDSG § 34       | Art. 25 (30 days, Art. 25(7) **V**), DSV Art. 16–19                                        | § 1798.110, § 1798.115 (know), § 1798.130(a)(2) 45 days (+45) ; 11 CCR § 7024                      |
| Portability                                                       | Art. 20 (structured, commonly used, machine-readable)              | —               | Art. 28 (**V**)                                                                            | § 1798.130(a)(3)(B)(iii) "portable and readily usable format" (**K**)                              |
| Rectification                                                     | Art. 16                                                            | —               | Art. 32(1)                                                                                 | § 1798.106; 11 CCR § 7023                                                                          |
| Erasure                                                           | Art. 17                                                            | BDSG § 35       | Art. 6(4), Art. 32(2) lit. c                                                               | § 1798.105; 11 CCR § 7022                                                                          |
| Notify recipients                                                 | Art. 19                                                            | —               | (Art. 32(4) third-party notification **K**)                                                | § 1798.105(c)(1) (notify SPs/contractors/third parties)                                            |
| Restriction                                                       | Art. 18                                                            | BDSG § 35       | Art. 32(2) lit. a/b (prohibit processing / disclosure)                                     | —                                                                                                  |
| Objection / opt-out                                               | Art. 21 (21(2)–(3) direct marketing)                               | —               | Art. 30(2) lit. b                                                                          | § 1798.120 (sale/share opt-out), § 1798.121 (limit SPI)                                            |
| Automated decisions                                               | Art. 22 (segments are rule filters, no legal effect by themselves) | —               | Art. 21                                                                                    | ADMT regs (CPPA, adopted 2025; details **unverified**)                                             |
| Processors / contracts                                            | Art. 28                                                            | —               | Art. 9                                                                                     | § 1798.100(d), § 1798.140(ag),(j); 11 CCR § 7050–7051                                              |
| Records of processing                                             | Art. 30                                                            | —               | Art. 12; DSV Art. 24                                                                       | 11 CCR § 7101 (records of requests, 24 months)                                                     |
| Security                                                          | Art. 32                                                            | —               | Art. 8; DSV Art. 1–6 (Art. 4 logging for high-risk automated processing of sensitive data) | § 1798.100(e), § 1798.150 (breach private right of action), § 1798.81.5                            |
| Breach                                                            | Art. 33 (72 h; 33(5) documentation), Art. 34                       | —               | Art. 24 ("as soon as possible")                                                            | § 1798.82 (breach notice)                                                                          |
| DPIA                                                              | Art. 35                                                            | —               | Art. 22                                                                                    | CPPA risk-assessment regs (2025; **unverified** details)                                           |
| Transfers                                                         | Art. 44–49                                                         | —               | Art. 16–17                                                                                 | — (contract terms § 1798.100(d))                                                                   |

---

## 5. Legal requirements `L-01 … L-15`

Priorities: **MUST** = needed in v0.1.5 so a deployer can meet a hard obligation with this library without unreasonable custom work; **SHOULD** = strongly recommended in v0.1.5; **LATER** = backlog. Requirements describe _capabilities_, never legal outcomes.

### L-01 Documented personal-data inventory — **MUST**

- Sources: GDPR Art. 30, 5(2), 13(1)(e)/(2)(a), 25; revDSG Art. 12, 19; CCPA § 1798.100(a)(1),(3), § 1798.110(c).
- Capability: a maintained document listing every CRM table/field that can hold personal data (F-04), data category, whether free text/opaque, who writes it, delete behaviour (cascade / set null / kept), whether it is copied into event/outbox payloads, and which events carry which fields.
- Acceptance: (a) every `crm*` model and field from `src/modules/*/schema.ts` appears in the inventory or is marked "no personal data"; (b) a test or CI check fails when a schema field is added without an inventory entry (or an equivalent review checklist item exists); (c) each event in `CrmEventMap` lists "carries record data: yes/ids only".

### L-02 Data-subject export (access + portability) — **MUST**

- Sources: GDPR Art. 15(1),(3), 20(1), 12(3); revDSG Art. 25, 28; DSV Art. 16–18; CCPA § 1798.110, § 1798.115, § 1798.130(a)(2),(3).
- Capability: a **server-only** operation that, for one contact in one scope, returns all CRM data relating to it: contact fields; custom attribute values (with definition key/label); notes; activity records currently linked; timeline entries incl. `properties`; tag assignments; deal links (+ role); `linkedUserId`; and stored outbox payloads that reference the contact (or at minimum their count/event ids, see Q-L-02). Output: JSON with a versioned, documented schema (dates ISO 8601).
- Acceptance: (a) seeded contact with data in every listed table → export contains each item, none from another contact or scope; (b) output is valid JSON matching a published TypeScript type/JSON schema; (c) not reachable over HTTP without the authorization policy (default: server-only, consistent with ADR 0028); (d) bounded/paginated for large histories; (e) documented that free-text mentions of the person in _other_ records cannot be found automatically.

### L-03 Complete erasure of a contact, including copies — **MUST**

- Sources: GDPR Art. 17(1), 5(1)(e), 19; revDSG Art. 6(4), 32(2) lit. c; CCPA § 1798.105(a),(c), 11 CCR § 7022.
- Capability: a **server-only** erasure operation for one contact that removes or irreversibly redacts: the contact; attribute values, notes, timeline entries (already cascade); **activity records linked only to that contact** (configurable: delete, or redact `title/description`); activity records linked also to other subjects (redact or detach — documented choice); **outbox payloads and their delivery rows** that contain the contact's data (delete if finished; for pending rows, cancel or redact before delivery); deal-contact links. It returns a machine-readable report (counts per table, ids). Emits only an id-bearing event (no PII).
- Acceptance: test seeds a unique marker string in every free-text/JSON field and in the contact's e-mail; after erasure, a full scan of all `crm*` tables in the scope finds **no** row containing the contact id, the marker or the e-mail; other contacts' data is untouched; the operation is idempotent; on adapters without transactions the partial-failure behaviour is documented.
- Note: the existing caveat (F-07) is acceptable as documented behaviour of `crmDeleteContact`, but an operation or doc described as "erasure" must not leave these copies (see conditional veto V-1).

### L-04 Rectification and propagation — **SHOULD**

- Sources: GDPR Art. 16, 5(1)(d), 19; revDSG Art. 32(1), 6(5); CCPA § 1798.106, 11 CCR § 7023.
- Capability: existing update endpoints suffice for the record itself. Document that previously emitted outbox payloads keep old values until pruned, and that `contact.updated` webhooks serve as recipient notification (Art. 19).
- Acceptance: privacy guide section "Rectification" names the update APIs, the outbox-copy behaviour and the prune call.

### L-05 Recipient notification of erasure — **MUST**

- Sources: GDPR Art. 19; CCPA § 1798.105(c)(1); revDSG (third-party notification, **K**).
- Capability: the L-03 erasure emits an event (existing `contact.deleted`, or a distinguishable variant, see Q-L-05) delivered through webhooks/handlers, carrying ids only, so downstream recipients can delete their copies.
- Acceptance: test asserts the event is recorded in the same transaction as the erasure (transactional mode), contains no field other than ids/scope (and optional reason), and is not suppressed when no other writes happen.

### L-06 Retention / storage limitation for outbox and deliveries — **MUST** (docs + recipe), **SHOULD** (built-in default)

- Sources: GDPR Art. 5(1)(e), 25(2); revDSG Art. 6(4), 7(3); CCPA § 1798.100(a)(3).
- Capability: MUST — documentation of a recommended retention period and a scheduling recipe for `crmPruneWebhookEvents` incl. `includeFailed`, and a statement that nothing is pruned automatically (F-06). SHOULD — a configurable retention option (e.g. `webhooks.retention`) used as the prune default, so "by default" behaviour is documented and finite once the deployer schedules the job.
- Acceptance: guide contains a copy-paste job; with the option set, a prune call without `olderThanSeconds` deletes finished rows older than the configured value (test); the default value is stated in docs.

### L-07 Webhook recipients transparency and payload minimisation — **MUST** (transparency), **SHOULD** (minimal payloads)

- Sources: GDPR Art. 5(1)(c), 25(2), 13(1)(e), 28, 44–49; revDSG Art. 6(2)–(3), 9, 16–17, 19(2) lit. c; CCPA § 1798.100(d), § 1798.140(ad),(ah), 11 CCR § 7051.
- Capability: MUST — documentation that each webhook URL is a recipient of personal data; per-event list of fields sent (from L-01); deployer checklist (contract/DPA, transfer assessment, CCPA service-provider terms); server-side ability to list all configured webhook endpoints per scope (exists via list endpoints — confirm). SHOULD — a per-webhook option to receive ids-only ("thin") payloads, so recipients that only need triggers do not get PII.
- Acceptance: doc table "event → personal-data fields"; if thin mode is shipped, a test asserts a thin-mode delivery body contains no record fields beyond ids/type/timestamps.

### L-08 Restriction of processing — **SHOULD** (documentation), **LATER** (capability)

- Sources: GDPR Art. 18; revDSG Art. 32(2) lit. a/b; BDSG § 35.
- Capability: v0.1.5 — documented pattern (e.g. custom attribute/tag + `authorize` policy denying update and excluding from webhooks via handler). LATER — first-class restriction flag that blocks updates and event emission for the record.
- Acceptance: guide section with a working policy snippet; LATER item tracked in roadmap.

### L-09 Objection / marketing suppression — **LATER** (documentation only in v0.1.5: SHOULD)

- Sources: GDPR Art. 21(2)–(3); revDSG Art. 30(2) lit. b; CCPA § 1798.120, § 1798.121.
- Capability: the library performs no marketing; document how to record an objection (custom attribute) and exclude contacts in segments/queries.
- Acceptance: guide paragraph; no code required.

### L-10 Security-of-processing documentation and invariants — **MUST**

- Sources: GDPR Art. 32, 25(1); revDSG Art. 8, DSV Art. 1–3; CCPA § 1798.100(e), § 1798.150; Cal. Civ. Code § 1798.81.5.
- Capability: a consolidated statement of the library's security properties (F-10, F-11) and the deployer's responsibilities (DB encryption at rest, TLS, Better Auth `secret` management and rotation impact, authorization policy, backups, access to server-only endpoints). Keep invariants: no record data in errors, logs or `lastError`.
- Acceptance: existing tests for error hygiene/`lastError` sanitization remain; new export/erasure operations add tests that their errors and logs contain no field values.

### L-11 Breach-relevant logging / audit trail support — **SHOULD** (documentation), **LATER** (read-audit hooks)

- Sources: GDPR Art. 33(3),(5), 32(1)(d); revDSG Art. 24; DSV Art. 4 (logging where required after DPIA).
- Capability: document that write events (`events` handlers/outbox) can feed an audit log, and that reads are **not** evented. Export (L-02) and erasure (L-03) operations emit or return records suitable for the deployer's request log. LATER: optional read/access audit hook.
- Acceptance: guide section; export/erasure return a report with timestamp, scope, subject id and counts.

### L-12 Privacy documentation for integrators — **MUST**

- Sources: GDPR Art. 13/14, 24, 25, 30, 35; revDSG Art. 7, 12, 19, 22; CCPA § 1798.100, § 1798.130.
- Capability: a `docs/guides/privacy.md` (name TBD) covering: role statement (§ 2), inventory (L-01), DSR recipes (L-02–L-05, L-08, L-09), retention (L-06), webhooks (L-07), security (L-10), special categories warning for free text and `properties` (GDPR Art. 9; revDSG Art. 5 lit. c; CCPA SPI § 1798.140(ae)), DPIA prompts, Austria § 1 DSG note on company data, and the "not legal advice / no compliance claim" statement (§ 6).
- Acceptance: document exists, linked from README and `docs/README.md`; contains none of the prohibited statements (§ 6); each section links to the API it describes.

### L-13 Operator (Better Auth user) footprint — **SHOULD**

- Sources: GDPR Art. 15, 17 (CRM operators/employees are data subjects too); BDSG § 26; revDSG Art. 25; CCPA § 1798.110 (employees are consumers since 2023).
- Capability: (a) document which CRM fields reference a user (ownerUserId, actorUserId, authorUserId, createdByUserId, linkedUserId) and that user deletion sets them null (F-08); (b) SHOULD — export by `linkedUserId` (self-service access for a contact who is also a user) and a server-only lookup of records referencing a user id.
- Acceptance: doc table; if shipped, test that lookup returns only same-scope rows.

### L-14 No sale/share, no telemetry, no undisclosed transmission — **MUST** (as invariant + statement)

- Sources: CCPA § 1798.120, § 1798.140(ad),(ah); GDPR Art. 5(1)(a), 25(2); revDSG Art. 6(2).
- Capability: the library itself transmits no personal data anywhere except deployer-configured webhook URLs (F-02, F-03). Keep it that way; state it in the privacy guide.
- Acceptance: CI/review check (e.g. grep for network primitives outside `src/modules/webhooks/transport.ts`) or an explicit review checklist item; README statement.

### L-15 Maintainer-side hygiene — **SHOULD**

- Sources: GDPR Art. 5(1)(c) (maintainer as controller of incidental data); general.
- Capability: issue/bug templates and SECURITY.md warn not to paste real personal data.
- Acceptance: templates contain the warning.

### Not raised as requirements (with reasoning)

- **Art. 22 / ADMT:** segments are rule-based filters without automated decisions of legal or similarly significant effect by themselves; deployer usage could change that. Mention in L-12 only.
- **Consent management:** lawful basis is the deployer's choice; the library need not store consent records (could be custom attributes). LATER at most.
- **Data residency / transfers:** the library stores data where the deployer's DB is; only webhooks create transfers (covered by L-07).

---

## 6. Statements that must NOT be made, and recommended wording

Must not appear in README, docs, package description, npm keywords, release notes or marketing:

- "GDPR compliant", "DSGVO-konform", "CCPA compliant", "nDSG-konform", "compliant with …" in any form.
- "certified", "audited", "approved by …", "privacy-certified", any seal or badge.
- "guarantees compliance", "makes you compliant", "fully erases all personal data" (unless L-03 acceptance is met, and then only scoped to CRM tables).
- "anonymises" for operations that only delete links or redact some fields (GDPR Recital 26 standard is high).
- Any statement that the maintainer is a processor or offers a DPA.

Recommended wording (adapt):

> better-auth-crm is a library that runs on your infrastructure. The maintainers
> do not receive or process the data you store with it. You decide how
> personal data is processed and remain responsible for meeting the data
> protection laws that apply to you (for example GDPR, Swiss FADP, CCPA).
> The library provides features that can support this — data export,
> erasure, retention tooling and documentation of the data it stores — but
> using them does not by itself make a deployment compliant. This
> documentation is not legal advice.

For feature descriptions: "supports data-subject access requests by …", "helps you implement erasure by …", "designed with data minimisation in mind: … ".

---

## 7. Assumptions

| ID   | Assumption                                                                                                                               | Impact if wrong                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| A-01 | The maintainer does not offer a hosted version, managed service or paid support that touches deployers' data.                            | Maintainer could become processor/service provider → DPA, Art. 28, CCPA contracts. |
| A-02 | Typical deployers process B2B contacts (natural persons) and may process consumer contacts; both are personal data.                      | —                                                                                  |
| A-03 | Deployers may put special-category data in free text (`description`, notes, activity text, `properties`); the library cannot prevent it. | Strengthens L-03/L-12.                                                             |
| A-04 | Webhook recipients may be outside the EEA/CH.                                                                                            | Transfer obligations (deployer).                                                   |
| A-05 | Backups are the deployer's responsibility and out of library scope (erasure from backups is a deployer process).                         | Doc note in L-12.                                                                  |

## 8. Open questions for the maintainer

| ID     | Question                                                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-L-01 | Erasure semantics for activity records linked to several subjects (e.g. a meeting with two contacts): delete, redact free text, or only detach? Default proposal: redact `title/description` + detach when other links remain; delete when the erased contact is the only link. |
| Q-L-02 | Should export include outbox payloads (they are copies of data already exported) or only their event ids/count? Proposal: ids + event type + createdAt; erasure must purge them regardless.                                                                                     |
| Q-L-03 | Is Austrian § 1 DSG protection of legal persons (company records) in scope for documentation? Proposal: one-paragraph note only.                                                                                                                                                |
| Q-L-04 | Is the library supplied "in the course of a commercial activity" (paid support, monetisation, use in GosieDigital products)? Relevant for EU CRA (reporting since 11 Sep 2026) and PLD 2024/2853 — outside WP-01, needs separate assessment.                                    |
| Q-L-05 | Should erasure emit `contact.deleted` (unchanged contract) or a new `contact.erased` event so recipients can distinguish legal erasure from ordinary deletes? Adding an event is additive (no `CRM_EVENT_VERSION` change).                                                      |
| Q-L-06 | Default retention value for outbox/deliveries (proposal: 30 days for succeeded, 90 days incl. failed) and whether a default should apply without explicit configuration.                                                                                                        |
| Q-L-07 | Should export/erasure be HTTP-exposed (with new `contact:export` / `contact:erase` actions) or server-only only in v0.1.5? Proposal: server-only (ADR 0028 pattern).                                                                                                            |

## 9. Veto

**No veto against the v0.1.4 baseline or the current branch.** Nothing found blocks v0.1.5 planning.

**Conditional vetoes (pre-registered for WP-03 and later phases):**

| ID  | Scope                                                          | Trigger                                                                                                                                                                                                    | Evidence                                                                                                                                      |
| --- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1 | Any v0.1.5 erasure/"delete personal data" API or documentation | Described as erasure while leaving the subject's data in `crmOutbox.payload`/`crmWebhookDelivery`, linked `crmActivityRecord` free text or `crmActivity.properties`, without an explicit, prominent caveat | F-05, F-06, F-07; GDPR Art. 17, CCPA § 1798.105 — a misleading erasure feature would lead deployers to make false statements to data subjects |
| V-2 | README, docs, package metadata, release notes                  | Any statement from § 6 "must not" list                                                                                                                                                                     | F-12; risk of misleading claims (e.g. UWG/Lanham-type misrepresentation; deployer reliance)                                                   |
| V-3 | Any code change                                                | Introduction of telemetry or any outbound transmission other than deployer-configured webhooks without opt-in and documentation                                                                            | F-02, F-03; CCPA "sale/share" characterisation, GDPR Art. 5(1)(a), 25(2)                                                                      |

---

## Sources consulted online (this session)

- CPPA, Updated Monetary Thresholds in CCPA — https://www.cppa.ca.gov/regulations/cpi_adjustment.html
- CPPA announcement 2024-12-17 — https://cppa.ca.gov/announcements/2024/20241217.html
- Onlinekommentar DSG Art. 25 — https://onlinekommentar.ch/de/kommentare/dsg25
- Onlinekommentar DSG Art. 28 — https://onlinekommentar.ch/de/kommentare/dsg28
- WEKA, Auskunftsrecht nach neuem Datenschutzrecht — https://www.weka.ch/themen/datenschutz-und-it-recht/datenschutz-umsetzen/article/auskunftsrecht-das-auskunftsrecht-nach-neuem-datenschutzrecht/
- BJ FAQ Datenschutzrecht — https://www.bj.admin.ch/dam/bj/de/data/staat/datenschutz/faq-dsr.pdf.download.pdf/faq-dsr-d.pdf
