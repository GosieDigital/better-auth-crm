import type { DBTransactionAdapter, Where } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { updateCrmRecordIf, writeCrmRecordIf } from "../../src/core/compare-and-set";
import { CRM_ERROR_CODES } from "../../src/core/errors";

type Row = Record<string, unknown> & { id: string };

/**
 * A one-table fake adapter. `reselectById` imitates Better Auth 1.6's MySQL
 * adapter, which returns the row selected by id even when the conditional
 * update matched nothing.
 */
function fakeTrx(rows: Row[], { reselectById = false, changedRowsOnly = false } = {}) {
  const matches = (row: Row, where: Where[]) =>
    where.every((w) => (row[w.field] ?? null) === (w.value ?? null));
  const trx = {
    async update({ where, update }: { where: Where[]; update: Record<string, unknown> }) {
      const row = rows.find((r) => matches(r, where));
      // MySQL counts changed rows: a write of identical values reports none,
      // and Better Auth's MySQL adapter then returns null.
      const changes = row && Object.entries(update).some(([k, v]) => (row[k] ?? null) !== v);
      if (row) Object.assign(row, update);
      if (row && changedRowsOnly && !changes) return null;
      if (row || !reselectById) return row ?? null;
      const id = where.find((w) => w.field === "id")?.value;
      return rows.find((r) => r.id === id) ?? null;
    },
    async findOne({ where }: { where: Where[] }) {
      return rows.find((r) => matches(r, where)) ?? null;
    },
  };
  return trx as unknown as Pick<DBTransactionAdapter, "update" | "findOne">;
}

const byId: Where[] = [
  { field: "id", value: "c1" },
  { field: "scopeId", value: "s" },
];
const errors = {
  notFound: CRM_ERROR_CODES.CONTACT_NOT_FOUND,
  conflict: CRM_ERROR_CODES.STAGE_CONFLICT,
};

async function failure(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: { statusCode: number; body: { code: string } }) => ({
      statusCode: e.statusCode,
      code: e.body.code,
    }),
  );
}

describe.each([false, true])("updateCrmRecordIf (re-select by id: %s)", (reselectById) => {
  const contact = (stage: string | null): Row => ({
    id: "c1",
    scopeId: "s",
    lifecycleStage: stage,
    jobTitle: null,
  });

  it("writes when the guarded field still holds the expected value", async () => {
    const rows = [contact("trial")];
    const written = await updateCrmRecordIf(fakeTrx(rows, { reselectById }), {
      model: "crmContact",
      where: byId,
      update: { lifecycleStage: "churned", jobTitle: "CTO" },
      guard: { field: "lifecycleStage", expected: "trial" },
      ...errors,
    });
    expect(written).toMatchObject({ lifecycleStage: "churned", jobTitle: "CTO" });
  });

  it("writes nothing and conflicts when the guarded field changed", async () => {
    const rows = [contact("customer")];
    await expect(
      failure(
        updateCrmRecordIf(fakeTrx(rows, { reselectById }), {
          model: "crmContact",
          where: byId,
          update: { lifecycleStage: "churned", jobTitle: "CTO" },
          guard: { field: "lifecycleStage", expected: "trial" },
          ...errors,
        }),
      ),
    ).resolves.toEqual({ statusCode: 409, code: "STAGE_CONFLICT" });
    expect(rows[0]).toMatchObject({ lifecycleStage: "customer", jobTitle: null });
  });

  it("conflicts even when a competitor already wrote the same target stage", async () => {
    // Same stage, different other fields: this request's fields were not
    // written, so it must not report success (the MySQL re-select case).
    const rows = [{ ...contact("churned"), jobTitle: "CEO" }];
    await expect(
      failure(
        updateCrmRecordIf(fakeTrx(rows, { reselectById }), {
          model: "crmContact",
          where: byId,
          update: { lifecycleStage: "churned", jobTitle: "CTO" },
          guard: { field: "lifecycleStage", expected: "trial" },
          ...errors,
        }),
      ),
    ).resolves.toMatchObject({ statusCode: 409 });
  });

  it("guards a null expected value (a row that predates the lifecycle)", async () => {
    const rows = [contact(null)];
    const trx = fakeTrx(rows, { reselectById });
    const input = {
      model: "crmContact",
      where: byId,
      guard: { field: "lifecycleStage", expected: null },
      ...errors,
    };
    await expect(
      updateCrmRecordIf(trx, { ...input, update: { lifecycleStage: "churned" } }),
    ).resolves.toMatchObject({ lifecycleStage: "churned" });
    await expect(
      failure(updateCrmRecordIf(trx, { ...input, update: { lifecycleStage: "customer" } })),
    ).resolves.toMatchObject({ statusCode: 409 });
  });

  it("answers not-found when the record is gone, guarded or not", async () => {
    for (const guard of [{ field: "lifecycleStage", expected: "trial" }, undefined]) {
      await expect(
        failure(
          updateCrmRecordIf(fakeTrx([], { reselectById }), {
            model: "crmContact",
            where: byId,
            update: { lifecycleStage: "churned" },
            guard,
            ...errors,
          }),
        ),
      ).resolves.toEqual({ statusCode: 404, code: "CONTACT_NOT_FOUND" });
    }
  });

  it("is a plain update by id without a guard", async () => {
    const rows = [contact("customer")];
    await expect(
      updateCrmRecordIf(fakeTrx(rows, { reselectById }), {
        model: "crmContact",
        where: byId,
        update: { jobTitle: "CTO" },
        ...errors,
      }),
    ).resolves.toMatchObject({ lifecycleStage: "customer", jobTitle: "CTO" });
  });
});

/**
 * The version counter of versioned models (`crmContact` is one): the
 * paths of `writeCrmRecordIf` on a fake that behaves like Better Auth's
 * MySQL adapters (1.6 re-selects by id; MySQL reports identical writes as
 * no changed row).
 */
describe.each([
  { reselectById: false, changedRowsOnly: false },
  { reselectById: true, changedRowsOnly: false },
  { reselectById: false, changedRowsOnly: true },
  { reselectById: true, changedRowsOnly: true },
])("record versions ($reselectById re-select, $changedRowsOnly changed rows only)", (quirks) => {
  const contact = (version: number | null, extra: Partial<Row> = {}): Row => ({
    id: "c1",
    scopeId: "s",
    lifecycleStage: "trial",
    jobTitle: null,
    companyId: null,
    version,
    ...extra,
  });
  const write = (
    rows: Row[],
    input: Omit<Parameters<typeof writeCrmRecordIf>[1], "model" | "where">,
  ) => writeCrmRecordIf<Row>(fakeTrx(rows, quirks), { model: "crmContact", where: byId, ...input });

  it("increments the version in one write when the loaded version is current", async () => {
    const rows = [contact(3)];
    const result = await write(rows, { update: { jobTitle: "CTO" }, loaded: { version: 3 } });
    expect(result).toMatchObject({ ok: true, row: { jobTitle: "CTO", version: 4 } });
  });

  it("applies over a stale loaded version and increments the latest one (last write wins)", async () => {
    const rows = [contact(5)];
    const result = await write(rows, { update: { jobTitle: "CTO" }, loaded: { version: 3 } });
    expect(result).toMatchObject({ ok: true, row: { jobTitle: "CTO", version: 6 } });
  });

  it("counts a write of identical values over a stale version", async () => {
    const rows = [contact(5, { jobTitle: "CTO" })];
    const result = await write(rows, { update: { jobTitle: "CTO" }, loaded: { version: 3 } });
    expect(result).toMatchObject({ ok: true, row: { version: 6 } });
  });

  it("applies a guarded change over a stale version while the guard holds", async () => {
    const rows = [contact(5)];
    const result = await write(rows, {
      update: { lifecycleStage: "customer" },
      guard: { field: "lifecycleStage", expected: "trial" },
      loaded: { version: 3 },
    });
    expect(result).toMatchObject({ ok: true, row: { lifecycleStage: "customer", version: 6 } });
  });

  it("an expected version that moved writes nothing", async () => {
    const rows = [contact(5)];
    const result = await write(rows, {
      update: { jobTitle: "CTO" },
      expected: { version: 4, references: {} },
    });
    expect(result).toEqual({ ok: false, reason: "version" });
    expect(rows[0]).toMatchObject({ jobTitle: null, version: 5 });
  });

  it("an expected reference that was cleared writes nothing", async () => {
    const rows = [contact(5)];
    const result = await write(rows, {
      update: { jobTitle: "CTO" },
      expected: { version: 5, references: { companyId: "co1" } },
    });
    expect(result).toEqual({ ok: false, reason: "version" });
    expect(rows[0]).toMatchObject({ jobTitle: null, version: 5 });
  });

  it("a changed guard field is reported as such, even with an expected version", async () => {
    const rows = [contact(5, { lifecycleStage: "customer" })];
    const result = await write(rows, {
      update: { lifecycleStage: "churned" },
      guard: { field: "lifecycleStage", expected: "trial" },
      expected: { version: 4, references: {} },
    });
    expect(result).toEqual({ ok: false, reason: "guard" });
  });

  it("matches a legacy row's NULL version", async () => {
    const rows = [contact(null)];
    const result = await write(rows, {
      update: { jobTitle: "CTO" },
      expected: { version: null, references: { companyId: null } },
    });
    expect(result).toMatchObject({ ok: true, row: { jobTitle: "CTO", version: 1 } });
  });
});

describe("guarded writes to tables without a version", () => {
  it("refuse an update with no scalar field, which a content check could not confirm", async () => {
    const trx = fakeTrx([{ id: "w1", secret: "old", rotatedAt: null }], { reselectById: true });
    await expect(
      writeCrmRecordIf(trx, {
        model: "crmWebhook",
        where: [{ field: "id", value: "w1" }],
        update: { rotatedAt: new Date() },
        guard: { field: "secret", expected: "old" },
      }),
    ).rejects.toThrow("must set at least one scalar field");
  });

  it("detect a lost guard even when the adapter re-selects the row (Better Auth 1.6 MySQL)", async () => {
    const trx = fakeTrx([{ id: "w1", secret: "new" }], { reselectById: true });
    const result = await writeCrmRecordIf(trx, {
      model: "crmWebhook",
      where: [{ field: "id", value: "w1" }],
      update: { secret: "mine", rotatedAt: new Date() },
      guard: { field: "secret", expected: "old" },
    });
    expect(result).toMatchObject({ ok: false, reason: "guard" });
  });
});
