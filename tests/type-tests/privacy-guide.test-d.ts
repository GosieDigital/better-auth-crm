import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { describe, expectTypeOf, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";

/**
 * The examples of docs/guides/privacy.md, verbatim, so the documentation
 * cannot drift from the types (IMP-09).
 */

const auth = betterAuth({
  plugins: [
    crm({
      customAttributes: true,
      activities: true,
      segments: true,
      webhooks: true,
      authorize: () => true,
    }),
  ],
});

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

function mayEmailMarketing(contact: { attributes?: Record<string, unknown> }): boolean {
  const attributes = contact.attributes ?? {};
  // An objection suppresses marketing whatever the lawful basis.
  if (attributes.marketing_objection === true) return false;
  // Restricted data may not be used for marketing, whatever the consent.
  if (attributes.processing_restricted === true) return false;
  return attributes.email_marketing_consent === true;
}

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

describe("privacy guide examples", () => {
  it("consent, preferences and suppression", () => {
    expectTypeOf(defineConsentAttributes).returns.resolves.toBeVoid();
    expectTypeOf(recordConsent).returns.resolves.toBeVoid();
    expectTypeOf(mayEmailMarketing).returns.toBeBoolean();
    expectTypeOf(createOutreachSegment).returns.toBeObject();
  });

  it("restriction as hook vetoes", () => {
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
  });

  it("user-id scrub of the timeline", () => {
    expectTypeOf(scrubUserIdFromTimeline).returns.resolves.toBeNumber();
  });

  it("recipients after an erasure", () => {
    expectTypeOf(recipientsAfterErasure).returns.resolves.toBeArray();
  });
});
