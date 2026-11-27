import type { DBAdapter, Where } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import { CRM_ERROR_CODES } from "../../src";
import {
  crmListWhere,
  decodeCrmCursor,
  encodeCrmCursor,
  findCrmPage,
} from "../../src/core/listing";
import { CRM_PAGINATION, paginationSchema } from "../../src/validation/primitives";

describe("paginationSchema", () => {
  it("accepts numbers and decimal strings within bounds", () => {
    expect(paginationSchema.parse({})).toEqual({});
    expect(paginationSchema.parse({ limit: 1 })).toEqual({ limit: 1 });
    expect(paginationSchema.parse({ limit: "100" })).toEqual({ limit: 100 });
    expect(paginationSchema.parse({ cursor: "abc" })).toEqual({ cursor: "abc" });
  });

  it.each([
    0,
    -1,
    1.5,
    CRM_PAGINATION.maxLimit + 1,
    "0",
    "101",
    "1e2",
    " 5",
    "",
    "ten",
    null,
    true,
  ])("rejects limit %j", (limit) => {
    expect(paginationSchema.safeParse({ limit }).success).toBe(false);
  });

  it("rejects empty and oversized cursors", () => {
    expect(paginationSchema.safeParse({ cursor: "" }).success).toBe(false);
    const long = "a".repeat(CRM_PAGINATION.maxCursorLength + 1);
    expect(paginationSchema.safeParse({ cursor: long }).success).toBe(false);
  });

  it("strips unknown keys so raw client objects never reach the adapter", () => {
    expect(paginationSchema.parse({ limit: 5, where: [{ field: "id" }] })).toEqual({ limit: 5 });
  });
});

describe("cursor encoding", () => {
  it("round-trips offsets and is URL-safe", () => {
    for (const offset of [0, 1, 25, 999_999_999]) {
      const cursor = encodeCrmCursor(offset);
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeCrmCursor(cursor)).toBe(offset);
    }
  });

  it.each(["", "abc", "%%%", btoa("o:-1"), btoa("o:1.5"), btoa("o:1234567890"), btoa('{"o":1}')])(
    "rejects cursor %j with INVALID_CURSOR",
    (cursor) => {
      expect(() => decodeCrmCursor(cursor)).toThrow(
        expect.objectContaining({
          status: "BAD_REQUEST",
          body: expect.objectContaining({ code: CRM_ERROR_CODES.INVALID_CURSOR.code }),
        }),
      );
    },
  );
});

describe("crmListWhere", () => {
  const scope: Where[] = [{ field: "companyId", value: "acc1" }];

  it("AND-s scope and defined filters, scope first", () => {
    expect(crmListWhere(scope, { stage: "won", status: undefined, archived: false })).toEqual([
      { field: "companyId", value: "acc1", connector: "AND" },
      { field: "stage", value: "won", operator: "eq", connector: "AND" },
      { field: "archived", value: false, operator: "eq", connector: "AND" },
    ]);
  });

  it("cannot widen the scope with an OR clause", () => {
    expect(() => crmListWhere([...scope, { field: "x", value: "y", connector: "OR" }])).toThrow();
  });
});

describe("findCrmPage", () => {
  // A `findMany` stub; the adapter's method is generic, the stub is not.
  function adapterReturning(rows: unknown[]) {
    const findMany = vi.fn(async () => rows);
    return { findMany } as unknown as Pick<DBAdapter, "findMany"> & { findMany: typeof findMany };
  }
  const query = {
    model: "crmDeal",
    where: [],
    sortBy: { field: "createdAt", direction: "asc" },
  } as const;

  it("fetches one extra row and emits a cursor only when more rows exist", async () => {
    const adapter = adapterReturning([1, 2, 3]);
    const page = await findCrmPage(adapter, { ...query, where: [...query.where], limit: 2 });
    expect(page.items).toEqual([1, 2]);
    expect(decodeCrmCursor(page.nextCursor ?? "")).toBe(2);
    expect(adapter.findMany).toHaveBeenCalledWith(expect.objectContaining({ limit: 3, offset: 0 }));

    const last = await findCrmPage(adapterReturning([3]), {
      ...query,
      where: [],
      limit: 2,
      cursor: page.nextCursor ?? undefined,
    });
    expect(last).toEqual({ items: [3], nextCursor: null });
  });

  it("uses the default limit", async () => {
    const adapter = adapterReturning([]);
    await findCrmPage(adapter, { ...query, where: [] });
    expect(adapter.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ limit: CRM_PAGINATION.defaultLimit + 1 }),
    );
  });

  it.each([0, CRM_PAGINATION.maxLimit + 1, 2.5])(
    "refuses limit %j even if validation was skipped",
    async (limit) => {
      await expect(
        findCrmPage(adapterReturning([]), { ...query, where: [], limit }),
      ).rejects.toBeInstanceOf(RangeError);
    },
  );
});
