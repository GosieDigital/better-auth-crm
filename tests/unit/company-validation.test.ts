import { describe, expect, it } from "vitest";
import { resolveLifecycleModel } from "../../src";
import {
  companyDomainSchema,
  companyWebsiteSchema,
  createCompanyInputSchema,
  listCompaniesInputSchema,
  updateCompanyInputSchema,
} from "../../src/modules/companies/validation";

const lifecycle = resolveLifecycleModel("company", { stages: ["prospect", "customer"] });

describe("company validation", () => {
  it("normalizes and strips server-owned fields", () => {
    expect(
      createCompanyInputSchema(lifecycle).parse({
        name: "  Acme ",
        domain: " ACME.com ",
        id: "x",
        scopeId: "other",
        organizationId: "org",
        createdAt: new Date(),
      }),
    ).toEqual({ name: "Acme", domain: "acme.com" });
  });

  it.each(["acme.com", "eu.acme.co.uk", "xn--bcher-kva.example", "a-b.io"])(
    "accepts domain %j",
    (domain) => {
      expect(companyDomainSchema.safeParse(domain).success).toBe(true);
    },
  );

  it.each(["", "acme", "https://acme.com", "acme.com/path", "acme.com:443", "-acme.com", "a..b"])(
    "rejects domain %j",
    (domain) => {
      expect(companyDomainSchema.safeParse(domain).success).toBe(false);
    },
  );

  it.each([
    ["https://acme.com", true],
    ["http://acme.com/about?x=1", true],
    ["acme.com", false],
    ["ftp://acme.com", false],
    ["javascript:alert(1)", false],
  ])("website %j valid: %s", (website, valid) => {
    expect(companyWebsiteSchema.safeParse(website).success).toBe(valid);
  });

  it("allows clearing optional fields but not the name, scope or id", () => {
    const schema = updateCompanyInputSchema(lifecycle);
    expect(schema.parse({ companyId: "a", phone: null, ownerUserId: null })).toEqual({
      companyId: "a",
      phone: null,
      ownerUserId: null,
    });
    expect(schema.safeParse({ companyId: "a", name: null }).success).toBe(false);
    expect(schema.parse({ companyId: "a", scopeId: "s", id: "x" })).toEqual({ companyId: "a" });
    expect(schema.safeParse({ companyId: "a", lifecycleStage: null }).success).toBe(false);
  });

  it("has no stage field without a company lifecycle", () => {
    expect(createCompanyInputSchema(undefined).parse({ name: "A", lifecycleStage: "x" })).toEqual({
      name: "A",
    });
  });

  it("parses list query strings and drops a client scope", () => {
    const parsed = listCompaniesInputSchema(lifecycle).parse({
      limit: "5",
      domain: "ACME.com",
      scopeId: "other",
      createdAfter: "2026-01-01T00:00:00Z",
    });
    expect(parsed).toEqual({
      limit: 5,
      domain: "acme.com",
      createdAfter: new Date("2026-01-01T00:00:00Z"),
    });
  });
});
