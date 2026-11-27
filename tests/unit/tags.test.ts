import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_ERROR_CODES, CRM_MODELS, crmTagSlug, normalizeCrmTagName } from "../../src";
import type { CrmAccess } from "../../src/core/access";
import { resolveCrmOptions } from "../../src/core/options";
import { assignTag, createTag } from "../../src/modules/tags/service";
import {
  createTagInputSchema,
  listTaggedRecordsInputSchema,
  tagAssignmentInputSchema,
  updateTagInputSchema,
} from "../../src/modules/tags/validation";

describe("tag names and slugs", () => {
  it("normalizes display names: trimmed, whitespace collapsed, case kept", () => {
    expect(normalizeCrmTagName("  VIP \t\n Customer ")).toBe("VIP Customer");
    expect(normalizeCrmTagName("éclair")).toBe("éclair"); // NFC
  });

  it("derives one slug for names that differ only in case, spacing or width", () => {
    const slugs = ["VIP Customer", " vip   customer ", "vip-customer", "ＶＩＰ Customer"].map(
      crmTagSlug,
    );
    expect(new Set(slugs)).toEqual(new Set(["vip-customer"]));
    expect(crmTagSlug("Ünïcode Tag")).toBe("ünïcode-tag");
    expect(crmTagSlug("C++")).not.toBe(crmTagSlug("C#"));
    expect(crmTagSlug("東京")).toBe("東京");
  });

  it("removes invisible format characters, keeping joiners used by scripts and emoji", () => {
    // Zero-width space, soft hyphen, BOM and bidi overrides cannot create look-alike duplicates.
    for (const name of ["VIP\u200B", "V\u00ADIP", "\uFEFFVIP", "\u202EVIP\u202C"]) {
      expect(normalizeCrmTagName(name), JSON.stringify(name)).toBe("VIP");
      expect(crmTagSlug(name)).toBe("vip");
    }
    expect(createTagInputSchema.safeParse({ name: "\u200B\u2060" }).success).toBe(false);
    expect(normalizeCrmTagName("👨\u200D💻 Dev")).toBe("👨\u200D💻 Dev");
    expect(normalizeCrmTagName("a\u200Cb")).toBe("a\u200Cb");
  });

  it("validates input and strips server fields", () => {
    expect(createTagInputSchema.parse({ name: " a  b ", scopeId: "x", slug: "y" })).toEqual({
      name: "a b",
    });
    for (const name of ["", "  ", "x".repeat(65), "bell\u0007"]) {
      expect(createTagInputSchema.safeParse({ name }).success, JSON.stringify(name)).toBe(false);
    }
    expect(createTagInputSchema.safeParse({ name: "🔥 Hot" }).success).toBe(true);
    expect(updateTagInputSchema.parse({ tagId: "t", color: null, description: null })).toEqual({
      tagId: "t",
      color: null,
      description: null,
    });
    expect(
      tagAssignmentInputSchema.safeParse({ tagId: "t", entityType: "note", entityId: "n" }).success,
    ).toBe(false);
    expect(
      listTaggedRecordsInputSchema.parse({ tagId: "t", entityType: "activity", limit: "10" }),
    ).toEqual({ tagId: "t", entityType: "activity", limit: 10 });
  });
});

/**
 * A write that loses a race to a concurrent duplicate, past the in-transaction
 * check: the database (unique index, Better Auth ≥ 1.7) rejects the insert.
 * The service must answer like the check would have, not with a 500.
 */
describe("duplicate writes rejected by the database", () => {
  const options = resolveCrmOptions({ tags: true });
  const uniqueViolation = new Error("UNIQUE constraint failed");

  /** In-memory stand-in: `findOne` sees `rows` only after the failed insert. */
  function racingAccess(
    rows: Record<string, Record<string, unknown>[]>,
    failure: { error: Error; onInsert?: () => void } = { error: uniqueViolation },
  ) {
    let inserted = false;
    const find = (model: string, where: { field: string; value: unknown }[]) =>
      (rows[model] ?? []).find((row) => where.every((w) => row[w.field] === w.value)) ?? null;
    const adapter = {
      findOne: async ({ model, where }: { model: string; where: never[] }) => {
        // Records looked up by id are always visible; the competing duplicate
        // (a tag by slug, an assignment) only once our own insert has failed.
        const byId = where.some((w: { field: string }) => w.field === "id");
        return byId || inserted ? find(model, where) : null;
      },
      create: async () => {
        inserted = true;
        failure.onInsert?.();
        throw failure.error;
      },
      transaction: async <T>(run: (trx: unknown) => Promise<T>) => run(adapter),
    };
    const access: CrmAccess = {
      adapter: adapter as unknown as DBAdapter,
      options,
      caller: { kind: "trusted" },
      scopeId: "s",
      getOrganizationMember: async () => null,
    };
    return access;
  }

  it("turns a lost tag-name race into 409 DUPLICATE_TAG", async () => {
    const access = racingAccess({
      [CRM_MODELS.tag]: [{ id: "winner", scopeId: "s", slug: "vip", name: "VIP" }],
    });
    await expect(createTag(access, { name: "vip" })).rejects.toMatchObject({
      body: { code: CRM_ERROR_CODES.DUPLICATE_TAG.code },
    });
  });

  it("returns the winning assignment when two assignments race", async () => {
    const tag = { id: "t", scopeId: "s", slug: "vip", name: "VIP" };
    const access = racingAccess({
      [CRM_MODELS.tag]: [tag],
      [CRM_MODELS.contact]: [{ id: "c", scopeId: "s" }],
      [CRM_MODELS.contactTag]: [
        { id: "winner", contactId: "c", tagId: "t", createdAt: new Date() },
      ],
    });
    await expect(
      assignTag(access, { tagId: "t", entityType: "contact", entityId: "c" }),
    ).resolves.toMatchObject({ id: "winner", entityType: "contact", entityId: "c" });
  });

  it("turns an insert that hit a concurrently deleted record into 400 INVALID_REFERENCE", async () => {
    const rows: Record<string, Record<string, unknown>[]> = {
      [CRM_MODELS.tag]: [{ id: "t", scopeId: "s", slug: "vip", name: "VIP" }],
      [CRM_MODELS.contact]: [{ id: "c", scopeId: "s" }],
    };
    const access = racingAccess(rows, {
      error: new Error("FOREIGN KEY constraint failed"),
      // The contact is deleted between the in-transaction check and the insert.
      onInsert: () => {
        rows[CRM_MODELS.contact] = [];
      },
    });
    await expect(
      assignTag(access, { tagId: "t", entityType: "contact", entityId: "c" }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_REFERENCE.code } });
  });

  it("rethrows an assignment failure that no duplicate or delete explains", async () => {
    const failure = new Error("connection reset");
    const access = racingAccess(
      {
        [CRM_MODELS.tag]: [{ id: "t", scopeId: "s", slug: "vip", name: "VIP" }],
        [CRM_MODELS.contact]: [{ id: "c", scopeId: "s" }],
      },
      { error: failure },
    );
    await expect(
      assignTag(access, { tagId: "t", entityType: "contact", entityId: "c" }),
    ).rejects.toBe(failure);
  });

  it("rethrows database errors that are not duplicates", async () => {
    const access = racingAccess({});
    await expect(createTag(access, { name: "vip" })).rejects.toBe(uniqueViolation);
  });
});
