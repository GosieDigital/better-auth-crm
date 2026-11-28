import { describe, expect, it } from "vitest";
import { auth, demo, tenantMembers, trackFeatureUsage } from "../../examples/basic/auth";
import { CRM_ERROR_CODES } from "../../src";

/**
 * Runs `examples/basic` as shipped (memory adapter, application-defined
 * tenancy). Typechecking alone cannot catch a missing `isUserInScope`, which
 * is optional: without it, `demo()`'s owner assignment fails at runtime.
 */

async function signUp(email: string) {
  const response = await auth.api.signUpEmail({
    body: { email, password: "password1234", name: email },
    asResponse: true,
  });
  const { user } = (await response.clone().json()) as { user: { id: string } };
  const headers = new Headers({
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; "),
  });
  return { id: user.id, headers };
}

describe("examples/basic", () => {
  it("runs demo(): assigns a sales rep of the same tenant as company owner", async () => {
    const admin = await signUp("admin@tenant-a.example");
    const rep = await signUp("rep@tenant-a.example");
    tenantMembers.set(admin.id, { tenantId: "tenant-a", role: "admin" });
    tenantMembers.set(rep.id, { tenantId: "tenant-a", role: "sales" });

    const result = await demo(admin.headers, rep.id);
    expect(result.ada).toMatchObject({ scopeId: "tenant-a", firstName: "Ada" });
    const companies = await auth.api.crmListCompanies({ query: {}, headers: admin.headers });
    expect(companies.items).toEqual([
      expect.objectContaining({
        name: "Acme Corp",
        ownerUserId: rep.id,
        lifecycleStage: "customer",
        scopeId: "tenant-a",
      }),
    ]);

    const entry = await trackFeatureUsage("tenant-a", result.ada.id, "analytics");
    expect(entry).toMatchObject({
      scopeId: "tenant-a",
      contactId: result.ada.id,
      type: "feature_used",
      properties: { feature: "analytics" },
    });
    // The contact belongs to tenant-a: tracking it under another tenant is refused.
    await expect(trackFeatureUsage("tenant-b", result.ada.id, "analytics")).rejects.toMatchObject({
      body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code },
    });
  });

  it("rejects users of another tenant and unknown users identically", async () => {
    const admin = await signUp("admin2@tenant-a.example");
    const outsider = await signUp("rep@tenant-b.example");
    tenantMembers.set(admin.id, { tenantId: "tenant-a", role: "admin" });
    tenantMembers.set(outsider.id, { tenantId: "tenant-b", role: "sales" });
    const company = await auth.api.crmCreateCompany({
      body: { name: "Globex" },
      headers: admin.headers,
    });

    const outcomes = [];
    for (const ownerUserId of [outsider.id, "unknown-user"]) {
      const error = await auth.api
        .crmUpdateCompany({ body: { companyId: company.id, ownerUserId }, headers: admin.headers })
        .then(
          () => {
            throw new Error("expected a rejection");
          },
          (e: { status: unknown; body: { code: string; message: string } }) => e,
        );
      outcomes.push({ status: error.status, code: error.body.code, message: error.body.message });
    }
    expect(outcomes[0]).toEqual({
      status: "BAD_REQUEST",
      code: CRM_ERROR_CODES.INVALID_REFERENCE.code,
      message: CRM_ERROR_CODES.INVALID_REFERENCE.message,
    });
    expect(outcomes[1]).toEqual(outcomes[0]);
    const stored = await auth.api.crmGetCompany({
      query: { companyId: company.id },
      headers: admin.headers,
    });
    expect(stored.ownerUserId ?? null).toBeNull();
  });
});
