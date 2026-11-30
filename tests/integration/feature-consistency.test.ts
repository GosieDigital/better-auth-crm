import { describe, expect, it } from "vitest";
import { CRM_ACTIVITY_TYPES, CRM_MODELS, type CrmEventName, crm } from "../../src";
import { CRM_EVENT_SOURCES } from "../../src/core/events";
import { createCrmTestInstance, getDefaultTestAdapter } from "../helpers/test-instance";

/**
 * Audit F5: configuration and runtime agree.
 * - Every event `crm()` accepts a handler for is emitted by some endpoint
 *   (no reserved-but-silent events).
 * - `lifecycle.recordTransitions` controls the timeline at runtime.
 */

const lifecycle = {
  models: {
    contact: { stages: ["lead", "customer"] },
    deal: {
      stages: ["open", { id: "won", outcome: "won" }, { id: "lost", outcome: "lost" }],
    },
  },
} as const;

describe("event handlers", () => {
  it("every accepted event is emitted by an endpoint", async () => {
    const seen = new Set<string>();
    const events = Object.fromEntries(
      Object.keys(CRM_EVENT_SOURCES).map((event) => [event, () => void seen.add(event)]),
    );
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [
        crm({
          companies: true,
          deals: true,
          activities: true,
          tags: true,
          notes: true,
          customAttributes: true,
          segments: true,
          lifecycle,
          authorize: () => true,
          events,
        }),
      ],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    const session = await api.getSession({ headers });
    if (!session) throw new Error("no session");

    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    await api.crmUpdateContact({
      body: { contactId: contact.id, lifecycleStage: "customer" },
      headers,
    });
    await api.crmLinkContactUser({
      body: { contactId: contact.id, userId: session.user.id },
      headers,
    });
    await api.crmUnlinkContactUser({ body: { contactId: contact.id }, headers });

    const company = await api.crmCreateCompany({ body: { name: "Acme" }, headers });
    await api.crmUpdateCompany({ body: { companyId: company.id, industry: "Software" }, headers });

    const won = await api.crmCreateDeal({ body: { name: "Big" }, headers });
    await api.crmUpdateDeal({ body: { dealId: won.id, name: "Bigger" }, headers });
    await api.crmLinkDealContact({ body: { dealId: won.id, contactId: contact.id }, headers });
    await api.crmUnlinkDealContact({ body: { dealId: won.id, contactId: contact.id }, headers });
    await api.crmMoveDealStage({ body: { dealId: won.id, stage: "won" }, headers });
    const lost = await api.crmCreateDeal({ body: { name: "Small" }, headers });
    await api.crmMoveDealStage({ body: { dealId: lost.id, stage: "lost" }, headers });

    const activity = await api.crmCreateActivity({
      body: { type: "call", title: "Intro" },
      headers,
    });
    await api.crmUpdateActivity({
      body: { activityId: activity.id, title: "Intro call" },
      headers,
    });
    await api.crmDeleteActivity({ body: { activityId: activity.id }, headers });
    await api.crmTrackActivity({ body: { contactId: contact.id, type: "feature_used" } });

    const tag = await api.crmCreateTag({ body: { name: "VIP" }, headers });
    await api.crmUpdateTag({ body: { tagId: tag.id, name: "VIPs" }, headers });
    const assignment = { tagId: tag.id, entityType: "contact", entityId: contact.id } as const;
    await api.crmAssignTag({ body: assignment, headers });
    await api.crmUnassignTag({ body: assignment, headers });
    await api.crmDeleteTag({ body: { tagId: tag.id }, headers });

    const note = await api.crmCreateNote({
      body: { contactId: contact.id, content: "Prefers email" },
      headers,
    });
    await api.crmUpdateNote({ body: { noteId: note.id, content: "Prefers phone" }, headers });
    await api.crmDeleteNote({ body: { noteId: note.id }, headers });

    const attribute = await api.crmCreateAttribute({
      body: { entityType: "contact", key: "plan", label: "Plan", type: "string" },
      headers,
    });
    await api.crmUpdateAttribute({
      body: { attributeId: attribute.id, label: "Plan tier" },
      headers,
    });
    await api.crmDeleteAttribute({ body: { attributeId: attribute.id }, headers });

    const segment = await api.crmCreateSegment({
      body: { entityType: "contact", name: "Leads", filter: { field: "email", op: "isNull" } },
      headers,
    });
    await api.crmUpdateSegment({ body: { segmentId: segment.id, name: "No email" }, headers });
    await api.crmDeleteSegment({ body: { segmentId: segment.id }, headers });

    await api.crmDeleteDeal({ body: { dealId: lost.id }, headers });
    await api.crmDeleteCompany({ body: { companyId: company.id }, headers });
    await api.crmDeleteContact({ body: { contactId: contact.id }, headers });

    // Independent oracle: the events this scenario must emit, written out by
    // hand. Both the runtime emissions and the accepted (declared) events must
    // equal it, so neither can drift by validating against the other.
    const expected: CrmEventName[] = [
      "lifecycle.stageChanged",
      "contact.created",
      "contact.updated",
      "contact.deleted",
      "contact.linked",
      "contact.unlinked",
      "company.created",
      "company.updated",
      "company.deleted",
      "deal.created",
      "deal.updated",
      "deal.deleted",
      "deal.contactLinked",
      "deal.contactUnlinked",
      "deal.won",
      "deal.lost",
      "activity.created",
      "activity.updated",
      "activity.deleted",
      "attribute.created",
      "attribute.updated",
      "attribute.deleted",
      "segment.created",
      "segment.updated",
      "segment.deleted",
      "activity.tracked",
      "note.created",
      "note.updated",
      "note.deleted",
      "tag.created",
      "tag.updated",
      "tag.deleted",
      "tag.assigned",
      "tag.unassigned",
    ];
    expect([...seen].sort()).toEqual([...expected].sort());
    expect(Object.keys(CRM_EVENT_SOURCES).sort()).toEqual([...expected].sort());
  });
});

describe("lifecycle.recordTransitions at runtime", () => {
  async function stageEntries(recordTransitions: boolean | undefined) {
    const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
      plugins: [
        crm({
          activities: true,
          lifecycle: {
            models: { contact: lifecycle.models.contact },
            ...(recordTransitions === undefined ? {} : { recordTransitions }),
          },
          authorize: () => true,
        }),
      ],
    });
    const { headers } = await instance.signInWithTestUser();
    const api = instance.auth.api;
    const contact = await api.crmCreateContact({ body: { firstName: "Ada" }, headers });
    await api.crmUpdateContact({
      body: { contactId: contact.id, lifecycleStage: "customer" },
      headers,
    });
    const ctx = await instance.auth.$context;
    const rows = await ctx.adapter.findMany<{ type: string }>({
      model: CRM_MODELS.activity,
      where: [{ field: "contactId", value: contact.id }],
    });
    return rows.map((row) => row.type);
  }

  it("records stage changes by default and with true", async () => {
    for (const value of [undefined, true]) {
      expect(await stageEntries(value)).toContain(CRM_ACTIVITY_TYPES.lifecycleStageChanged);
    }
  });

  it("false keeps the other timeline entries but no stage changes", async () => {
    const types = await stageEntries(false);
    expect(types).toContain(CRM_ACTIVITY_TYPES.contactCreated);
    expect(types).not.toContain(CRM_ACTIVITY_TYPES.lifecycleStageChanged);
  });
});
