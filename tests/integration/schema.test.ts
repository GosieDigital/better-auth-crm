import { organization } from "better-auth/plugins/organization";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmActivity, type CrmContact, type CrmTag, crm } from "../../src";
import { betterAuthCapabilities } from "../helpers/better-auth-version";
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

/**
 * Schema compatibility: the CRM schema must migrate and round-trip through
 * Better Auth's adapter on every supported database and Better Auth version.
 */
describe.each(getTestAdapters())("crm schema on %s", (adapter) => {
  it("migrates all available modules and round-trips rows through the adapter", async () => {
    const { db, signInWithTestUser } = await createCrmTestInstance(adapter, {
      plugins: [
        organization(),
        crm({
          accounts: true,
          deals: true,
          activities: true,
          notes: true,
          tags: true,
          lifecycle: {
            models: {
              contact: { stages: ["lead", "customer"] },
              deal: { stages: ["open", "won"] },
            },
          },
        }),
      ],
    });
    const { user } = await signInWithTestUser();

    const contact = await db.create<Record<string, unknown>, CrmContact<"lead" | "customer">>({
      model: CRM_MODELS.contact,
      data: { userId: user.id },
    });
    expect(contact.userId).toBe(user.id);
    expect(contact.lifecycleStage).toBe("lead");

    const activity = await db.create<Record<string, unknown>, CrmActivity>({
      model: CRM_MODELS.activity,
      data: { contactId: contact.id, type: "feature_used", properties: { feature: "analytics" } },
    });
    expect(activity.contactId).toBe(contact.id);

    const deal = await db.create<Record<string, unknown>, { id: string; pipeline: string }>({
      model: CRM_MODELS.deal,
      data: { name: "ACME", stage: "open" },
    });
    expect(deal.pipeline).toBe("deal");
    await db.create({
      model: CRM_MODELS.dealContact,
      data: { dealId: deal.id, contactId: contact.id, role: "champion" },
    });

    const tag = await db.create<Record<string, unknown>, CrmTag>({
      model: CRM_MODELS.tag,
      data: { name: "Enterprise", slug: "enterprise" },
    });
    await db.create({
      model: CRM_MODELS.contactTag,
      data: { contactId: contact.id, tagId: tag.id },
    });
    await db.create({ model: CRM_MODELS.dealTag, data: { dealId: deal.id, tagId: tag.id } });
    const assignments = await db.findMany({
      model: CRM_MODELS.contactTag,
      where: [{ field: "contactId", value: contact.id }],
    });
    expect(assignments).toHaveLength(1);

    const duplicate = db.create({
      model: CRM_MODELS.contactTag,
      data: { contactId: contact.id, tagId: tag.id },
    });
    if (betterAuthCapabilities.tableIndexes) {
      // Compound unique index (contactId, tagId) — Better Auth ≥ 1.7.
      await expect(duplicate).rejects.toThrow();
    } else {
      // Better Auth 1.6 ignores table-level indexes: services must dedupe.
      await expect(duplicate).resolves.toBeDefined();
    }
  });

  it("creates contacts without a lifecycle column when no contact model is configured", async () => {
    const { db, signInWithTestUser } = await createCrmTestInstance(adapter, { plugins: [crm()] });
    const { user } = await signInWithTestUser();
    const contact = await db.create<Record<string, unknown>, Record<string, unknown>>({
      model: CRM_MODELS.contact,
      data: { userId: user.id },
    });
    expect(contact).not.toHaveProperty("lifecycleStage");
  });

  it("enforces one contact per user", async () => {
    const { db, signInWithTestUser } = await createCrmTestInstance(adapter, { plugins: [crm()] });
    const { user } = await signInWithTestUser();
    await db.create({ model: CRM_MODELS.contact, data: { userId: user.id } });
    await expect(
      db.create({ model: CRM_MODELS.contact, data: { userId: user.id } }),
    ).rejects.toThrow();
  });
});
