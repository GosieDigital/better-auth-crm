import { readFileSync } from "node:fs";
import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmWebhookRequest, crm } from "../../src";
import type { CrmAccess } from "../../src/core/access";
import { resolveCrmOptions } from "../../src/core/options";
import {
  CRM_EXPORT_MAX_RECORDS_DEFAULT,
  type CrmContactExport,
  crmExportOrigin,
  exportContactData,
} from "../../src/modules/contacts/export";
import { dispatchCrmWebhooks } from "../../src/modules/webhooks/dispatcher";
import { findCrmContactEventIds, redactCrmContactEvents } from "../../src/modules/webhooks/erasure";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld, rejection } from "../helpers/world";

/**
 * IMP-06 (R-05, LEG-002, DSR-01/02, TGAP-10; legal §24, AQ-06, M-1, M-6,
 * RR-11): the server-only `crmExportContactData`.
 */

const SECRET_QUERY = "token=hook-secret-123";
const HOOK_URL = `https://receiver.example.com/crm/in?${SECRET_QUERY}`;
const URL_WITH_CREDENTIALS = `https://user:pw@receiver.example.com/crm/in?${SECRET_QUERY}`;
const lifecycle = { models: { deal: { stages: ["open", "won"] } } } as const;
const baseOptions = {
  authorize: () => true,
  companies: true,
  deals: true,
  lifecycle,
  activities: true,
  notes: true,
  tags: true,
  customAttributes: true,
  segments: true,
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
        segments: true,
        webhooks: true,
      }),
    ],
  });
type Auth = ReturnType<typeof typed>;
type Kind = Parameters<typeof createCrmWorld>[0];
type Body = { contactId: string; scopeId?: string; maxRecords?: number };

async function setup(kind: Kind, overrides: Record<string, unknown> = {}) {
  const sent: CrmWebhookRequest[] = [];
  const options = {
    ...baseOptions,
    webhooks: {
      outbox: "best-effort",
      allowHttp: false,
      transport: async (request: CrmWebhookRequest) => {
        sent.push(request);
        return { status: 200 };
      },
    },
    ...overrides,
  };
  const world = await createCrmWorld<Auth>(kind, crm(options as never));
  const me = await world.signUp("ops@example.com");
  const headers = me.headers;
  const api = world.auth.api;
  const resolved = resolveCrmOptions(options as never);
  const context = await (world.auth as unknown as { $context: Promise<{ secret: string }> })
    .$context;
  const exportData = (body: Body) =>
    (
      api as unknown as {
        crmExportContactData: (input: { body: Body }) => Promise<CrmContactExport>;
      }
    ).crmExportContactData({ body });
  /** The same service with another scope (single-scope mode refuses other scope ids). */
  const exportIn = (scopeId: string, contactId: string) =>
    exportContactData(
      {
        adapter: world.db,
        options: resolved,
        caller: { kind: "trusted" },
        scopeId,
        getOrganizationMember: async () => null,
      } satisfies CrmAccess,
      { contactId },
    );
  const dispatch = async () => {
    for (let i = 0; i < 3; i++) {
      await dispatchCrmWebhooks(
        { adapter: world.db, options: resolved, authSecret: context.secret },
        {},
      );
    }
  };
  const contact = (email = "erika@example.com", extra: Record<string, unknown> = {}) =>
    api.crmCreateContact({ body: { email, firstName: "Erika", ...extra }, headers });
  const note = (contactId: string, content: string) =>
    api.crmCreateNote({ body: { contactId, content }, headers });
  const record = (contactId: string, title: string, extra: Record<string, unknown> = {}) =>
    api.crmCreateActivity({ body: { type: "call", title, contactId, ...extra }, headers });
  return {
    world,
    api,
    headers,
    me,
    sent,
    resolved,
    exportData,
    exportIn,
    dispatch,
    contact,
    note,
    record,
  };
}

/** Rows of another scope that name `contactId`. */
const foreignRows = (scopeId: string, contactId: string) =>
  [
    [CRM_MODELS.note, { scopeId, contactId, content: "FOREIGN-NOTE" }],
    [
      CRM_MODELS.activityRecord,
      {
        scopeId,
        contactId,
        type: "call",
        title: "FOREIGN-RECORD",
        occurredAt: new Date(),
        version: 0,
      },
    ],
    [
      CRM_MODELS.activity,
      {
        scopeId,
        contactId,
        type: "crm.foreign",
        properties: { marker: "FOREIGN-TIMELINE" },
        occurredAt: new Date(),
      },
    ],
  ] as const;

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe.each(getTestKinds())("IMP-06 crmExportContactData on %s", (kind) => {
  it("exports every section about the contact as JSON", async () => {
    const t = await setup(kind);
    await t.api.crmCreateAttribute({
      body: { entityType: "contact", key: "birthday", label: "Birthday", type: "string" },
      headers: t.headers,
    } as never);
    const webhook = await t.api.crmCreateWebhook({
      body: { url: HOOK_URL, description: "Newsletter tool", events: ["*"] },
      headers: t.headers,
    });
    const company = await t.api.crmCreateCompany({ body: { name: "Acme" }, headers: t.headers });
    const c = await t.contact("erika@example.com", { companyId: company.id });
    await t.api.crmUpdateContact({
      body: { contactId: c.id, attributes: { birthday: "1990-01-01" } },
      headers: t.headers,
    } as never);
    const tag = await t.api.crmCreateTag({ body: { name: "VIP" }, headers: t.headers });
    await t.api.crmAssignTag({
      body: { tagId: tag.id, entityType: "contact", entityId: c.id },
      headers: t.headers,
    } as never);
    const deal = (await t.api.crmCreateDeal({
      body: { name: "Renewal", amount: 1200, currency: "EUR" },
      headers: t.headers,
    } as never)) as unknown as { id: string };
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
    await t.dispatch();

    const out = await t.exportData({ contactId: c.id });
    expect(out).toMatchObject({
      format: "better-auth-crm/contact-export",
      version: 1,
      scopeId: "default",
      complete: true,
      limits: { maxRecords: CRM_EXPORT_MAX_RECORDS_DEFAULT },
      contact: { id: c.id, email: "erika@example.com", attributes: { birthday: "1990-01-01" } },
      company: { companyId: company.id, name: "Acme" },
      tags: [{ tagId: tag.id, name: "VIP" }],
      deals: [
        {
          dealId: deal.id,
          role: "buyer",
          name: "Renewal",
          stage: "open",
          status: "open",
          amount: 1200,
          currency: "EUR",
        },
      ],
      erasedEventCount: 0,
      erasedEvents: [],
    });
    expect(out.notes.map((row) => row.id)).toEqual([n.id]);
    expect(out.activityRecords).toEqual([
      expect.objectContaining({ id: r.id, tags: [{ tagId: tag.id, name: "VIP" }] }),
    ]);
    expect(out.timeline.length).toBeGreaterThan(0);
    expect(out.timeline.every((row) => row.contactId === c.id)).toBe(true);
    // Stored events about the contact, each with its receiver (M-1, §24 Q8).
    const names = out.webhookEvents.map((event) => event.event);
    expect(names).toEqual(
      expect.arrayContaining(["contact.created", "contact.updated", "note.created"]),
    );
    expect(names).toContain("activity.created");
    for (const event of out.webhookEvents) {
      expect(event.recipients).toEqual([
        {
          webhookId: webhook.webhook.id,
          origin: "https://receiver.example.com",
          description: "Newsletter tool",
          deliveryStatus: "succeeded",
          deliveredAt: expect.any(Date),
        },
      ]);
    }
    const created = out.webhookEvents.find((event) => event.event === "contact.created");
    expect(JSON.stringify(created?.data)).toContain("erika@example.com");
    // Not in the in-scope set: tag, deal and company events.
    expect(names).not.toContain("tag.assigned");
    expect(names).not.toContain("deal.created");
    // No secret from the URL anywhere.
    const text = JSON.stringify(out);
    expect(text).not.toContain("hook-secret-123");
    expect(text).not.toContain("user:pw");
    // Origin only (AUD-015-A09): the path can carry a receiver credential.
    expect(text).not.toContain("/crm/in");
    // Machine-readable (DSR-02): JSON round trip.
    expect(JSON.parse(text)).toEqual(json(out));
    expect(out.sections).toEqual({
      notes: { count: 1, truncated: false },
      timeline: { count: out.timeline.length, truncated: false },
      activityRecords: { count: 1, truncated: false },
      webhookEvents: { count: out.webhookEvents.length, truncated: false },
      erasedEvents: { count: 0, truncated: false },
    });
  });

  it("other people's references stay as their own fields (AQ-06); no deduplication", async () => {
    const t = await setup(kind);
    const c = await t.contact();
    await t.note(c.id, "Same text");
    await t.note(c.id, "Same text");
    await t.record(c.id, "Call", { ownerUserId: t.me.id });
    const out = await t.exportData({ contactId: c.id });
    expect(out.notes).toHaveLength(2);
    expect(out.notes[0]).toHaveProperty("authorUserId", t.me.id);
    expect(out.activityRecords[0]).toHaveProperty("ownerUserId", t.me.id);
    expect(out.timeline.some((row) => "actorUserId" in row)).toBe(true);
  });

  it("isolation: another contact's rows and another scope's rows with this contact id are absent", async () => {
    const t = await setup(kind);
    await t.api.crmCreateWebhook({
      body: { url: "https://h.example.com/x", events: ["*"] },
      headers: t.headers,
    });
    const c = await t.contact();
    const other = await t.contact("other@example.com");
    await t.note(other.id, "OTHER-NOTE");
    await t.record(other.id, "OTHER-RECORD");
    for (const [model, data] of foreignRows("other-scope", c.id)) {
      await t.world.db.create({ model, data });
    }
    await t.world.db.create({
      model: CRM_MODELS.outbox,
      data: {
        scopeId: "other-scope",
        eventId: "foreign-event",
        event: "contact.updated",
        payload: { json: JSON.stringify({ contact: { id: c.id, email: "FOREIGN-EVENT" } }) },
        status: "processed",
        attempts: 0,
        availableAt: new Date(),
      },
    });
    const out = await t.exportData({ contactId: c.id });
    const text = JSON.stringify(out);
    for (const marker of [
      "OTHER-NOTE",
      "OTHER-RECORD",
      "FOREIGN-NOTE",
      "FOREIGN-RECORD",
      "FOREIGN-TIMELINE",
      "FOREIGN-EVENT",
      "other@example.com",
      other.id,
    ]) {
      expect(text).not.toContain(marker);
    }
    // The other scope sees only its own rows for the same contact id; the
    // contact row itself is not in that scope, so it is 404 there.
    await expect(t.exportIn("other-scope", c.id)).rejects.toMatchObject({
      status: "NOT_FOUND",
    });
  });

  it("404 is the same for a contact of another scope and an id that never existed", async () => {
    const t = await setup(kind);
    const elsewhere = await t.world.db.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.contact,
      data: { scopeId: "other-scope", email: "x@example.com", version: 0 },
    });
    for (const [model, data] of foreignRows("other-scope", elsewhere.id)) {
      await t.world.db.create({ model, data });
    }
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
    const a = await caught(t.exportData({ contactId: elsewhere.id }));
    const b = await caught(t.exportData({ contactId: "no-such-contact" }));
    expect(a).toMatchObject({ status: "NOT_FOUND", body: { code: "CONTACT_NOT_FOUND" } });
    // Nothing tells the two apart: no scope leak.
    expect(a).toEqual(b);
    // In its own scope the same contact id exports that scope's rows only.
    const own = await t.exportIn("other-scope", elsewhere.id);
    expect(own.contact.id).toBe(elsewhere.id);
    expect(own.notes.map((row) => row.content)).toEqual(["FOREIGN-NOTE"]);
    expect(own.scopeId).toBe("other-scope");
  });

  it("erased events: no content, counted, and their recipients still listed (§24 Q3)", async () => {
    const t = await setup(kind);
    const webhook = await t.api.crmCreateWebhook({
      body: { url: "https://h.example.com/x?k=v", events: ["*"] },
      headers: t.headers,
    });
    const c = await t.contact();
    await t.note(c.id, "Delivered then erased");
    await t.dispatch();
    // As left by an earlier erasure of the same id (legacy or imported data).
    const subject = { scopeId: "default", contactId: c.id };
    const ids = await findCrmContactEventIds(t.world.db, subject);
    await redactCrmContactEvents(t.world.db, subject, ids);
    const out = await t.exportData({ contactId: c.id });
    expect(out.webhookEvents).toEqual([]);
    expect(out.erasedEventCount).toBe(ids.length);
    expect(out.erasedEvents).toHaveLength(ids.length);
    for (const event of out.erasedEvents) {
      expect(Object.keys(event).sort()).toEqual(["createdAt", "event", "eventId", "recipients"]);
      expect(event.recipients).toEqual([
        expect.objectContaining({
          webhookId: webhook.webhook.id,
          origin: "https://h.example.com",
          deliveryStatus: "succeeded",
          deliveredAt: expect.any(Date),
        }),
      ]);
    }
    expect(JSON.stringify(out.erasedEvents)).not.toContain("Delivered then erased");
  });

  it("deleting a webhook deletes its delivery rows: it is no longer listed as a recipient (documented)", async () => {
    const t = await setup(kind);
    const gone = await t.api.crmCreateWebhook({
      body: { url: "https://gone.example.com/x", description: "Old CRM", events: ["*"] },
      headers: t.headers,
    });
    const kept = await t.api.crmCreateWebhook({
      body: { url: "https://kept.example.com/x", events: ["*"] },
      headers: t.headers,
    });
    const c = await t.contact();
    await t.dispatch();
    const before = await t.exportData({ contactId: c.id });
    expect(before.webhookEvents[0]?.recipients.map((r) => r.webhookId).sort()).toEqual(
      [gone.webhook.id, kept.webhook.id].sort(),
    );
    await t.api.crmDeleteWebhook({ body: { webhookId: gone.webhook.id }, headers: t.headers });
    const after = await t.exportData({ contactId: c.id });
    for (const event of after.webhookEvents) {
      expect(event.recipients.map((r) => r.webhookId)).toEqual([kept.webhook.id]);
    }
  });

  it.for([
    [2, 1, false],
    [2, 2, false],
    [2, 3, true],
    [1, 0, false],
  ] as const)(
    "maxRecords %i with %i notes: truncated %s, flagged, never an error",
    async ([max, n, cut]) => {
      const t = await setup(kind);
      const c = await t.contact();
      for (let i = 0; i < n; i++) await t.note(c.id, `note ${i}`);
      const out = await t.exportData({ contactId: c.id, maxRecords: max });
      expect(out.notes).toHaveLength(Math.min(n, max));
      expect(out.sections.notes).toEqual({ count: Math.min(n, max), truncated: cut });
      expect(out.limits.maxRecords).toBe(max);
      // `complete` is false as soon as any section is cut.
      const anyCut = Object.values(out.sections).some((s) => s.truncated);
      expect(out.complete).toBe(!anyCut);
      if (cut) expect(out.complete).toBe(false);
    },
  );

  it("webhook events are truncated per section too", async () => {
    const t = await setup(kind);
    await t.api.crmCreateWebhook({
      body: { url: "https://h.example.com/x", events: ["*"] },
      headers: t.headers,
    });
    const c = await t.contact();
    await t.note(c.id, "a");
    await t.note(c.id, "b");
    const full = await t.exportData({ contactId: c.id });
    expect(full.webhookEvents.length).toBeGreaterThanOrEqual(3);
    const cut = await t.exportData({ contactId: c.id, maxRecords: 2 });
    expect(cut.webhookEvents).toEqual(full.webhookEvents.slice(0, 2));
    expect(cut.sections.webhookEvents).toEqual({ count: 2, truncated: true });
    expect(cut.complete).toBe(false);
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
    const out = await t.exportData({ contactId: c.id, maxRecords: 225 });
    expect(out.notes.map((row) => row.content)).toEqual(
      Array.from({ length: 225 }, (_, i) => `n${i}`),
    );
    expect(out.sections.notes).toEqual({ count: 225, truncated: true });
    const all = await t.exportData({ contactId: c.id, maxRecords: 1_000_000 });
    expect(all.sections.notes).toEqual({ count: 230, truncated: false });
  });

  it("validation: maxRecords must be a positive integer; unknown keys are not trusted", async () => {
    const t = await setup(kind);
    const c = await t.contact();
    for (const maxRecords of [0, -1, 1.5]) {
      await expect(rejection(t.exportData({ contactId: c.id, maxRecords }))).resolves.toMatchObject(
        { status: "BAD_REQUEST" },
      );
    }
    await expect(t.exportData({ contactId: c.id, scopeId: "other-scope" })).rejects.toMatchObject({
      status: "BAD_REQUEST",
      body: { code: "INVALID_SCOPE" },
    });
  });

  it("disabled modules give empty sections", async () => {
    const t = await setup(kind, {
      notes: false,
      tags: false,
      deals: false,
      lifecycle: undefined,
      companies: false,
      webhooks: undefined,
    });
    const c = await t.contact();
    const out = await t.exportData({ contactId: c.id });
    expect(out).toMatchObject({
      company: null,
      tags: [],
      deals: [],
      notes: [],
      webhookEvents: [],
      erasedEvents: [],
      erasedEventCount: 0,
      complete: true,
    });
  });

  it("an unexpected failure is 500 CONTACT_EXPORT_FAILED; nothing of the data or the database message is logged", async () => {
    const t = await setup(kind);
    const c = await t.contact();
    await t.note(c.id, "Erika-private-note");
    const logged: string[] = [];
    const broken = {
      ...t.world.db,
      findMany: async (query: { model: string }) => {
        if (query.model === CRM_MODELS.note) {
          throw new Error(`db exploded near 'Erika-private-note' ${c.id}`);
        }
        return t.world.db.findMany(query as never);
      },
    };
    const failure = exportContactData(
      {
        adapter: broken as never,
        options: t.resolved,
        caller: { kind: "trusted" },
        scopeId: "default",
        getOrganizationMember: async () => null,
        logger: {
          error: (...args: unknown[]) => void logged.push(args.map(String).join(" ")),
          warn: (...args: unknown[]) => void logged.push(args.map(String).join(" ")),
        } as never,
      },
      { contactId: c.id },
    );
    await expect(failure).rejects.toMatchObject({
      status: "INTERNAL_SERVER_ERROR",
      body: { code: "CONTACT_EXPORT_FAILED" },
    });
    const text = logged.join("\n");
    expect(text).toContain("export failed");
    expect(text).not.toContain("Erika");
    expect(text).not.toContain(c.id);
    expect(text).not.toContain("exploded");
  });

  it("a successful export logs nothing", async () => {
    const t = await setup(kind);
    const context = await (
      t.world.auth as unknown as {
        $context: Promise<{ logger: Record<string, (...args: unknown[]) => void> }>;
      }
    ).$context;
    const calls: unknown[] = [];
    for (const level of ["info", "warn", "error", "debug", "success"]) {
      context.logger[level] = (...args: unknown[]) => void calls.push(args);
    }
    const c = await t.contact();
    await t.note(c.id, "Erika-private-note");
    calls.length = 0;
    await t.exportData({ contactId: c.id });
    expect(calls).toEqual([]);
  });

  it("server-only (RR-11): no HTTP route", async () => {
    const t = await setup(kind);
    const c = await t.contact();
    for (const path of [
      "/crm/contact/export",
      "/crm/contact/export-data",
      "/crm-export-contact-data",
    ]) {
      const response = await t.world.auth.handler(
        new Request(`http://localhost:3000/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: t.headers.get("cookie") ?? "" },
          body: JSON.stringify({ contactId: c.id }),
        }),
      );
      expect(response.status).toBe(404);
    }
    const endpoint = (t.api as unknown as Record<string, { path?: string; options?: unknown }>)
      .crmExportContactData;
    expect(endpoint?.path).toBeUndefined();
  });
});

describe("IMP-06 helpers", () => {
  const PATH_TOKEN = "XyZpathTokenSecret123";
  it.each([
    [HOOK_URL, "https://receiver.example.com"],
    [URL_WITH_CREDENTIALS, "https://receiver.example.com"],
    ["https://h.example.com/p?q=1#frag", "https://h.example.com"],
    ["http://localhost:8080/a/b?x=1", "http://localhost:8080"],
    ["https://h.example.com:8443/x", "https://h.example.com:8443"],
    [`https://hooks.example.com/services/T0/B0/${PATH_TOKEN}`, "https://hooks.example.com"],
    ["https://h.example.com", "https://h.example.com"],
    ["not a url", null],
    ["data:text/plain,secret", null],
    [undefined, null],
  ])("crmExportOrigin(%s) → %s (AUD-015-A09: origin only)", (input, expected) => {
    expect(crmExportOrigin(input)).toBe(expected);
  });

  it("never keeps a path, query, fragment or user info (AUD-015-A09)", () => {
    const out = crmExportOrigin(
      `https://user:pass@hooks.example.com:444/services/T0/B0/${PATH_TOKEN}?k=v#f`,
    );
    expect(out).toBe("https://hooks.example.com:444");
    for (const part of [PATH_TOKEN, "/services", "?", "#", "user", "pass", "@"]) {
      expect(out).not.toContain(part);
    }
  });
});

/**
 * Completeness (§24 MUST 10): every store of the published data inventory
 * that can hold a contact's data is either exported or on the documented
 * exclusion list ("search yourself").
 */
describe("IMP-06 completeness against docs/legal/data-inventory.md", () => {
  const inventory = readFileSync("docs/legal/data-inventory.md", "utf8");
  const docs = readFileSync("docs/architecture/contacts.md", "utf8");
  const stores = [...inventory.matchAll(/^### `(crm\w+)`/gm)].map((m) => m[1]);
  const COVERAGE: Record<string, { exported: string } | { excluded: string }> = {
    crmContact: { exported: "contact" },
    crmCompany: { exported: "company (name)" },
    crmDeal: { exported: "deals (core fields)" },
    crmDealContact: { exported: "deals (role)" },
    crmActivity: { exported: "timeline" },
    crmActivityRecord: { exported: "activityRecords" },
    crmNote: { exported: "notes" },
    crmTag: { exported: "tags" },
    crmContactTag: { exported: "tags" },
    crmActivityRecordTag: { exported: "activityRecords[].tags" },
    crmAttributeDefinition: { exported: "contact.attributes (keys)" },
    crmAttributeValue: { exported: "contact.attributes" },
    crmWebhook: { exported: "recipients" },
    crmOutbox: { exported: "webhookEvents / erasedEvents" },
    crmWebhookDelivery: { exported: "recipients" },
    crmCompanyTag: { excluded: "Tags on companies" },
    crmDealTag: { excluded: "tags on deals" },
    crmSegment: { excluded: "Segment filters" },
  };

  it("the inventory lists the stores this test knows", () => {
    expect(stores.length).toBeGreaterThan(10);
    expect([...stores].sort()).toEqual(Object.keys(COVERAGE).sort());
  });

  it.each(Object.entries(COVERAGE).filter(([, c]) => "excluded" in c))(
    "%s is on the documented exclusion list",
    (_store, coverage) => {
      const section = docs.slice(docs.indexOf("### Exporting a contact's data"));
      expect(section).toContain((coverage as { excluded: string }).excluded);
    },
  );

  it("the docs list every §24 exclusion as search-yourself", () => {
    const section = docs.slice(docs.indexOf("### Exporting a contact's data"));
    for (const phrase of [
      "Notes and activity records on deals or companies",
      "Events that carry ids only",
      "Segment filters",
      "Activity records detached",
      "properties",
      "Better Auth",
      "not a complete answer",
    ]) {
      expect(section).toContain(phrase);
    }
  });
});
