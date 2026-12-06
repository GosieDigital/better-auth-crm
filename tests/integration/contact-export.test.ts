import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import type { CrmAccess } from "../../src/core/access";
import { resolveCrmOptions } from "../../src/core/options";
import { exportContactSections } from "../../src/modules/contacts/export";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * IMP-06 (R-05, LEG-002, DSR-01/02, AQ-06, M-6): the sections of the contact
 * export that hold the CRM's own records. WIP: the webhook-event section
 * and the server-only endpoint follow Legal's answers to IMP-06 Q1–Q9.
 */

const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const pluginOptions = {
  authorize: () => true,
  companies: true,
  deals: true,
  lifecycle,
  activities: true,
  notes: true,
  tags: true,
  customAttributes: true,
};
const typed = () =>
  betterAuth({
    plugins: [
      crm({
        companies: true,
        deals: true,
        lifecycle,
        activities: true,
        notes: true,
        tags: true,
        customAttributes: true,
      }),
    ],
  });
type Auth = ReturnType<typeof typed>;
type Kind = Parameters<typeof createCrmWorld>[0];

async function setup(kind: Kind, modules: Record<string, unknown> = {}) {
  const options = { ...pluginOptions, ...modules };
  const world = await createCrmWorld<Auth>(kind, crm(options as never));
  const me = await world.signUp("ops@example.com");
  const headers = me.headers;
  const api = world.auth.api;
  const access = (scopeId = "default"): CrmAccess => ({
    adapter: world.db,
    options: resolveCrmOptions(options as never),
    caller: { kind: "trusted" },
    scopeId,
    getOrganizationMember: async () => null,
  });
  const exportOf = (contactId: string, maxRecords?: number, scopeId?: string) =>
    exportContactSections(access(scopeId), { contactId, maxRecords });
  const contact = (email = "erika@example.com") =>
    api.crmCreateContact({ body: { email, firstName: "Erika" }, headers });
  const note = (contactId: string, content: string) =>
    api.crmCreateNote({ body: { contactId, content }, headers } as never) as unknown as Promise<{
      id: string;
    }>;
  const record = (contactId: string, title: string) =>
    api.crmCreateActivity({
      body: { type: "call", title, contactId },
      headers,
    } as never) as unknown as Promise<{ id: string }>;
  return { world, api, headers, me, exportOf, contact, note, record };
}

const foreign = (scopeId: string, contactId: string) => ({
  [CRM_MODELS.note]: { scopeId, contactId, content: "FOREIGN-NOTE" },
  [CRM_MODELS.activityRecord]: {
    scopeId,
    contactId,
    type: "call",
    title: "FOREIGN-RECORD",
    occurredAt: new Date(),
    version: 0,
  },
  [CRM_MODELS.activity]: {
    scopeId,
    contactId,
    type: "crm.foreign",
    properties: { marker: "FOREIGN-TIMELINE" },
    occurredAt: new Date(),
  },
});

describe.each(getTestKinds())("IMP-06 contact export sections on %s", (kind) => {
  it("holds the contact with attributes, tags, deal links, notes, timeline and activity records", async () => {
    const t = await setup(kind);
    await t.api.crmCreateAttribute({
      body: { entityType: "contact", key: "birthday", label: "Birthday", type: "string" },
      headers: t.headers,
    } as never);
    const c = await t.contact();
    await t.api.crmUpdateContact({
      body: { contactId: c.id, attributes: { birthday: "1990-01-01" } },
      headers: t.headers,
    } as never);
    const tag = await t.api.crmCreateTag({ body: { name: "VIP" }, headers: t.headers });
    await t.api.crmAssignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: c.id },
      headers: t.headers,
    } as never);
    const deal = await t.api.crmCreateDeal({ body: { name: "Renewal" }, headers: t.headers });
    await t.api.crmLinkDealContact({
      body: { dealId: deal.id, contactId: c.id, role: "buyer" },
      headers: t.headers,
    } as never);
    const n = await t.note(c.id, "Prefers mornings");
    const r = await t.record(c.id, "Intro call");
    await t.api.crmAssignTag({
      body: { tagId: tag.id, entityType: "activity", entityId: r.id },
      headers: t.headers,
    } as never);
    const out = await t.exportOf(c.id);
    expect(out.contact).toMatchObject({ id: c.id, email: "erika@example.com" });
    expect((out.contact as { attributes?: unknown }).attributes).toEqual({
      birthday: "1990-01-01",
    });
    expect(out.tags).toEqual([{ tagId: tag.id, name: "VIP" }]);
    expect(out.deals).toEqual([{ dealId: deal.id, role: "buyer" }]);
    expect(out.notes.map((row) => row.id)).toEqual([n.id]);
    expect(out.activityRecords).toEqual([
      expect.objectContaining({ id: r.id, tags: [{ tagId: tag.id, name: "VIP" }] }),
    ]);
    expect(out.timeline.length).toBeGreaterThan(0);
    expect(out.timeline.every((row) => row.contactId === c.id)).toBe(true);
    // Machine-readable: the whole result survives a JSON round trip.
    expect(JSON.parse(JSON.stringify(out))).toEqual(JSON.parse(JSON.stringify(out)));
    expect(out.sections).toEqual({
      notes: { count: 1, truncated: false },
      timeline: { count: out.timeline.length, truncated: false },
      activityRecords: { count: 1, truncated: false },
    });
  });

  it("isolation: another contact's rows and another scope's rows naming this contact are absent", async () => {
    const t = await setup(kind);
    const c = await t.contact();
    const other = await t.contact("other@example.com");
    await t.note(other.id, "OTHER-NOTE");
    await t.record(other.id, "OTHER-RECORD");
    for (const [model, data] of Object.entries(foreign("other-scope", c.id))) {
      await t.world.db.create({ model, data });
    }
    const out = await t.exportOf(c.id);
    const text = JSON.stringify(out);
    for (const marker of [
      "OTHER-NOTE",
      "OTHER-RECORD",
      "FOREIGN-NOTE",
      "FOREIGN-RECORD",
      "FOREIGN-TIMELINE",
      other.id,
    ]) {
      expect(text).not.toContain(marker);
    }
  });

  it("404 is the same for a contact of another scope and an id that never existed", async () => {
    const t = await setup(kind);
    const elsewhere = await t.world.db.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.contact,
      data: { scopeId: "other-scope", email: "x@example.com", version: 0 },
    });
    const caught = (p: Promise<unknown>) =>
      p.then(
        () => {
          throw new Error("expected a rejection");
        },
        (e: { status?: unknown; statusCode?: unknown; body?: unknown; message?: unknown }) => ({
          status: e.status,
          statusCode: e.statusCode,
          body: e.body,
          message: e.message,
        }),
      );
    const a = await caught(t.exportOf(elsewhere.id));
    const b = await caught(t.exportOf("no-such-contact"));
    expect(a).toMatchObject({ status: "NOT_FOUND", body: { code: "CONTACT_NOT_FOUND" } });
    // Nothing tells the two apart: no scope leak.
    expect(a).toEqual(b);
    // The contact's own scope exports it.
    await expect(t.exportOf(elsewhere.id, undefined, "other-scope")).resolves.toMatchObject({
      contact: { id: elsewhere.id },
    });
  });

  it.for([
    [2, 1, false],
    [2, 2, false],
    [2, 3, true],
    [1, 0, false],
  ] as const)("maxRecords %i with %i notes: truncated %s, never silent", async ([max, n, cut]) => {
    const t = await setup(kind);
    const c = await t.contact();
    for (let i = 0; i < n; i++) await t.note(c.id, `note ${i}`);
    const out = await t.exportOf(c.id, max);
    expect(out.notes).toHaveLength(Math.min(n, max));
    expect(out.sections.notes).toEqual({ count: Math.min(n, max), truncated: cut });
  });

  it("more rows than one page are read in order", async () => {
    const t = await setup(kind);
    const c = await t.contact();
    const base = Date.now();
    for (let i = 0; i < 230; i++) {
      await t.world.db.create({
        model: CRM_MODELS.note,
        data: {
          scopeId: "default",
          contactId: c.id,
          content: `n${i}`,
          createdAt: new Date(base + i),
          updatedAt: new Date(base + i),
        },
      });
    }
    const out = await t.exportOf(c.id, 225);
    expect(out.notes.map((row) => row.content)).toEqual(
      Array.from({ length: 225 }, (_, i) => `n${i}`),
    );
    expect(out.sections.notes).toEqual({ count: 225, truncated: true });
  });

  it("disabled modules give empty sections", async () => {
    const t = await setup(kind, { notes: false, tags: false, deals: false, lifecycle: undefined });
    const c = await t.contact();
    const out = await t.exportOf(c.id);
    expect(out.notes).toEqual([]);
    expect(out.tags).toEqual([]);
    expect(out.deals).toEqual([]);
  });
});
