import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { guideBlock, runGuideCode } from "../helpers/guide-code";
import { getTestKinds } from "../helpers/test-instance";
import { outboxFor } from "../helpers/transactions";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Runtime check of the docs/guides/privacy.md recipes (IMP-09; legal §27
 * F-6 point 6; AUD-015-D08, D09). Each test runs the guide's own code,
 * read from the Markdown file (tests/helpers/guide-code.ts), not a copy:
 * - §4 `recipientsAfterErasure` finds the webhook that received an erased
 *   contact's event;
 * - §5 the outreach segment excludes objections and restrictions, also
 *   when the attribute was never set;
 * - §5 the restriction hooks refuse every change the guide names, except
 *   lifting the mark, while the contact can still be read, exported,
 *   deleted and erased (Art. 18(2)).
 */

const GUIDE = "docs/guides/privacy.md";

type Holder = { auth?: { $context: unknown } };

/** The auth instance the guide's code calls `auth`, bound once the world exists. */
function lateAuth(holder: Holder) {
  return {
    get $context() {
      return holder.auth?.$context;
    },
    get api() {
      return (holder.auth as { api?: unknown } | undefined)?.api;
    },
  };
}

/** The hooks of the guide's restriction block, with `auth` bound late. */
function guideRestrictionHooks(holder: Holder): unknown {
  let options: { hooks?: unknown } | undefined;
  runGuideCode(
    guideBlock(GUIDE, "function isRestricted"),
    {
      auth: lateAuth(holder),
      CRM_MODELS,
      APIError,
      crm: (o: { hooks?: unknown }) => {
        options = o;
      },
    },
    [],
  );
  if (!options?.hooks) throw new Error("the guide's restriction block passes no hooks");
  return options.hooks;
}

/** `outbox`: best-effort where the database runs no transactions (Better Auth 1.6). */
const plugin = (hooks: unknown, outbox: "transactional" | "best-effort" = "transactional") =>
  crm({
    companies: true,
    customAttributes: true,
    segments: true,
    activities: true,
    tags: true,
    deals: true,
    lifecycle: { models: { deal: { stages: ["open", "won"] } } },
    webhooks: { outbox, transport: async () => ({ status: 200 }) },
    authorize: () => true,
    hooks: hooks as never,
  });
const typed = () => betterAuth({ plugins: [plugin({})] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("privacy guide recipes on %s", (kind) => {
  async function setup() {
    const holder: Holder = {};
    const world = await createCrmWorld<Auth>(
      kind,
      plugin(guideRestrictionHooks(holder), await outboxFor(kind)),
    );
    holder.auth = world.auth as unknown as Holder["auth"];
    const owner = await world.signUp("owner@example.com");
    const api = world.auth.api;
    const headers = owner.headers;
    const attributeIds: Record<string, string> = {};
    for (const attribute of [
      { key: "email_marketing_consent", label: "E-mail marketing consent", type: "boolean" },
      { key: "marketing_objection", label: "Objected to direct marketing", type: "boolean" },
      { key: "processing_restricted", label: "Processing restricted", type: "boolean" },
    ] as const) {
      const created = await api.crmCreateAttribute({
        body: { entityType: "contact", ...attribute },
        headers,
      });
      attributeIds[attribute.key] = created.id;
    }
    const contact = (firstName: string, attributes: Record<string, boolean | null>) =>
      api.crmCreateContact({ body: { firstName, attributes }, headers });
    const restrict = (contactId: string) =>
      api.crmUpdateContact({
        body: { contactId, attributes: { processing_restricted: true } },
        headers,
      });
    return { world, owner, api, headers, contact, restrict, attributeIds };
  }

  it("the recipient lookup finds the webhook that received an erased contact's event", async () => {
    const { world, api, headers } = await setup();
    const webhook = await api.crmCreateWebhook({
      body: { url: "https://hooks.example.com/in", description: "Mailer", events: ["*"] },
      headers,
    });
    const subject = await api.crmCreateContact({
      body: { email: "subject@example.com" },
      headers,
    });
    const other = await api.crmCreateContact({ body: { email: "other@example.com" }, headers });
    // One run fans the events out to deliveries, the next sends them.
    await api.crmDispatchWebhooks({ body: {} });
    await api.crmDispatchWebhooks({ body: {} });
    await api.crmEraseContact({ body: { contactId: subject.id } });

    const { recipientsAfterErasure } = runGuideCode(
      guideBlock(GUIDE, "function recipientsAfterErasure"),
      { auth: world.auth, CRM_MODELS },
      ["recipientsAfterErasure"],
    ) as {
      recipientsAfterErasure: (
        scopeId: string,
        contactId: string,
      ) => Promise<{ webhookId: string; status: string; deliveredAt: Date | null }[]>;
    };
    const found = await recipientsAfterErasure("default", subject.id);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.webhookId === webhook.webhook.id)).toBe(true);
    expect(found.some((d) => d.status === "succeeded" && d.deliveredAt !== null)).toBe(true);
    // Another contact's events are not erased, so they are not listed.
    expect(await recipientsAfterErasure("default", other.id)).toEqual([]);
  });

  it("the recipient lookup pages: more than 100 deliveries of one chunk of events are all found (AUD-015-D10)", async () => {
    const { world, api, headers } = await setup();
    for (const n of [1, 2]) {
      await api.crmCreateWebhook({
        body: { url: `https://h${n}.example.com/in`, events: ["*"] },
        headers,
      });
    }
    const subject = await api.crmCreateContact({ body: { email: "many@example.com" }, headers });
    // 1 create + 60 updates = 61 events, each delivered to 2 webhooks: 122
    // deliveries for one chunk of fewer than 100 events.
    for (let i = 0; i < 60; i++) {
      await api.crmUpdateContact({ body: { contactId: subject.id, firstName: `N${i}` }, headers });
    }
    for (let i = 0; i < 6; i++) await api.crmDispatchWebhooks({ body: {} });
    await api.crmEraseContact({ body: { contactId: subject.id } });
    const { recipientsAfterErasure } = runGuideCode(
      guideBlock(GUIDE, "function recipientsAfterErasure"),
      { auth: world.auth, CRM_MODELS },
      ["recipientsAfterErasure"],
    ) as {
      recipientsAfterErasure: (
        scopeId: string,
        contactId: string,
      ) => Promise<{ webhookId: string }[]>;
    };
    const found = await recipientsAfterErasure("default", subject.id);
    const stored = await world.db.count({
      model: CRM_MODELS.webhookDelivery,
      where: [{ field: "scopeId", value: "default" }],
    });
    expect(stored).toBeGreaterThan(100);
    // Every stored delivery belongs to the subject's events, so all are listed.
    expect(found.length).toBe(stored);
    expect(new Set(found.map((d) => d.webhookId)).size).toBe(2);
  }, 120_000);

  it("the send check refuses an objection or a restriction, whatever the consent", async () => {
    const { api, headers, contact } = await setup();
    const { mayEmailMarketing } = runGuideCode(
      guideBlock(GUIDE, "function mayEmailMarketing"),
      {},
      ["mayEmailMarketing"],
    ) as { mayEmailMarketing: (c: { attributes?: Record<string, unknown> }) => boolean };
    const check = async (attributes: Record<string, boolean | null>) => {
      const created = await contact("Send check", attributes);
      return mayEmailMarketing(
        await api.crmGetContact({ query: { contactId: created.id }, headers }),
      );
    };
    expect(await check({ email_marketing_consent: true })).toBe(true);
    expect(await check({ email_marketing_consent: true, processing_restricted: true })).toBe(false);
    expect(await check({ email_marketing_consent: true, marketing_objection: true })).toBe(false);
    expect(await check({})).toBe(false);
  });

  it("the outreach segment excludes objections and restrictions, set or unset", async () => {
    const { world, api, headers, contact } = await setup();
    const allowed = await contact("Allowed", { email_marketing_consent: true });
    const lifted = await contact("Lifted", {
      email_marketing_consent: true,
      processing_restricted: true,
    });
    await api.crmUpdateContact({
      body: { contactId: lifted.id, attributes: { processing_restricted: null } },
      headers,
    });
    await contact("Objected", { email_marketing_consent: true, marketing_objection: true });
    await contact("Restricted", { email_marketing_consent: true, processing_restricted: true });
    await contact("No consent", {});
    await contact("Withdrawn", { email_marketing_consent: false });
    const { createOutreachSegment } = runGuideCode(
      guideBlock(GUIDE, "function createOutreachSegment"),
      { auth: world.auth },
      ["createOutreachSegment"],
    ) as { createOutreachSegment: (headers: Headers) => Promise<{ id: string }> };
    const segment = await createOutreachSegment(headers);
    const members = await api.crmListSegmentMembers({
      body: { segmentId: segment.id },
      headers,
    });
    expect(members.items.map((m) => m.id).sort()).toEqual([allowed.id, lifted.id].sort());
  });

  it("a restricted contact refuses changes except lifting the restriction, and stays readable", async () => {
    const { api, headers, contact } = await setup();
    const restricted = await contact("Restricted", { processing_restricted: true });
    expect(
      await rejection(
        api.crmUpdateContact({ body: { contactId: restricted.id, firstName: "X" }, headers }),
      ),
    ).toEqual({ status: "FORBIDDEN", code: "CONTACT_RESTRICTED" });
    expect(
      await rejection(
        api.crmUpdateContact({
          body: {
            contactId: restricted.id,
            attributes: { processing_restricted: null, marketing_objection: true },
          },
          headers,
        }),
      ),
    ).toEqual({ status: "FORBIDDEN", code: "CONTACT_RESTRICTED" });
    // Storage and access stay allowed (Art. 18(2)): read and export work.
    const read = await api.crmGetContact({ query: { contactId: restricted.id }, headers });
    expect(read.firstName).toBe("Restricted");
    const exported = await api.crmExportContactData({ body: { contactId: restricted.id } });
    expect(exported.contact.id).toBe(restricted.id);
    // Lifting is allowed; then ordinary updates work again.
    await api.crmUpdateContact({
      body: { contactId: restricted.id, attributes: { processing_restricted: null } },
      headers,
    });
    const updated = await api.crmUpdateContact({
      body: { contactId: restricted.id, firstName: "Changed" },
      headers,
    });
    expect(updated.firstName).toBe("Changed");
  });

  it("a contact beforeDelete veto stops both crmDeleteContact and crmEraseContact", async () => {
    // The guide's optional hard stop: one beforeDelete hook guards both calls.
    let lifted = false;
    const world = await createCrmWorld<Auth>(
      kind,
      plugin(
        {
          contact: {
            beforeDelete: () => {
              if (!lifted) {
                throw APIError.from("FORBIDDEN", {
                  code: "CONTACT_RESTRICTED",
                  message: "Processing of this contact is restricted",
                });
              }
            },
          },
        },
        await outboxFor(kind),
      ),
    );
    const { headers } = await world.signUp("owner@example.com");
    const api = world.auth.api;
    const contact = await api.crmCreateContact({ body: { firstName: "Kept" }, headers });
    const refused = { status: "FORBIDDEN", code: "CONTACT_RESTRICTED" };
    expect(
      await rejection(api.crmDeleteContact({ body: { contactId: contact.id }, headers })),
    ).toEqual(refused);
    expect(await rejection(api.crmEraseContact({ body: { contactId: contact.id } }))).toEqual(
      refused,
    );
    expect((await api.crmGetContact({ query: { contactId: contact.id }, headers })).id).toBe(
      contact.id,
    );
    // The erasure procedure lifts the stop.
    lifted = true;
    expect((await api.crmEraseContact({ body: { contactId: contact.id } })).contactDeleted).toBe(
      true,
    );
  });

  it("links, tags and deal links of a restricted contact are refused; delete and erase stay possible", async () => {
    const { world, owner, api, headers, contact, restrict } = await setup();
    const restricted = { status: "FORBIDDEN", code: "CONTACT_RESTRICTED" };
    const tag = await api.crmCreateTag({ body: { name: "vip" }, headers });
    const deal = await api.crmCreateDeal({ body: { name: "D" }, headers });

    // Linked, tagged and on a deal before the restriction: removing is refused.
    const before = await contact("Before", {});
    await api.crmLinkContactUser({ body: { contactId: before.id, userId: owner.id }, headers });
    await api.crmAssignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: before.id },
      headers,
    });
    await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: before.id }, headers });
    await restrict(before.id);
    expect(
      await rejection(api.crmUnlinkContactUser({ body: { contactId: before.id }, headers })),
    ).toEqual(restricted);
    expect(
      await rejection(
        api.crmUnassignTag({
          body: { tagId: tag.id, entityType: "contact", entityId: before.id },
          headers,
        }),
      ),
    ).toEqual(restricted);
    expect(
      await rejection(
        api.crmUnlinkDealContact({ body: { dealId: deal.id, contactId: before.id }, headers }),
      ),
    ).toEqual(restricted);

    // Restricted from the start: adding is refused.
    const fresh = await contact("Fresh", { processing_restricted: true });
    const other = await world.signUp("other@example.com");
    expect(
      await rejection(
        api.crmLinkContactUser({ body: { contactId: fresh.id, userId: other.id }, headers }),
      ),
    ).toEqual(restricted);
    expect(
      await rejection(
        api.crmAssignTag({
          body: { tagId: tag.id, entityType: "contact", entityId: fresh.id },
          headers,
        }),
      ),
    ).toEqual(restricted);
    expect(
      await rejection(
        api.crmLinkDealContact({ body: { dealId: deal.id, contactId: fresh.id }, headers }),
      ),
    ).toEqual(restricted);

    // Nothing changed in storage.
    const count = (model: string, contactId: string) =>
      world.db.count({ model, where: [{ field: "contactId", value: contactId }] });
    expect(await count(CRM_MODELS.contactTag, before.id)).toBe(1);
    expect(await count(CRM_MODELS.dealContact, before.id)).toBe(1);
    expect(await count(CRM_MODELS.contactTag, fresh.id)).toBe(0);
    expect(await count(CRM_MODELS.dealContact, fresh.id)).toBe(0);
    expect(
      (await api.crmGetContact({ query: { contactId: before.id }, headers })).linkedUserId,
    ).toBe(owner.id);
    expect(
      (await api.crmGetContact({ query: { contactId: fresh.id }, headers })).linkedUserId,
    ).toBe(null);

    // The hooks refuse only restricted contacts: the same calls work otherwise.
    const free = await contact("Free", {});
    await api.crmLinkContactUser({ body: { contactId: free.id, userId: other.id }, headers });
    await api.crmUnlinkContactUser({ body: { contactId: free.id }, headers });
    await api.crmAssignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: free.id },
      headers,
    });
    await api.crmUnassignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: free.id },
      headers,
    });
    await api.crmAssignTag({
      body: { tagId: tag.id, entityType: "deal", entityId: deal.id },
      headers,
    });
    await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: free.id }, headers });
    await api.crmUnlinkDealContact({ body: { dealId: deal.id, contactId: free.id }, headers });

    // Delete and erase are deliberately not vetoed.
    await api.crmDeleteContact({ body: { contactId: before.id }, headers });
    const erased = await api.crmEraseContact({ body: { contactId: fresh.id } });
    expect(erased.contactDeleted).toBe(true);
    for (const id of [before.id, fresh.id]) {
      expect(await rejection(api.crmGetContact({ query: { contactId: id }, headers }))).toEqual({
        status: "NOT_FOUND",
        code: "CONTACT_NOT_FOUND",
      });
    }
  });

  it("the user-id scrub removes a deleted user's id from every timeline entry and keeps the entries", async () => {
    const { world, owner, api, headers, contact } = await setup();
    const operator = await world.signUp("operator@example.com");
    const c = await contact("Linked", {});
    await api.crmUpdateContact({ body: { contactId: c.id, ownerUserId: operator.id }, headers });
    await api.crmLinkContactUser({ body: { contactId: c.id, userId: operator.id }, headers });
    await api.crmTrackActivity({
      body: {
        contactId: c.id,
        type: "handover",
        properties: { by: operator.id, team: [operator.id, owner.id], note: "kept" },
      },
    });
    await world.deleteUser(operator.id);
    const timeline = () =>
      world.db.findMany<{ id: string; properties: unknown }>({ model: CRM_MODELS.activity });
    const text = (rows: { properties: unknown }[]) => JSON.stringify(rows.map((r) => r.properties));
    const before = await timeline();
    // The residue the guide describes: the deleted user's id is still there.
    expect(text(before)).toContain(operator.id);

    const { scrubUserIdFromTimeline } = runGuideCode(
      guideBlock(GUIDE, "function scrubUserIdFromTimeline"),
      { auth: world.auth, CRM_MODELS },
      ["scrubUserIdFromTimeline"],
    ) as { scrubUserIdFromTimeline: (userId: string) => Promise<number> };
    expect(await scrubUserIdFromTimeline(operator.id)).toBeGreaterThanOrEqual(3);

    const after = await timeline();
    expect(after.map((r) => r.id).sort()).toEqual(before.map((r) => r.id).sort());
    expect(text(after)).not.toContain(operator.id);
    expect(text(after)).toContain(owner.id);
    expect(text(after)).toContain("[deleted user]");
    expect(text(after)).toContain("kept");
    // Nothing left to change: a repeat is a no-op.
    expect(await scrubUserIdFromTimeline(operator.id)).toBe(0);
  });

  it("the user-id scrub keeps an id inside longer text or used as a property name, and a repeat changes nothing", async () => {
    const { world, contact } = await setup();
    const operator = await world.signUp("operator@example.com");
    const c = await contact("Text", {});
    await world.auth.api.crmTrackActivity({
      body: {
        contactId: c.id,
        type: "custom",
        properties: { by: operator.id, text: `assigned by ${operator.id}`, [operator.id]: true },
      },
    });
    await world.auth.api.crmTrackActivity({
      body: { contactId: c.id, type: "keyonly", properties: { [operator.id]: 1 } },
    });
    const { scrubUserIdFromTimeline } = runGuideCode(
      guideBlock(GUIDE, "function scrubUserIdFromTimeline"),
      { auth: world.auth, CRM_MODELS },
      ["scrubUserIdFromTimeline"],
    ) as { scrubUserIdFromTimeline: (userId: string) => Promise<number> };
    // Only the entry holding the id as a whole value changes.
    expect(await scrubUserIdFromTimeline(operator.id)).toBe(1);
    const rows = await world.db.findMany<{ type: string; properties: unknown }>({
      model: CRM_MODELS.activity,
      limit: 1000,
    });
    const props = (type: string) => {
      const raw = rows.find((r) => r.type === type)?.properties;
      return (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
    };
    expect(props("custom").by).toBe("[deleted user]");
    // Documented limits: the id inside longer text and as a key is kept.
    expect(props("custom").text).toBe(`assigned by ${operator.id}`);
    expect(props("custom")[operator.id]).toBe(true);
    expect(props("keyonly")[operator.id]).toBe(1);
    // The id is still there as a key and in text, but nothing changes: 0.
    expect(await scrubUserIdFromTimeline(operator.id)).toBe(0);
  });

  it("deleting a company, tag, deal, user or the attribute still changes a restricted contact", async () => {
    const { world, owner, api, headers, restrict, attributeIds } = await setup();
    const operator = await world.signUp("operator@example.com");
    const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers });
    const c = await api.crmCreateContact({
      body: { firstName: "R", companyId: company.id, ownerUserId: operator.id },
      headers,
    });
    await api.crmLinkContactUser({ body: { contactId: c.id, userId: owner.id }, headers });
    const tag = await api.crmCreateTag({ body: { name: "vip" }, headers });
    await api.crmAssignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: c.id },
      headers,
    });
    const deal = await api.crmCreateDeal({ body: { name: "D" }, headers });
    await api.crmLinkDealContact({ body: { dealId: deal.id, contactId: c.id }, headers });
    await restrict(c.id);

    await api.crmDeleteCompany({ body: { companyId: company.id }, headers });
    await api.crmDeleteTag({ body: { tagId: tag.id }, headers });
    await api.crmDeleteDeal({ body: { dealId: deal.id }, headers });
    await world.deleteUser(operator.id);
    await world.deleteUser(owner.id);

    const stored = await world.db.findOne<{
      companyId: string | null;
      linkedUserId: string | null;
      ownerUserId: string | null;
    }>({ model: CRM_MODELS.contact, where: [{ field: "id", value: c.id }] });
    expect(stored?.companyId ?? null).toBeNull();
    expect(stored?.linkedUserId ?? null).toBeNull();
    expect(stored?.ownerUserId ?? null).toBeNull();
    const links = (model: string) =>
      world.db.count({ model, where: [{ field: "contactId", value: c.id }] });
    expect(await links(CRM_MODELS.contactTag)).toBe(0);
    expect(await links(CRM_MODELS.dealContact)).toBe(0);
    // Still restricted until the attribute itself is deleted …
    const mark = () =>
      world.db.count({
        model: CRM_MODELS.attributeValue,
        where: [
          { field: "contactId", value: c.id },
          { field: "definitionId", value: attributeIds.processing_restricted as string },
        ],
      });
    expect(await mark()).toBe(1);
    // … which deletes the mark (the caller is a second operator: the owner is gone).
    const admin = await world.signUp("admin@example.com");
    const marketed = await api.crmCreateContact({
      body: {
        firstName: "M",
        attributes: { email_marketing_consent: true, processing_restricted: true },
      },
      headers: admin.headers,
    });
    const { createOutreachSegment } = runGuideCode(
      guideBlock(GUIDE, "function createOutreachSegment"),
      { auth: world.auth },
      ["createOutreachSegment"],
    ) as { createOutreachSegment: (headers: Headers) => Promise<{ id: string }> };
    const segment = await createOutreachSegment(admin.headers);
    const members = async () =>
      (
        await api.crmListSegmentMembers({ body: { segmentId: segment.id }, headers: admin.headers })
      ).items.map((m) => m.id);
    expect(await members()).not.toContain(marketed.id);
    await api.crmDeleteAttribute({
      body: { attributeId: attributeIds.processing_restricted as string },
      headers: admin.headers,
    });
    expect(await mark()).toBe(0);
    // A saved segment on the deleted attribute fails until it is fixed …
    expect(await rejection(members())).toEqual({
      status: "CONFLICT",
      code: "SEGMENT_INVALID",
    });
    // … and once the flag is defined again, the segment works and includes it (I-12-M1).
    await api.crmCreateAttribute({
      body: {
        entityType: "contact",
        key: "processing_restricted",
        label: "Processing restricted",
        type: "boolean",
      },
      headers: admin.headers,
    });
    expect(await members()).toContain(marketed.id);

    // Deleting `marketing_objection` lets an objector through the guide's send check at once.
    const objector = await api.crmCreateContact({
      body: {
        firstName: "O",
        attributes: { email_marketing_consent: true, marketing_objection: true },
      },
      headers: admin.headers,
    });
    const { mayEmailMarketing } = runGuideCode(
      guideBlock(GUIDE, "function mayEmailMarketing"),
      {},
      ["mayEmailMarketing"],
    ) as { mayEmailMarketing: (c: { attributes?: Record<string, unknown> }) => boolean };
    const read = () =>
      api.crmGetContact({ query: { contactId: objector.id }, headers: admin.headers });
    expect(mayEmailMarketing(await read())).toBe(false);
    await api.crmDeleteAttribute({
      body: { attributeId: attributeIds.marketing_objection as string },
      headers: admin.headers,
    });
    expect(mayEmailMarketing(await read())).toBe(true);
  });
});
