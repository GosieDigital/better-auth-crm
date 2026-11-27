import { organization } from "better-auth/plugins/organization";
import { describe, expect, it } from "vitest";
import {
  CRM_MODELS,
  type CrmActivity,
  type CrmCompany,
  type CrmContact,
  type CrmTag,
  crm,
} from "../../src";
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
          companies: true,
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
    const scopeId = "workspace-1";

    // A contact needs no Better Auth user …
    const standalone = await db.create<Record<string, unknown>, CrmContact<"lead" | "customer">>({
      model: CRM_MODELS.contact,
      data: { scopeId, firstName: "Ada", email: "ada@example.com" },
    });
    expect(standalone).toMatchObject({ scopeId, firstName: "Ada", lifecycleStage: "lead" });
    expect(standalone.linkedUserId ?? null).toBeNull();
    expect(standalone.ownerUserId ?? null).toBeNull();
    // … but may be linked to one.
    const contact = await db.create<Record<string, unknown>, CrmContact<"lead" | "customer">>({
      model: CRM_MODELS.contact,
      data: { scopeId, lastName: "Linked", linkedUserId: user.id, ownerUserId: user.id },
    });
    expect(contact.linkedUserId).toBe(user.id);

    const company = await db.create<Record<string, unknown>, CrmCompany>({
      model: CRM_MODELS.company,
      data: { scopeId, name: "Acme Corp" },
    });
    expect(company).toMatchObject({ scopeId, name: "Acme Corp" });

    const activity = await db.create<Record<string, unknown>, CrmActivity>({
      model: CRM_MODELS.activity,
      data: {
        scopeId,
        contactId: contact.id,
        type: "feature_used",
        properties: { feature: "analytics" },
      },
    });
    expect(activity.contactId).toBe(contact.id);

    const deal = await db.create<Record<string, unknown>, { id: string; pipeline: string }>({
      model: CRM_MODELS.deal,
      data: { scopeId, name: "ACME", stage: "open", companyId: company.id },
    });
    expect(deal.pipeline).toBe("deal");
    await db.create({
      model: CRM_MODELS.dealContact,
      data: { dealId: deal.id, contactId: contact.id, role: "champion" },
    });

    const tag = await db.create<Record<string, unknown>, CrmTag>({
      model: CRM_MODELS.tag,
      data: { scopeId, name: "Enterprise", slug: "enterprise" },
    });
    // Tag slugs are unique per scope, not globally.
    await expect(
      db.create({
        model: CRM_MODELS.tag,
        data: { scopeId: "workspace-2", name: "Enterprise", slug: "enterprise" },
      }),
    ).resolves.toBeDefined();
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
    const { db } = await createCrmTestInstance(adapter, { plugins: [crm()] });
    const contact = await db.create<Record<string, unknown>, Record<string, unknown>>({
      model: CRM_MODELS.contact,
      data: { scopeId: "default", firstName: "Ada" },
    });
    expect(contact).not.toHaveProperty("lifecycleStage");
  });

  it("has no structural dependency of contacts or companies on Better Auth identity", () => {
    const { schema } = crm({ companies: true });
    for (const model of [CRM_MODELS.contact, CRM_MODELS.company]) {
      const fields = schema[model]?.fields ?? {};
      expect(Object.keys(fields)).not.toContain("userId");
      expect(Object.keys(fields)).not.toContain("organizationId");
      for (const [name, field] of Object.entries(fields)) {
        if (field.references?.model === "user" || field.references?.model === "organization") {
          expect(field.required, `${model}.${name}`).toBe(false);
          expect(field.references.onDelete, `${model}.${name}`).toBe("set null");
        }
      }
      expect(fields.scopeId?.required).toBe(true);
    }
  });
});
