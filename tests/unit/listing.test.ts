import type { DBAdapter, Where } from "better-auth/types";
import { describe, expect, it, vi } from "vitest";
import { CRM_ERROR_CODES } from "../../src";
import {
  type CrmSortBy,
  crmListWhere,
  decodeCrmCursor,
  encodeCrmCursor,
  findCrmPage,
  paginateCrmItems,
  sortCrmItems,
} from "../../src/core/listing";
import { crmTagSlug } from "../../src/modules/tags/validation";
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
  const byDate: CrmSortBy = { field: "createdAt", direction: "desc" };
  const bySlug: CrmSortBy = { field: "slug", direction: "asc", type: "string" };
  const at = new Date("2026-01-02T03:04:05.678Z");

  it("round-trips positions and is URL-safe", () => {
    for (const [sortBy, position] of [
      [byDate, { value: at }],
      [byDate, { value: at, id: "aB3_-x" }],
      [byDate, { value: at, id: 42 }],
      [bySlug, { value: "ångström-ﷺ-😀", id: "id1" }],
    ] as const) {
      const cursor = encodeCrmCursor(sortBy, position);
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeCrmCursor(cursor, sortBy)).toEqual(position);
    }
  });

  it("fits the longest possible tag slug within the cursor length bound", () => {
    const slug = crmTagSlug("\u{FDFA}".repeat(64));
    const cursor = encodeCrmCursor(bySlug, { value: slug, id: "x".repeat(64) });
    expect(paginationSchema.safeParse({ cursor }).success).toBe(true);
  });

  const json = (payload: unknown) =>
    btoa(JSON.stringify(payload)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const valid = { s: "createdAt", d: "desc", t: "date", v: at.toISOString() };

  it.each([
    ["empty", ""],
    ["not base64url", "%%%"],
    ["not JSON", "abc"],
    ["an offset cursor of the previous format", btoa("o:2")],
    ["a JSON array", json([1])],
    ["another sort field", json({ ...valid, s: "occurredAt" })],
    ["another direction", json({ ...valid, d: "asc" })],
    ["another value type", json({ ...valid, t: "string" })],
    ["an unparseable date", json({ ...valid, v: "2026-13-45T00:00:00.000Z" })],
    ["a non-canonical date", json({ ...valid, v: "2026-01-02" })],
    ["a non-string value", json({ ...valid, v: 5 })],
    ["an empty id", json({ ...valid, i: "" })],
    ["an object id", json({ ...valid, i: { $gt: "" } })],
    ["a fractional id", json({ ...valid, i: 1.5 })],
    ["an unknown key", json({ ...valid, o: 3 })],
  ])("rejects %s with INVALID_CURSOR", (_, cursor) => {
    expect(() => decodeCrmCursor(cursor, byDate)).toThrow(
      expect.objectContaining({
        status: "BAD_REQUEST",
        body: expect.objectContaining({ code: CRM_ERROR_CODES.INVALID_CURSOR.code }),
      }),
    );
  });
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

type Row = { id: string | number; at: Date; group: string };

/** Deterministic pseudo-random numbers, so failures reproduce. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/**
 * A SQL-like adapter: AND-ed `eq`/`gt`/`lt` clauses, `ORDER BY` one field,
 * and — like PostgreSQL — rows with equal sort values in a different,
 * arbitrary order on every query. Ids compare in code-unit order, as SQL
 * compares them with the same collation it sorts them with.
 */
function sqlLikeAdapter(rows: readonly Row[], seed = 1) {
  const next = random(seed);
  const compare = (a: unknown, b: unknown) => {
    const x = a instanceof Date ? a.getTime() : a;
    const y = b instanceof Date ? b.getTime() : b;
    return (x as number) < (y as number) ? -1 : (x as number) > (y as number) ? 1 : 0;
  };
  const findMany = vi.fn(
    async (query: {
      where?: Where[];
      sortBy?: { field: string; direction: "asc" | "desc" };
      limit: number;
      offset?: number;
    }) => {
      const matching = rows.filter((row) =>
        (query.where ?? []).every((clause) => {
          expect(clause.connector ?? "AND").toBe("AND");
          const order = compare((row as Record<string, unknown>)[clause.field], clause.value);
          if (clause.operator === "gt") return order > 0;
          if (clause.operator === "lt") return order < 0;
          if (clause.operator === undefined || clause.operator === "eq") return order === 0;
          throw new Error(`unexpected operator ${clause.operator}`);
        }),
      );
      // Shuffle, then a stable sort by the one sort field: ties stay shuffled.
      const shuffled = matching
        .map((row) => ({ row, key: next() }))
        .sort((a, b) => a.key - b.key)
        .map(({ row }) => row);
      const { sortBy } = query;
      if (sortBy) {
        const sign = sortBy.direction === "asc" ? 1 : -1;
        shuffled.sort(
          (a, b) =>
            sign *
            compare(
              (a as Record<string, unknown>)[sortBy.field],
              (b as Record<string, unknown>)[sortBy.field],
            ),
        );
      }
      expect(query.offset).toBeUndefined();
      return shuffled.slice(0, query.limit);
    },
  );
  return { id: "sql-like", findMany } as unknown as Pick<DBAdapter, "id" | "findMany"> & {
    findMany: typeof findMany;
  };
}

/** Rows in groups of equal `at` (sizes from the PRNG), with mixed-case string ids or numeric ids. */
function dataset(seed: number, numericIds: boolean): Row[] {
  const next = random(seed);
  const rows: Row[] = [];
  let group = 0;
  while (rows.length < 40) {
    const size = 1 + Math.floor(next() * (next() < 0.3 ? 15 : 3));
    for (let index = 0; index < size && rows.length < 40; index++) {
      const id = numericIds
        ? Math.floor(next() * 1_000_000)
        : Math.floor(next() * 2 ** 40)
            .toString(36)
            .replace(/[a-m]/g, (char) => char.toUpperCase());
      rows.push({ id, at: new Date(Date.UTC(2026, 0, 1) + group * 1000), group: `g${group}` });
    }
    group++;
  }
  return rows;
}

async function walk(
  adapter: Pick<DBAdapter, "id" | "findMany">,
  sortBy: CrmSortBy,
  limit: number,
  where: Where[] = [],
) {
  const all: Row[] = [];
  let cursor: string | undefined;
  for (let request = 0; request < 100; request++) {
    const page = await findCrmPage<Row>(adapter, { model: "m", where, sortBy, limit, cursor });
    all.push(...page.items);
    if (page.nextCursor === null) return all;
    expect(page.items).toHaveLength(limit);
    cursor = page.nextCursor;
  }
  throw new Error("did not terminate");
}

describe("findCrmPage", () => {
  const query: { model: string; where: Where[]; sortBy: CrmSortBy } = {
    model: "crmDeal",
    where: [],
    sortBy: { field: "createdAt", direction: "asc" },
  };

  it.each([
    [1, false],
    [2, false],
    [3, true],
    [4, true],
  ])(
    "returns every row exactly once in (value, id) order although ties come back shuffled (dataset %i, numeric ids: %s)",
    async (seed, numericIds) => {
      const rows = dataset(seed, numericIds);
      for (const direction of ["asc", "desc"] as const) {
        const sortBy: CrmSortBy = { field: "at", direction };
        for (const limit of [1, 2, 3, 5, 7, 10, 40, 100]) {
          const all = await walk(sqlLikeAdapter(rows, seed * limit), sortBy, limit);
          const ids = all.map((row) => row.id);
          expect(new Set(ids).size, `duplicates (limit ${limit}, ${direction})`).toBe(rows.length);
          expect(ids).toEqual(sortCrmItems(rows, sortBy).map((row) => row.id));
        }
      }
    },
  );

  it("keeps the caller's clauses in every query", async () => {
    const rows = dataset(5, false);
    const adapter = sqlLikeAdapter(rows);
    const where: Where[] = [{ field: "group", operator: "eq", value: "g1", connector: "AND" }];
    const all = await walk(adapter, { field: "at", direction: "desc" }, 2, where);
    expect(all.map((row) => row.id).sort()).toEqual(
      rows
        .filter((row) => row.group === "g1")
        .map((row) => row.id)
        .sort(),
    );
    for (const [call] of adapter.findMany.mock.calls) expect(call.where?.[0]).toEqual(where[0]);
  });

  it("needs one query per page while sort values are unique", async () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({
      id: `r${index}`,
      at: new Date(Date.UTC(2026, 0, 1) + index),
      group: "g",
    }));
    const adapter = sqlLikeAdapter(rows);
    expect(await walk(adapter, { field: "at", direction: "desc" }, 3)).toHaveLength(10);
    expect(adapter.findMany).toHaveBeenCalledTimes(4);
  });

  it("continues after the cursor's row even if that row was deleted", async () => {
    const rows = dataset(6, false);
    const sortBy: CrmSortBy = { field: "at", direction: "asc" };
    const ordered = sortCrmItems(rows, sortBy);
    const first = await findCrmPage<Row>(sqlLikeAdapter(rows), { ...query, sortBy, limit: 5 });
    const remaining = rows.filter((row) => row.id !== ordered[4]?.id);
    const second = await findCrmPage<Row>(sqlLikeAdapter(remaining), {
      ...query,
      sortBy,
      limit: 5,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.items.map((row) => row.id)).toEqual(ordered.slice(5, 10).map((row) => row.id));
  });

  it("reads the memory adapter's rows at once and pages them in JavaScript", async () => {
    const rows = dataset(7, false);
    const findMany = vi.fn(async () => rows);
    const adapter = { id: "memory", findMany } as unknown as Pick<DBAdapter, "id" | "findMany">;
    const sortBy: CrmSortBy = { field: "at", direction: "desc" };
    const all = await walk(adapter, sortBy, 7);
    expect(all.map((row) => row.id)).toEqual(sortCrmItems(rows, sortBy).map((row) => row.id));
    expect(findMany).toHaveBeenCalledWith({
      model: "m",
      where: [],
      limit: Number.MAX_SAFE_INTEGER,
    });
  });

  it("uses the default limit", async () => {
    const adapter = sqlLikeAdapter([]);
    await findCrmPage(adapter, { ...query, where: [] });
    expect(adapter.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ limit: CRM_PAGINATION.defaultLimit + 2 }),
    );
  });

  it("rejects a cursor of another sort order before reading", async () => {
    const adapter = sqlLikeAdapter(dataset(8, false));
    const page = await findCrmPage<Row>(adapter, {
      ...query,
      sortBy: { field: "at", direction: "asc" },
      limit: 2,
    });
    adapter.findMany.mockClear();
    await expect(
      findCrmPage(adapter, {
        ...query,
        sortBy: { field: "at", direction: "desc" },
        cursor: page.nextCursor ?? "",
      }),
    ).rejects.toMatchObject({ body: { code: CRM_ERROR_CODES.INVALID_CURSOR.code } });
    expect(adapter.findMany).not.toHaveBeenCalled();
  });

  it.each([0, CRM_PAGINATION.maxLimit + 1, 2.5])(
    "refuses limit %j even if validation was skipped",
    async (limit) => {
      await expect(
        findCrmPage(sqlLikeAdapter([]), { ...query, where: [], limit }),
      ).rejects.toBeInstanceOf(RangeError);
    },
  );
});

describe("paginateCrmItems", () => {
  it("pages a materialized list with the same cursors", () => {
    const rows = dataset(9, false);
    const sortBy: CrmSortBy = { field: "at", direction: "desc" };
    const ordered = sortCrmItems(rows, sortBy);
    const seen: Row[] = [];
    let cursor: string | undefined;
    // Bounded: a broken cursor must fail the test, not loop forever.
    for (let request = 0; request <= rows.length; request++) {
      const page = paginateCrmItems(ordered, { sortBy, limit: 3, cursor });
      seen.push(...page.items);
      cursor = page.nextCursor ?? undefined;
      if (cursor === undefined) break;
    }
    expect(cursor).toBeUndefined();
    expect(seen).toEqual(ordered);
  });
});
