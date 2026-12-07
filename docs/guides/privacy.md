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
is used, are the controller of that data.

The library runs entirely in your own infrastructure and sends nothing to
its maintainers (no telemetry). Through the library, the maintainers
therefore do not receive or process your CRM data, and they are not your
processor for it. A separate service under which someone gets access to
your data is a separate question. The library's only network access is the
webhook transport, to URLs you configure
(`tests/unit/egress-guard.test.ts` › "finds no network access outside the
transport").

Your hosting and database providers, and the receivers
of your webhooks, may be your processors or recipients (section 7).

If you run the CRM for your own customers (as a SaaS), you are usually
their **processor** for the data they put in it, and you need an Art. 28
agreement with each customer.

**Which laws apply depends on you**: where you are established, whom you
offer goods or services to or whose behaviour you monitor, and, for the
CCPA, whether you meet its thresholds. The GDPR, the German BDSG[u], the
Austrian DSG, the Swiss DSG[u] and the CCPA are examples. Do not assume
that any of them applies, or that none does; determine it for your
deployment (section 3, item 1).

## 2. What the CRM stores

The [data inventory](../legal/data-inventory.md) lists every table and
field, what it can hold, and what happens to it on deletion. In short: the
CRM stores names, contact details, free text (notes, activity records,
descriptions) and custom attribute values as ordinary database columns,
and copies of contact data in stored webhook events until they are pruned.

- **Special categories of data** (health, religion, political opinions,
  trade-union membership and the like; GDPR Art. 9), **data about criminal
  convictions and offences** (Art. 10) and **data about children** get no
  special handling in the CRM: no separate storage, no extra protection, no
  marking. Do not store them unless you have a basis under Art. 9(2) or
  Art. 10 (for children, unless you have assessed that you may), and decide
  how you protect them. They usually arrive through free text,
  which the CRM stores as written:
  - notes (`content`) and activity records (`title`, `description`);
  - the `description` of contacts, companies, deals, tags and segments, a
    contact's `jobTitle`, deal, tag and segment names (a segment named
    "patients on X" is itself a statement about health), and a contact's
    `role` on a deal;
  - custom attribute values, and the attribute definitions you create
    (a `diagnosis` attribute invites health data);
  - timeline `properties` written with `crmTrackActivity`;
  - copies of all of these in stored webhook events, until they are
    pruned.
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
    monitoring). Usually not triggered by an ordinary B2B CRM; counsel to confirm
    per deployment.
11. CCPA (if a "business"): notice at collection (§ 1798.100(b)[u]),
    privacy policy, "Do Not Sell or Share" link if selling/sharing, honoring
    opt-out preference signals (11 CCR[u] § 7025), service-provider
    contracts, risk assessments from 1 Jan 2026 where 11 CCR[u] § 7150
    triggers apply. Outside the library.

## 4. Requests from the people in your CRM

**Verify the requester's identity before you call any of these** (GDPR
Art. 12(6); 11 CCR § 7060 ff.[u]). `crmExportContactData` and
`crmEraseContact` return or destroy a person's data and do not check who is
asking. They are server-only: never put them behind a route without your
own authentication and authorization (see
[security.md](../architecture/security.md)). The ordinary update calls have
HTTP routes and run under your `authorize` policy, like any other change.

| Request                         | What to call                                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access, portability             | `crmExportContactData` ([details](../architecture/contacts.md#exporting-a-contacts-data-crmexportcontactdata-server-only)): raw material for your answer, as JSON, not a finished answer |
| Rectification                   | the ordinary update calls (`crmUpdateContact`, …)                                                                                                                                        |
| Erasure                         | `crmEraseContact`, following [the steps in the erasure guide](erasure.md#10-erase-a-person-step-by-step)                                                                                 |
| Restriction, objection, consent | section 5                                                                                                                                                                                |

**If access and erasure are both requested, export first, then erase.**
After the erasure the export can no longer find the contact.

**After any `500 CONTACT_ERASURE_FAILED`, check that your own downstream
cleanup ran for that contact id, and run it if not.** A repeated call
completes the CRM's own erasure; it never runs your hooks or handlers
again. If storing `contact.deleted` fails, the `afterDelete` hooks run but
the in-process handler does not, so do downstream cleanup in an
`afterDelete` hook, or check it after every `500`. A hook that throws is
logged and does not stop the `500`
([erasure guide §7](erasure.md#7-failures-and-recovery);
`tests/integration/contact-erasure.test.ts` › "recording contact.deleted
fails after the contact row is deleted: 500, the hook runs, the handler
does not"; › "an afterDelete hook that throws after the failure does not
stop the 500 or the handler").

A receiver of your webhooks learns of an erasure only if its webhook
subscribes to `contact.deleted` (or `"*"`); tell every other recipient
yourself ([erasure guide, section 4](erasure.md#4-receivers)).

### Which webhooks received the data, after an erasure

An erasure keeps each erased event as a marker
(`{ "erased": true, "subject": { "type": "contact", "id": "…" } }`), and
keeps its delivery rows, until they are pruned. The delivery rows name the
webhooks that received the event. Until pruning, you can list them by
reading those rows yourself
(`tests/integration/privacy-guide-recipes.test.ts` › "the recipient lookup
finds the webhook that received an erased contact's event"; › "the
recipient lookup pages: more than 100 deliveries of one chunk of events are
all found (AUD-015-D10)"). Every read pages with `limit`: without one,
Better Auth returns at most 100 rows by default and does not say that more exist:

```ts
// Reads stored rows directly. Their shape, including the `{ json: "…" }`
// wrapper around each stored payload, may change in a minor release.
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
      // The payload is stored as `{ json: "<the event's JSON text>" }`.
      const stored = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      const payload = typeof stored?.json === "string" ? JSON.parse(stored.json) : undefined;
      if (payload?.erased === true && payload.subject?.id === contactId) {
        erasedEventIds.push(row.id);
      }
    }
    if (rows.length < page) break;
  }
  type Delivery = { webhookId: string; status: string; deliveredAt: Date | null };
  const deliveries: Delivery[] = [];
  for (let i = 0; i < erasedEventIds.length; i += page) {
    // One chunk of events can have more deliveries than one page: page them too.
    for (let offset = 0; ; offset += page) {
      const rows = await adapter.findMany<Delivery>({
        model: CRM_MODELS.webhookDelivery,
        where: [
          { field: "scopeId", value: scopeId },
          { field: "outboxId", operator: "in", value: erasedEventIds.slice(i, i + page) },
        ],
        sortBy: { field: "id", direction: "asc" },
        limit: page,
        offset,
      });
      deliveries.push(...rows);
      if (rows.length < page) break;
    }
  }
  return deliveries;
}
```

This reads every stored event of the scope, so it costs as much as an
erasure ([cost](erasure.md#9-cost-and-scale)); run it as a background job.
A `500` or a timeout means "repeat", never "nothing found". It shows
recipients only while the delivery rows are not pruned and the webhook is
not deleted. Look up each `webhookId` (`crmGetWebhook`) to see which
receiver it is, and in your answer name the recipient by organization or
category, not by URL: a URL can carry a receiver's credential. Deleting a
webhook deletes its delivery rows, so record a webhook's URL, description
and active period before you delete it.

## 5. Restriction, consent and preferences

The CRM has no consent or restriction records of its own; this release
adds none. The recipes below model them with custom attributes, hooks,
segments and timeline entries.

Keep four things apart:

1. The **lawful basis** of each purpose (consent, contract, legitimate
   interests: GDPR Art. 6(1)). Document it per purpose (section 3,
   item 2).
2. **Marketing consent or permission** (GDPR Art. 7; for e-mail also
   national rules, see below).
3. **Communication preferences**, such as channel or frequency. They are
   not consent.
4. The **evidence and history** of each consent and each withdrawal: who
   agreed to which text, when, how, and when they withdrew.

**A custom attribute is not, on its own, evidence of consent** (GDPR
Art. 7(1)). It holds the current state and can be changed; it does not
record who consented to which text, when and how, or when consent was
withdrawn. Keep that evidence in a record meant for it. The timeline
entries in the recipe below are a history kept with the contact: they are
deleted with it, so they are not a complete record of consent either.

> **Marketing permission.** Under EU and Swiss rules on electronic
> marketing (for example UWG-DE § 7[u], TKG-AT § 174[u], UWG-CH
> Art. 3(1)(o)[u]), marketing e-mail generally needs the recipient's prior
> consent (opt-in). Narrow exceptions exist, for example for similar
> products offered to existing customers who were told they can object and
> did not. Check the conditions that apply to you. Opt-out models are the
> exception, not the default. Under the CCPA/CPRA, an opt-out of the sale or
> sharing of personal information is not consent, and the CRM does not
> store it.

> **Consent is evidence, not a lawful basis by itself.** Recording consent
> does not by itself make processing lawful. If you rely on consent, record
> its purpose, channel, time, source and the version of the text the person
> agreed to (GDPR Art. 7(1)), make withdrawal as easy as giving consent
> (Art. 7(3)), and record the withdrawal with its time. Preferences such as
> channel or frequency are not consent. This recipe is not legal advice.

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

Record each consent decision, and each withdrawal, as a timeline entry, and
keep the current state in the attribute. Timeline entries are deleted with
the contact (`tests/integration/contacts.test.ts` › "deletes the contact
and its dependent rows only, keeping users, deals, tags and other scopes").
If proof of consent must outlive an erasure (for example for legal claims),
keep a minimal record outside the contact, under a retention exception you
have assessed.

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

> **Objection to direct marketing.** When a person objects to direct
> marketing (GDPR Art. 21(2) and (3)), their data may no longer be used for
> that purpose, whatever the lawful basis of your other processing. Record
> the objection as a suppression flag (for example a custom attribute) and
> make every outreach query and segment exclude flagged contacts. Keeping a
> minimal suppression entry after other data is erased is how many
> controllers keep honoring the objection. Whether you may keep it is your
> assessment.

Check the flags before every marketing send. Restricted data may not be
used for marketing either, whatever the consent
(`tests/integration/privacy-guide-recipes.test.ts` › "the send check
refuses an objection or a restriction, whatever the consent"):

```ts
function mayEmailMarketing(contact: { attributes?: Record<string, unknown> }): boolean {
  const attributes = contact.attributes ?? {};
  // An objection suppresses marketing whatever the lawful basis.
  if (attributes.marketing_objection === true) return false;
  // Restricted data may not be used for marketing, whatever the consent.
  if (attributes.processing_restricted === true) return false;
  return attributes.email_marketing_consent === true;
}
```

and build every outreach segment or query so that it excludes them. A
missing attribute never matches a comparison, and `isNull` on an attribute
is accepted only at the top level of a filter (as the whole filter or in its
top-level `and`, never under an `or`;
[query.md](../architecture/query.md#how-a-query-runs)), so set the flags to `true`
or clear them (`null`), never to `false`
(`tests/integration/privacy-guide-recipes.test.ts` › "the outreach segment
excludes objections and restrictions, set or unset"):

```ts
// Contacts that may receive marketing e-mail: consent given, no objection,
// processing not restricted. Set the two flags to true or clear them (null),
// never to false: "not flagged" is then a top-level isNull, which matches a
// contact that never had the attribute too.
async function createOutreachSegment(headers: Headers) {
  return auth.api.crmCreateSegment({
    body: {
      entityType: "contact",
      name: "E-mail marketing: allowed",
      filter: {
        and: [
          { field: "attributes.email_marketing_consent", op: "eq", value: true },
          { field: "attributes.marketing_objection", op: "isNull" },
          { field: "attributes.processing_restricted", op: "isNull" },
        ],
      },
    },
    headers,
  });
}
```

**Restriction of processing** (Art. 18). While processing is restricted,
you may still store the data, and use it with the person's consent, for
legal claims, to protect another person, or for an important public
interest (Art. 18(2)); the contact remains technically readable and
exportable, for example to answer the person's own request. Mark the
contact, exclude it from outreach (the segment above), and refuse changes
while the mark is set, except lifting it. `before*` hooks veto the change
before anything is written: an update of the contact, linking or unlinking
its Better Auth user, assigning or removing a tag, and linking it to or
unlinking it from a deal (`tests/integration/privacy-guide-recipes.test.ts`
› "a restricted contact refuses changes except lifting the restriction,
and stays readable"; › "links, tags and deal links of a restricted contact
are refused; delete and erase stay possible"). The tag and deal hooks get
only the contact's id, so they read the mark from the stored rows:

```ts
// Reads stored rows directly; their shape may change in a minor release.
async function isRestricted(scopeId: string, contactId: string): Promise<boolean> {
  const { adapter } = await auth.$context;
  const definition = await adapter.findOne<{ id: string }>({
    model: CRM_MODELS.attributeDefinition,
    where: [
      { field: "scopeId", value: scopeId },
      { field: "entityType", value: "contact" },
      { field: "key", value: "processing_restricted" },
    ],
  });
  if (!definition) return false;
  const value = await adapter.findOne<{ valueBoolean: unknown }>({
    model: CRM_MODELS.attributeValue,
    where: [
      { field: "scopeId", value: scopeId },
      { field: "definitionId", value: definition.id },
      { field: "contactId", value: contactId },
    ],
  });
  // Some databases return booleans as 1 and 0.
  return Boolean(value?.valueBoolean);
}

function refuseRestricted(): never {
  throw APIError.from("FORBIDDEN", {
    code: "CONTACT_RESTRICTED",
    message: "Processing of this contact is restricted",
  });
}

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
        if (!liftsOnly) refuseRestricted();
      },
      beforeLinkUser: ({ contact }) => {
        if (contact.attributes?.processing_restricted === true) refuseRestricted();
      },
      beforeUnlinkUser: ({ contact }) => {
        if (contact.attributes?.processing_restricted === true) refuseRestricted();
      },
    },
    tag: {
      beforeAssign: async ({ entityType, entityId, ctx }) => {
        if (entityType === "contact" && (await isRestricted(ctx.scopeId, entityId))) {
          refuseRestricted();
        }
      },
      beforeUnassign: async ({ entityType, entityId, ctx }) => {
        if (entityType === "contact" && (await isRestricted(ctx.scopeId, entityId))) {
          refuseRestricted();
        }
      },
    },
    deal: {
      beforeLinkContact: async ({ contactId, ctx }) => {
        if (await isRestricted(ctx.scopeId, contactId)) refuseRestricted();
      },
      beforeUnlinkContact: async ({ contactId, ctx }) => {
        if (await isRestricted(ctx.scopeId, contactId)) refuseRestricted();
      },
    },
  },
});
```

The attribute and the hooks alone are not enough: also exclude restricted
contacts from every outreach segment and query (the segment above).

**Deleting and erasing a restricted contact are deliberately not blocked by
this recipe**, because erasure can become due while processing is
restricted (for example when the person asks for it). But a restriction
under GDPR Art. 18(1)(b) or (c) exists because the person wants the data
kept: do not delete or erase such a contact unless the person asks for it
or the restriction ends. If your process needs a hard stop, add a
`beforeDelete` veto that your erasure procedure can lift
(`tests/integration/privacy-guide-recipes.test.ts` › "a contact
beforeDelete veto stops both crmDeleteContact and crmEraseContact").

The hooks cover only the calls named
above, made through the CRM's API. They do not stop reads, exports, notes
and activity records about the contact, `crmTrackActivity`, or your own
code reading the database. Nor do they stop the changes the CRM makes to a
restricted contact because another record is deleted
(`tests/integration/privacy-guide-recipes.test.ts` › "deleting a company,
tag, deal, user or the attribute still changes a restricted contact"):

- deleting the contact's company clears its `companyId`;
- deleting a tag removes it from the contact;
- deleting a deal removes the contact's link to it;
- deleting the linked or owning Better Auth user clears `linkedUserId` or
  `ownerUserId`;
- deleting the `processing_restricted` attribute definition deletes the
  mark itself, from every contact.

**Never delete the `processing_restricted` or `marketing_objection`
attribute definitions while they are in use.** Deleting a definition
deletes its values from every contact: restricted contacts and people who
objected to direct marketing then fall back into your outreach, silently.
A send check such as `mayEmailMarketing` lets them through at once; a
saved segment that filters on the flag fails with `409 SEGMENT_INVALID`
until you change its filter or define the flag again, and then includes
them (`tests/integration/privacy-guide-recipes.test.ts` › "deleting a
company, tag, deal, user or the attribute still changes a restricted
contact"). Grant `attribute:delete` only to administrators, and if you
retire these flags, move them to their replacement first.

Guard the other deletes in your own code if they matter to you. Apply the same
exclusion wherever your application uses contacts for outreach or passes
them to other systems.

## 6. Retention

**Nothing is pruned unless you schedule it.** Choose retention periods for
each kind of data and schedule the prune job:
[retention.md](retention.md#nothing-is-pruned-unless-you-schedule-it).

When a customer organization that is one scope leaves, and its CRM data
must be deleted or returned, follow [scope-purge.md](scope-purge.md).

## 7. Webhooks: recipients and transfers

Every webhook receives copies of personal data. For each receiver:

- decide whether it processes the data on your behalf (then you need a
  processing agreement, Art. 28) or is a recipient in its own right;
- if it is outside the EEA or Switzerland, you need a transfer basis.
  Adequacy decisions can change (the EU-US Data Privacy Framework is under
  appeal, C-703/25 P): check the transfer basis again when one does;
- if you are a CCPA "business", a receiver acting for you needs a
  service-provider or contractor contract[u];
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
example), search by their user id before you delete the user.

Ids inside timeline `properties` and stored webhook events are **kept**
when the user is deleted. The built-in timeline entries that hold one are
`crm.contact.linked` and `crm.contact.unlinked` (`userId`) and
`crm.contact.owner_changed`, `crm.company.owner_changed` and
`crm.deal.owner_changed` (`from`, `to`); entries your code writes with
`crmTrackActivity` hold whatever you put in `properties`. The recipe below
replaces every value that is exactly the id, at any depth, in every entry
(`tests/integration/privacy-guide-recipes.test.ts` › "the user-id scrub
removes a deleted user's id from every timeline entry and keeps the
entries"). It does not change an id inside longer text (such as
`"assigned by <id>"`) or an id used as a property name: search the entry
types your own code writes for those. It returns the number of entries it
changed, so a second run returns 0 (› "the user-id scrub keeps an id inside
longer text or used as a property name, and a repeat changes nothing"):

```ts
// Reads and updates stored rows directly; the shape may change in a minor release.
async function scrubUserIdFromTimeline(userId: string, replacement = "[deleted user]") {
  const { adapter } = await auth.$context;
  const replace = (value: unknown): unknown => {
    if (value === userId) return replacement;
    if (Array.isArray(value)) return value.map(replace);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
    }
    return value;
  };
  const page = 500;
  let changed = 0;
  for (let offset = 0; ; offset += page) {
    const rows = await adapter.findMany<{ id: string; properties: unknown }>({
      model: CRM_MODELS.activity,
      sortBy: { field: "id", direction: "asc" },
      limit: page,
      offset,
    });
    for (const row of rows) {
      const stored =
        typeof row.properties === "string" ? JSON.parse(row.properties) : row.properties;
      const next = replace(stored);
      // Only entries whose properties really change are written and counted.
      if (JSON.stringify(next) === JSON.stringify(stored)) continue;
      await adapter.update({
        model: CRM_MODELS.activity,
        where: [{ field: "id", value: row.id }],
        update: { properties: next },
      });
      changed++;
    }
    if (rows.length < page) return changed;
  }
}
```

Whether and when to run it is your decision. The id alone is pseudonymous:
scrub it where it can still be linked to the person, for example while
your logs, backups or other systems still map it to them. Run it after the
user is deleted. The scrub changes timeline entries that are otherwise
never changed, so an entry no longer shows exactly what was recorded at
the time. It reads every timeline entry of every scope, so run it as a
background job. The replacement is a string, so code that reads the built-in types
still gets a string where it expects one. Stored webhook events also hold
the id (for example in owner fields and in `contact.linked`); they are
not rewritten, and go when you prune them
([retention.md](retention.md#prune-the-outbox-on-a-schedule)).

## 11. Company records in Austria

Company records (`crmCompany`) may enjoy secrecy protection in Austria
(DSG-AT § 1) even where the GDPR does not apply. The wording of § 1 was
checked; how far it protects legal persons is not settled, and the account
of the 2018 amendment below was not checked against an official source: the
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
links or redacts some fields. For the library, the maintainers are not
your processor and do not offer a DPA.

<!-- claims-allowlist:end -->
