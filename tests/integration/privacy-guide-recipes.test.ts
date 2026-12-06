import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { guideBlock, runGuideCode } from "../helpers/guide-code";
import { getTestKinds } from "../helpers/test-instance";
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

const plugin = (hooks: unknown) =>
  crm({
    customAttributes: true,
    segments: true,
    activities: true,
    tags: true,
    deals: true,
    lifecycle: { models: { deal: { stages: ["open", "won"] } } },
    webhooks: { outbox: "transactional", transport: async () => ({ status: 200 }) },
    authorize: () => true,
    hooks: hooks as never,
  });
const typed = () => betterAuth({ plugins: [plugin({})] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("privacy guide recipes on %s", (kind) => {
  async function setup() {
    const holder: Holder = {};
    const world = await createCrmWorld<Auth>(kind, plugin(guideRestrictionHooks(holder)));
    holder.auth = world.auth as unknown as Holder["auth"];
    const owner = await world.signUp("owner@example.com");
    const api = world.auth.api;
    const headers = owner.headers;
    for (const attribute of [
      { key: "email_marketing_consent", label: "E-mail marketing consent", type: "boolean" },
      { key: "marketing_objection", label: "Objected to direct marketing", type: "boolean" },
      { key: "processing_restricted", label: "Processing restricted", type: "boolean" },
    ] as const) {
      await api.crmCreateAttribute({ body: { entityType: "contact", ...attribute }, headers });
    }
    const contact = (firstName: string, attributes: Record<string, boolean | null>) =>
      api.crmCreateContact({ body: { firstName, attributes }, headers });
    const restrict = (contactId: string) =>
      api.crmUpdateContact({
        body: { contactId, attributes: { processing_restricted: true } },
        headers,
      });
    return { world, owner, api, headers, contact, restrict };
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
      plugin({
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
      }),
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
});
