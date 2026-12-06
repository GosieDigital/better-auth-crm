# Privacy guide for integrators

How to use the CRM when the data in it is about people: who is responsible
for what, how to answer requests from the people in your CRM, and where
the library's part ends. It links to the detailed pages instead of
repeating them:

- [Erasing a person](erasure.md): what an erasure deletes, keeps and leaves
  to you.
- [Retention](retention.md): how long stored data stays, and pruning.
- [Exporting a contact's data](../architecture/contacts.md#exporting-a-contacts-data-crmexportcontactdata-server-only).
- [Data inventory](../legal/data-inventory.md): every stored field.

**This guide is not legal advice.** It describes what the library does and
what it leaves to you. Whether your use of it meets the law that applies to
you is for you and your counsel to decide. Citations marked `[u]` refer to
legal texts that were not checked against an official source when this
guide was written; check them before you rely on them.

## 1. Roles

You, the organization that deploys the CRM and decides why and how its data
is used, are the controller of that data. The library's maintainers do not
receive, host or process your data, and act neither as your controller nor
as your processor. Your hosting and database providers, and the receivers
of your webhooks, may be your processors or recipients (section 7).

## 2. What the CRM stores

The [data inventory](../legal/data-inventory.md) lists every table and
field, what it can hold, and what happens to it on deletion. In short: the
CRM stores names, contact details, free text (notes, activity records,
descriptions) and custom attribute values as ordinary database columns,
and copies of contact data in stored webhook events until they are pruned.

- **Special categories of data** (health, religion, political opinions and
  the like; GDPR Art. 9) get no special handling in the CRM. Do not put them
  in free-text fields or custom attributes unless you have assessed that
  you may, and how you protect them.
- **Your operators are people too.** Their Better Auth user ids are stored
  in the fields listed in
  [References to Better Auth users](../architecture/security.md#references-to-better-auth-users)
  (section 10).

## 3. Your checklist

These are your duties as the deployer, as the legal register lists them.
Where the library has a tool for one, it is linked; the rest are outside
the library.

1. Determine whether GDPR / DSG-CH[u] / CCPA apply to your deployment.
2. Choose and document a legal basis per purpose (GDPR Art. 6): typically
   contract (6(1)(b)) or legitimate interests (6(1)(f), with a balancing
   test) for B2B CRM; consent (6(1)(a)) where marketing law requires it.
   Recording consent: section 5.
3. Inform contacts (Art. 13/14) including when data was obtained from third
   parties; Art. 14(3) deadlines (≤ 1 month, or first communication).
   Outside the library.
4. Record of processing (Art. 30; DSG-CH[u] Art. 12). The
   [data inventory](../legal/data-inventory.md) lists what the CRM stores.
5. DPAs with your hosting and database providers, and with every webhook
   receiver that processes on your behalf (Art. 28). Section 7.
6. Transfer basis for every webhook URL outside the EEA/CH. Section 7.
7. Retention schedule and scheduled jobs: [retention.md](retention.md).
8. Data subject request procedure using the export and erasure calls:
   section 4.
9. Security: encryption at rest, backups, access policy (`authorize`), role
   design; restrict `webhook:create`/`webhook:update` to admins. Section 9.
10. DPIA (Art. 35) **conditional**: only if processing is likely high-risk
    (e.g. large-scale profiling, special categories, systematic
    monitoring). Not triggered by an ordinary B2B CRM; counsel to confirm
    per deployment.
11. CCPA (if a "business"): notice at collection (§ 1798.100(b)[u]),
    privacy policy, "Do Not Sell or Share" link if selling/sharing, honoring
    opt-out preference signals (11 CCR[u] § 7025), service-provider
    contracts, risk assessments from 1 Jan 2026 where 11 CCR[u] § 7150
    triggers apply. Outside the library.

## 4. Requests from the people in your CRM

**Verify the requester's identity before you call any of these** (GDPR
Art. 12(6); 11 CCR § 7060 ff.[u]). The calls below return or destroy a
person's data and do not check who is asking. They are server-only: never
put them behind a route without your own authentication and authorization
(see [security.md](../architecture/security.md)).

| Request                         | What to call                                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access, portability             | `crmExportContactData` ([details](../architecture/contacts.md#exporting-a-contacts-data-crmexportcontactdata-server-only)): raw material for your answer, as JSON, not a finished answer |
| Rectification                   | the ordinary update calls (`crmUpdateContact`, …)                                                                                                                                        |
| Erasure                         | `crmEraseContact`, following [the steps in the erasure guide](erasure.md#10-erase-a-person-step-by-step)                                                                                 |
| Restriction, objection, consent | section 5                                                                                                                                                                                |

**If access and erasure are both requested, export first, then erase.**
After the erasure the export can no longer find the contact.

A receiver of your webhooks learns of an erasure only if its webhook
subscribes to `contact.deleted` (or `"*"`); tell every other recipient
yourself ([erasure guide, section 4](erasure.md#4-receivers)).

### Which webhooks received the data, after an erasure

An erasure keeps each erased event as a marker
(`{ "erased": true, "subject": { "type": "contact", "id": "…" } }`), and
keeps its delivery rows, until they are pruned. The delivery rows name the
webhooks that received the event. Until pruning, you can list them by
reading those rows yourself:

```ts
// Reads stored rows directly; the shape may change in a minor release.
async function recipientsAfterErasure(scopeId: string, contactId: string) {
  const { adapter } = await auth.$context;
  const page = 100;
  const erasedEventIds: string[] = [];
  for (let offset = 0; ; offset += page) {
    const rows = await adapter.findMany<{ id: string; payload: unknown }>({
      model: CRM_MODELS.outbox,
      where: [{ field: "scopeId", value: scopeId }],
      sortBy: { field: "id", direction: "asc" },
      limit: page,
      offset,
    });
    for (const row of rows) {
      const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      if (payload?.erased === true && payload.subject?.id === contactId) {
        erasedEventIds.push(row.id);
      }
    }
    if (rows.length < page) break;
  }
  const deliveries: { webhookId: string; status: string; deliveredAt: Date | null }[] = [];
  for (let i = 0; i < erasedEventIds.length; i += page) {
    deliveries.push(
      ...(await adapter.findMany<{ webhookId: string; status: string; deliveredAt: Date | null }>({
        model: CRM_MODELS.webhookDelivery,
        where: [
          { field: "scopeId", value: scopeId },
          { field: "outboxId", operator: "in", value: erasedEventIds.slice(i, i + page) },
        ],
      })),
    );
  }
  return deliveries;
}
```

This reads every stored event of the scope, so it costs as much as an
erasure ([cost](erasure.md#9-cost-and-scale)); run it as a background job.
A `500` or a timeout means "repeat", never "nothing found". Look up each
`webhookId` (`crmGetWebhook`) for its URL and description, unless the
webhook was deleted: deleting a webhook deletes its delivery rows, so record
a webhook's URL, description and active period before you delete it.

## 5. Restriction, consent and preferences

<!-- PENDING: Q-03 -->

**Pending maintainer confirmation:** the CRM has no consent or restriction
records of its own in this release. The recipes below model them with
custom attributes, hooks and timeline entries. This recipe is not legal
advice: it shows one way to store the information, not whether your
processing is lawful.

Keep three things apart:

- **The lawful basis** of each purpose (consent, contract, legitimate
  interests: GDPR Art. 6(1)). Document it per purpose (section 3, item 2).
- **The permission to send marketing** under UWG-DE § 7[u], TKG-AT § 174[u]
  and UWG-CH Art. 3(1)(o)[u], including their existing-customer exception.
  In the EU, e-mail marketing generally needs prior opt-in; "opt-out"
  models are the exception, not the default. The CCPA's opt-out of sale or
  sharing concerns a different activity, which the library does not
  perform.
- **Preferences** (channel, frequency). They are not consent.

Define the attributes once per scope:

```ts
const consentAttributes: {
  key: string;
  label: string;
  type: "boolean" | "enum";
  options?: string[];
}[] = [
  { key: "email_marketing_consent", label: "E-mail marketing consent", type: "boolean" },
  { key: "marketing_objection", label: "Objected to direct marketing", type: "boolean" },
  {
    key: "preferred_channel",
    label: "Preferred channel",
    type: "enum",
    options: ["email", "phone", "none"],
  },
  { key: "processing_restricted", label: "Processing restricted", type: "boolean" },
];

async function defineConsentAttributes(headers: Headers) {
  for (const attribute of consentAttributes) {
    await auth.api.crmCreateAttribute({ body: { entityType: "contact", ...attribute }, headers });
  }
}
```

Record each consent decision as a timeline entry, with purpose, channel,
timestamp, source and the version of the consent text, so you can show
that consent was given (Art. 7(1)). Record a withdrawal the same way, with
its own timestamp; make withdrawing as easy as giving consent (Art. 7(3)).
Timeline entries are deleted with the contact
(`tests/integration/contacts.test.ts` › "deletes the contact and its
dependent rows only, keeping users, deals, tags and other scopes").

```ts
async function recordConsent(
  headers: Headers,
  input: {
    scopeId: string;
    contactId: string;
    given: boolean;
    purpose: string;
    channel: "email" | "phone";
    textVersion: string;
    source: string;
  },
) {
  // The evidence: one timeline entry per decision, with its timestamp.
  await auth.api.crmTrackActivity({
    body: {
      scopeId: input.scopeId,
      contactId: input.contactId,
      type: input.given ? "consent.given" : "consent.withdrawn",
      properties: {
        purpose: input.purpose,
        channel: input.channel,
        textVersion: input.textVersion,
        source: input.source,
      },
    },
  });
  // The current state, for filters and segments.
  await auth.api.crmUpdateContact({
    body: { contactId: input.contactId, attributes: { email_marketing_consent: input.given } },
    headers,
  });
}
```

Record an objection to direct marketing (Art. 21(3)) as a suppression flag
that applies whatever the lawful basis, and check it before every
marketing send:

```ts
function mayEmailMarketing(contact: { attributes?: Record<string, unknown> }): boolean {
  const attributes = contact.attributes ?? {};
  // An objection suppresses marketing whatever the lawful basis.
  if (attributes.marketing_objection === true) return false;
  return attributes.email_marketing_consent === true;
}
```

**Restriction of processing** (Art. 18): mark the contact, and refuse
changes while the mark is set, except lifting it. A `before*` hook vetoes
the update before anything is written
(`tests/integration/hooks.test.ts` › "contacts, companies and deals: hooks
see custom attributes").

```ts
crm({
  customAttributes: true,
  hooks: {
    contact: {
      beforeUpdate: ({ input, contact }) => {
        if (contact.attributes?.processing_restricted !== true) return;
        const fields = Object.keys(input).filter((key) => key !== "contactId");
        const attributes = Object.keys(input.attributes ?? {});
        const liftsOnly =
          fields.length === 1 &&
          fields[0] === "attributes" &&
          attributes.length === 1 &&
          attributes[0] === "processing_restricted";
        if (!liftsOnly) {
          throw APIError.from("FORBIDDEN", {
            code: "CONTACT_RESTRICTED",
            message: "Processing of this contact is restricted",
          });
        }
      },
    },
  },
});
```

This covers updates of the contact through the CRM's API only. It does not
stop reads, exports, notes and activity records about the contact,
`crmTrackActivity`, or your own code reading the database. Add the same
check where your application uses the contact's data (marketing sends,
exports to other systems).

## 6. Retention

**Nothing is pruned unless you schedule it.** Choose retention periods for
each kind of data and schedule the prune job:
[retention.md](retention.md#nothing-is-pruned-unless-you-schedule-it).

## 7. Webhooks: recipients and transfers

Every webhook receives copies of personal data. For each receiver:

- decide whether it processes the data on your behalf (then you need a
  processing agreement, Art. 28) or is a recipient in its own right;
- if it is outside the EEA or Switzerland, you need a transfer basis;
- subscribe it to `contact.deleted` if it receives contact data, so it can
  delete its copy ([erasure guide, section 4](erasure.md#4-receivers));
- record its URL, description and active period before you delete it.

Restrict who may create and change webhooks: grant `webhook:create` and
`webhook:update` (and `webhook:rotate`, `webhook:delete`) only to
administrators in your `authorize` policy.

## 8. Segments

A segment filter can hold a literal e-mail address or name, and erasing a
contact does not change it. Filter on ids, tags or attributes rather than
on a person's e-mail address or name
([erasure guide, section 5](erasure.md#5-what-you-must-find-yourself)).

## 9. Security

What the library does and what you must do (encryption at rest, TLS,
backups, logs, the Better Auth secret):
[Personal data: the library's part and yours](../architecture/security.md#personal-data-the-librarys-part-and-yours).

## 10. Operators who are also data subjects

An operator's user id is stored on what they own, create or change
([References to Better Auth users](../architecture/security.md#references-to-better-auth-users)).
Deleting their Better Auth user clears those references and keeps the data
they created (`tests/integration/relationships.test.ts` › "deleting a
Better Auth user clears every CRM reference to it and deletes no CRM
data"). To find what an operator wrote (for an access request, for
example), search by their user id before you delete the user; ids inside
timeline `properties` and stored events are kept.

## 11. Company records in Austria

Company records (`crmCompany`) may enjoy secrecy protection in Austria
(DSG-AT § 1) even where the GDPR does not apply. This is unverified: the
prevailing reading is that § 1 DSG still protects legal persons, because
the 2018 amendment that would have limited it to natural persons did not
pass; scope and enforcement are contested. If Austrian law applies to you,
ask counsel.

## 12. What this library does not claim

<!-- claims-allowlist:start -->

The library, its documentation and its maintainers do not say that a
deployment is "GDPR compliant", "DSGVO-konform", "CCPA compliant",
"nDSG-konform" or "compliant with" any law; that the library is
"certified", "audited" or "approved by" anyone, or carries any seal; that
it "guarantees compliance" or "makes you compliant"; that it "fully erases
all personal data"; or that it "anonymises" data when it only deletes
links or redacts some fields. The maintainers are not your processor and
do not offer a DPA.

<!-- claims-allowlist:end -->
