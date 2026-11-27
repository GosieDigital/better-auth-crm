import { organization } from "better-auth/plugins/organization";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, type CrmActivity, type CrmContact, type CrmTag, crm } from "../../src";
import { createCrmTestInstance, getTestAdapters } from "../helpers/test-instance";

/**
 * Schema compatibility: the CRM schema must migrate and round-trip through
 * Better Auth's adapter on every supported database — without the CRM code
 * knowing which database it runs on.
 */
describe.each(getTestAdapters())("crm schema on %s", (adapter) => {
  it("migrates all available modules and round-trips a contact through the adapter", async () => {
    const { db, signInWithTestUser } = await createCrmTestInstance(adapter, {
      plugins: [
        organization(),
        crm({ contacts: true, accounts: true, activities: true, notes: true, tags: true }),
      ],
    });
    const { user } = await signInWithTestUser();

    const contact = await db.create<Record<string, unknown>, CrmContact>({
      model: CRM_MODELS.contact,
      data: { userId: user.id },
    });
    expect(contact.userId).toBe(user.id);
    expect(contact.lifecycleStage).toBe("new");

    const activity = await db.create<Record<string, unknown>, CrmActivity>({
      model: CRM_MODELS.activity,
      data: { contactId: contact.id, type: "feature_used", properties: { feature: "analytics" } },
    });
    expect(activity.contactId).toBe(contact.id);

    const tag = await db.create<Record<string, unknown>, CrmTag>({
      model: CRM_MODELS.tag,
      data: { name: "Enterprise", slug: "enterprise" },
    });
    await db.create({
      model: CRM_MODELS.contactTag,
      data: { contactId: contact.id, tagId: tag.id },
    });
    const assignments = await db.findMany({
      model: CRM_MODELS.contactTag,
      where: [{ field: "contactId", value: contact.id }],
    });
    expect(assignments).toHaveLength(1);

    // Compound unique index (contactId, tagId) prevents duplicate assignments.
    await expect(
      db.create({ model: CRM_MODELS.contactTag, data: { contactId: contact.id, tagId: tag.id } }),
    ).rejects.toThrow();
  });

  it("enforces one contact per user", async () => {
    const { db, signInWithTestUser } = await createCrmTestInstance(adapter, {
      plugins: [crm()],
    });
    const { user } = await signInWithTestUser();
    await db.create({ model: CRM_MODELS.contact, data: { userId: user.id } });
    await expect(
      db.create({ model: CRM_MODELS.contact, data: { userId: user.id } }),
    ).rejects.toThrow();
  });
});
