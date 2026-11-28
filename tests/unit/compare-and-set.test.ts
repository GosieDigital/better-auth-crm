import type { DBTransactionAdapter, Where } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { updateCrmRecordIf } from "../../src/core/compare-and-set";
import { CRM_ERROR_CODES } from "../../src/core/errors";

type Row = Record<string, unknown> & { id: string };

/**
 * A one-table fake adapter. `reselectById` imitates Better Auth 1.6's MySQL
 * adapter, which returns the row selected by id even when the conditional
 * update matched nothing.
 */
function fakeTrx(rows: Row[], { reselectById = false } = {}) {
  const matches = (row: Row, where: Where[]) =>
    where.every((w) => (row[w.field] ?? null) === (w.value ?? null));
  const trx = {
    async update({ where, update }: { where: Where[]; update: Record<string, unknown> }) {
      const row = rows.find((r) => matches(r, where));
      if (row) Object.assign(row, update);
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
