import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { parseStoredOutboxPayload } from "../../src/modules/webhooks/erasure";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";
import { supportedOutbox } from "./outbox-mode";

/**
 * Independent audit probes for IMP-09, docs/guides/privacy.md
 * (50-audit-report.md §R21). Each asserted the behaviour observed at audit
 * time (`b9a440c`). Inverted by DX in IMP-09-R2 as R21 names it: probe 1
 * asserts that the corrected recipe returns the stored `succeeded`
 * delivery (AUD-015-D08); probe 2 asserts that the extended restriction
 * hooks refuse linking a user, tagging and linking a deal (AUD-015-D09).
 * The copies below follow the corrected guide.
 */

const plugin = (hooks?: unknown, outbox: "transactional" | "best-effort" = "transactional") =>
  crm({
    authorize: () => true,
    customAttributes: true,
    deals: true,
    lifecycle: { models: { deal: { stages: ["open", "won"] } } },
    tags: true,
    webhooks: { outbox, transport: async () => ({ status: 200 }) },
    hooks: (hooks ?? {}) as never,
  });
const typed = () => betterAuth({ plugins: [plugin()] });
type Auth = ReturnType<typeof typed>;
type Kind = Parameters<typeof createCrmWorld>[0];

/** docs/guides/privacy.md §4 `recipientsAfterErasure`, verbatim but for `auth`. */
async function recipientsAfterErasure(
  auth: { $context: Promise<{ adapter: unknown }> },
  scopeId: string,
  contactId: string,
) {
  // biome-ignore lint/suspicious/noExplicitAny: the guide's code is untyped here
  const { adapter } = (await auth.$context) as { adapter: any };
  const page = 100;
  const erasedEventIds: string[] = [];
  for (let offset = 0; ; offset += page) {
    const rows = await adapter.findMany({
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
  const deliveries: { webhookId: string; status: string; deliveredAt: Date | null }[] = [];
  for (let i = 0; i < erasedEventIds.length; i += page) {
    deliveries.push(
      ...(await adapter.findMany({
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

/** docs/guides/privacy.md §5 restriction hooks (IMP-09-R2), verbatim but for `auth`. */
// biome-ignore lint/suspicious/noExplicitAny: the guide's code is untyped here
const probeAuth: { current?: any } = {};
async function isRestricted(scopeId: string, contactId: string): Promise<boolean> {
  const { adapter } = await probeAuth.current.$context;
  const definition = await adapter.findOne({
    model: CRM_MODELS.attributeDefinition,
    where: [
      { field: "scopeId", value: scopeId },
      { field: "entityType", value: "contact" },
      { field: "key", value: "processing_restricted" },
    ],
  });
  if (!definition) return false;
  const value = await adapter.findOne({
    model: CRM_MODELS.attributeValue,
    where: [
      { field: "scopeId", value: scopeId },
      { field: "definitionId", value: definition.id },
      { field: "contactId", value: contactId },
    ],
  });
  return Boolean(value?.valueBoolean);
}
function refuseRestricted(): never {
  throw APIError.from("FORBIDDEN", {
    code: "CONTACT_RESTRICTED",
    message: "Processing of this contact is restricted",
  });
}
type Restrictable = { attributes?: Record<string, unknown> };
type HookCtx = { scopeId: string };
const restrictionHook = {
  contact: {
    beforeUpdate: ({
      input,
      contact,
    }: {
      input: { attributes?: Record<string, unknown> } & Record<string, unknown>;
      contact: Restrictable;
    }) => {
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
    beforeLinkUser: ({ contact }: { contact: Restrictable }) => {
      if (contact.attributes?.processing_restricted === true) refuseRestricted();
    },
    beforeUnlinkUser: ({ contact }: { contact: Restrictable }) => {
      if (contact.attributes?.processing_restricted === true) refuseRestricted();
    },
  },
  tag: {
    beforeAssign: async (a: { entityType: string; entityId: string; ctx: HookCtx }) => {
      if (a.entityType === "contact" && (await isRestricted(a.ctx.scopeId, a.entityId))) {
        refuseRestricted();
      }
    },
    beforeUnassign: async (a: { entityType: string; entityId: string; ctx: HookCtx }) => {
      if (a.entityType === "contact" && (await isRestricted(a.ctx.scopeId, a.entityId))) {
        refuseRestricted();
      }
    },
  },
  deal: {
    beforeLinkContact: async (a: { contactId: string; ctx: HookCtx }) => {
      if (await isRestricted(a.ctx.scopeId, a.contactId)) refuseRestricted();
    },
    beforeUnlinkContact: async (a: { contactId: string; ctx: HookCtx }) => {
      if (await isRestricted(a.ctx.scopeId, a.contactId)) refuseRestricted();
    },
  },
};

async function setup(kind: Kind, hooks?: unknown) {
  const world = await createCrmWorld<Auth>(kind, plugin(hooks, await supportedOutbox(kind)));
  probeAuth.current = world.auth;
  const me = await world.signUp("ops@example.com");
  return { world, api: world.auth.api, headers: me.headers, me };
}

describe.each(getTestKinds())("IMP-09 audit probes on %s", (kind) => {
  it("F-10 recipe: finds the recipient of the erased event's delivery rows (inverted, IMP-09-R2)", async () => {
    const t = await setup(kind);
    await t.api.crmCreateWebhook({
      body: { url: "https://h.example.com/in", description: "Mailer", events: ["*"] },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({
      body: { email: "subject@example.com" },
      headers: t.headers,
    });
    const context = await (t.world.auth as unknown as { $context: Promise<{ secret: string }> })
      .$context;
    const { resolveCrmOptions } = await import("../../src/core/options");
    const { dispatchCrmWebhooks } = await import("../../src/modules/webhooks/dispatcher");
    const options = resolveCrmOptions({
      webhooks: { outbox: "transactional", transport: async () => ({ status: 200 }) },
    } as never);
    const dispatch = () =>
      dispatchCrmWebhooks({ adapter: t.world.db, options, authSecret: context.secret }, {});
    await dispatch();
    await dispatch();
    await (
      t.api as unknown as {
        crmEraseContact: (input: { body: { contactId: string } }) => Promise<unknown>;
      }
    ).crmEraseContact({ body: { contactId: contact.id } });

    // The stored truth: erased events of this contact, with their deliveries.
    const outbox = await t.world.db.findMany<{ id: string; payload: unknown }>({
      model: CRM_MODELS.outbox,
    });
    const erased = outbox.filter((row) => {
      const p = parseStoredOutboxPayload(row.payload) as
        | { erased?: boolean; subject?: { id?: string } }
        | undefined;
      return p?.erased === true && p.subject?.id === contact.id;
    });
    expect(erased.length).toBeGreaterThan(0);
    const deliveries = await t.world.db.findMany<{ outboxId: string; status: string }>({
      model: CRM_MODELS.webhookDelivery,
    });
    const truth = deliveries.filter((d) => erased.some((e) => e.id === d.outboxId));
    expect(truth.some((d) => d.status === "succeeded")).toBe(true);

    // At b9a440c the recipe missed them (the stored payload is
    // `{ json: "<text>" }`). The corrected recipe returns exactly them.
    const found = await recipientsAfterErasure(t.world.auth as never, "default", contact.id);
    expect(found.map((d) => d.status).sort()).toEqual(truth.map((d) => d.status).sort());
    expect(found.some((d) => d.status === "succeeded")).toBe(true);
  });

  it("restriction hooks: linking a user, tagging and linking a deal are refused (inverted, IMP-09-R2)", async () => {
    const t = await setup(kind, restrictionHook);
    await t.api.crmCreateAttribute({
      body: {
        entityType: "contact",
        key: "processing_restricted",
        label: "Processing restricted",
        type: "boolean",
      },
      headers: t.headers,
    });
    const contact = await t.api.crmCreateContact({
      body: { firstName: "R", attributes: { processing_restricted: true } },
      headers: t.headers,
    });
    // The hook works for crmUpdateContact …
    await expect(
      t.api.crmUpdateContact({
        body: { contactId: contact.id, firstName: "X" },
        headers: t.headers,
      }),
    ).rejects.toMatchObject({ body: { code: "CONTACT_RESTRICTED" } });
    // … and, since IMP-09-R2, so do linking a user, tagging and linking a deal.
    const refused = { body: { code: "CONTACT_RESTRICTED" } };
    await expect(
      t.api.crmLinkContactUser({
        body: { contactId: contact.id, userId: t.me.id },
        headers: t.headers,
      }),
    ).rejects.toMatchObject(refused);
    const tag = await t.api.crmCreateTag({ body: { name: "vip" }, headers: t.headers });
    await expect(
      t.api.crmAssignTag({
        body: { tagId: tag.id, entityType: "contact", entityId: contact.id },
        headers: t.headers,
      }),
    ).rejects.toMatchObject(refused);
    const deal = await t.api.crmCreateDeal({ body: { name: "D" }, headers: t.headers });
    await expect(
      t.api.crmLinkDealContact({
        body: { dealId: deal.id, contactId: contact.id },
        headers: t.headers,
      }),
    ).rejects.toMatchObject(refused);
    const stored = await t.world.db.findOne<{ linkedUserId: string | null }>({
      model: CRM_MODELS.contact,
      where: [{ field: "id", value: contact.id }],
    });
    expect(stored?.linkedUserId ?? null).toBeNull();
    expect(
      await t.world.db.count({
        model: CRM_MODELS.contactTag,
        where: [{ field: "contactId", value: contact.id }],
      }),
    ).toBe(0);
    expect(
      await t.world.db.count({
        model: CRM_MODELS.dealContact,
        where: [{ field: "contactId", value: contact.id }],
      }),
    ).toBe(0);
  });
});
