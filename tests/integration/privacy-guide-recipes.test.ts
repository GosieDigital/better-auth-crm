import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * Runtime check of the docs/guides/privacy.md §5 recipes (IMP-09; legal
 * §27 F-6 point 6): the outreach segment excludes contacts with an objection
 * or a restriction (also when the attribute was never set), and the
 * restriction hook refuses changes except lifting it, while the contact can
 * still be read and exported (Art. 18(2)). The recipe code itself is
 * compiled verbatim in tests/type-tests/privacy-guide.test-d.ts.
 */

const restrictionHook = {
  contact: {
    beforeUpdate: ({
      input,
      contact,
    }: {
      input: { attributes?: Record<string, unknown> } & Record<string, unknown>;
      contact: { attributes?: Record<string, unknown> };
    }) => {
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
};

const plugin = () =>
  crm({
    customAttributes: true,
    segments: true,
    activities: true,
    authorize: () => true,
    hooks: restrictionHook as never,
  });
const typed = () => betterAuth({ plugins: [plugin()] });
type Auth = ReturnType<typeof typed>;

// The filter of the guide's createOutreachSegment. The flags are `true` or
// not set (lifting clears them), so "not flagged" is a top-level isNull.
const outreachFilter = {
  and: [
    { field: "attributes.email_marketing_consent", op: "eq" as const, value: true },
    { field: "attributes.marketing_objection", op: "isNull" as const },
    { field: "attributes.processing_restricted", op: "isNull" as const },
  ],
};

describe.each(getTestKinds())("privacy guide recipes on %s", (kind) => {
  async function setup() {
    const world = await createCrmWorld<Auth>(kind, plugin());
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
    return { api, headers, contact };
  }

  it("the outreach segment excludes objections and restrictions, set or unset", async () => {
    const { api, headers, contact } = await setup();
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
    const segment = await api.crmCreateSegment({
      body: { entityType: "contact", name: "E-mail marketing: allowed", filter: outreachFilter },
      headers,
    });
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
});
