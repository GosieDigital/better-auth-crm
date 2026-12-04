import type { DBAdapter, DBTransactionAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { writeCrmRecordIf } from "../../src/core/compare-and-set";
import { betterAuthCapabilities } from "../helpers/better-auth-version";
import { getTestKinds, type TestKind } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * The record version counter (ADR 0037, core/compare-and-set.ts) on every
 * configured database and on the memory adapter: the conditional writes the
 * services use, called directly on the adapter.
 *
 * Concurrency is controlled, not timed: two transactions decide on the same
 * version, the first one writes and waits for a latch while the second one
 * runs. Whether the second write reaches the database before or after the
 * first commits (blocked on the row lock, serialized by SQLite, retried by
 * MongoDB, or interleaved by the memory adapter), the outcome asserted is
 * the same, so no ordering depends on timers.
 */

type Row = { id: string; name: string; version?: number | null; amount?: number | null };

async function world(kind: TestKind) {
  const { db } = await createCrmWorld(
    kind,
    crm({
      deals: true,
      lifecycle: { models: { deal: { stages: ["open", "won", "lost"] } } },
      authorize: () => true,
    }),
  );
  const create = (name: string) =>
    db.create<Record<string, unknown>, Row>({
      model: CRM_MODELS.deal,
      data: { scopeId: "default", name, pipeline: "default", stage: "open", status: "open" },
    });
  const read = async (id: string) =>
    (await db.findOne<Row>({ model: CRM_MODELS.deal, where: [{ field: "id", value: id }] })) as Row;
  const write = (
    trx: Pick<DBTransactionAdapter, "update" | "findOne">,
    id: string,
    input: Omit<Parameters<typeof writeCrmRecordIf>[1], "model" | "where">,
  ) =>
    writeCrmRecordIf<Row>(trx, {
      model: CRM_MODELS.deal,
      where: [
        { field: "id", value: id },
        { field: "scopeId", value: "default" },
      ],
      ...input,
    });
  return { db: db as DBAdapter, create, read, write };
}

/** A latch: `wait()` resolves once `open()` was called. */
function latch() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait: () => opened };
}

const noReferences = {};

/**
 * Better Auth's memory adapter (1.7+) runs each transaction on a private
 * snapshot and merges it back last-writer-wins at commit ("isolation is at
 * row/table granularity … not production concurrency control"): no
 * conditional write can exclude a concurrent transaction there. On 1.6 it
 * runs no transactions at all. The cross-transaction tests therefore run on
 * real databases only, and on SQLite only where Better Auth runs its
 * transactions (≥ 1.7; see `betterAuthCapabilities.autoTransactions`).
 */
const realTransactions = (kind: TestKind) =>
  kind !== "memory" && (kind !== "sqlite" || betterAuthCapabilities.autoTransactions);

describe.each(getTestKinds())("record version counter on %s", (kind) => {
  it("a new record starts at 0; each write increments the version by one", async () => {
    const t = await world(kind);
    const deal = await t.create("Renewal");
    expect(Number(deal.version)).toBe(0);
    for (const amount of [1, 2, 3]) {
      const result = await t.db.transaction((trx) =>
        t.write(trx, deal.id, { update: { amount }, loaded: deal }),
      );
      expect(result.ok).toBe(true);
    }
    expect(await t.read(deal.id)).toMatchObject({ amount: 3, version: 3 });
  });

  it("a write decided on a stale version still applies and increments the latest version (no expected version)", async () => {
    const t = await world(kind);
    const deal = await t.create("Renewal");
    await t.db.transaction((trx) => t.write(trx, deal.id, { update: { amount: 1 }, loaded: deal }));
    // `deal` is stale (version 0); last write wins.
    const result = await t.db.transaction((trx) =>
      t.write(trx, deal.id, { update: { name: "Renamed" }, loaded: deal }),
    );
    expect(result).toMatchObject({ ok: true, row: { name: "Renamed", amount: 1 } });
    expect(await t.read(deal.id)).toMatchObject({ name: "Renamed", amount: 1, version: 2 });
  });

  it("an expected version that is no longer current writes nothing", async () => {
    const t = await world(kind);
    const deal = await t.create("Renewal");
    await t.db.transaction((trx) => t.write(trx, deal.id, { update: { amount: 1 }, loaded: deal }));
    const stale = await t.db.transaction((trx) =>
      t.write(trx, deal.id, {
        update: { name: "Stale" },
        expected: { version: 0, references: noReferences },
      }),
    );
    expect(stale).toEqual({ ok: false, reason: "version" });
    expect(await t.read(deal.id)).toMatchObject({ name: "Renewal", version: 1 });
    const current = await t.db.transaction((trx) =>
      t.write(trx, deal.id, {
        update: { name: "Current" },
        expected: { version: 1, references: noReferences },
      }),
    );
    expect(current).toMatchObject({ ok: true, row: { name: "Current", version: 2 } });
  });

  it("an identical write of the same values still counts (MySQL reports it as no row changed)", async () => {
    const t = await world(kind);
    const deal = await t.create("Renewal");
    const first = await t.db.transaction((trx) =>
      t.write(trx, deal.id, { update: { name: "Renewal" }, loaded: deal }),
    );
    expect(first).toMatchObject({ ok: true, row: { version: 1 } });
    // Stale `loaded`, identical values: the slow path.
    const second = await t.db.transaction((trx) =>
      t.write(trx, deal.id, { update: { name: "Renewal" }, loaded: deal }),
    );
    expect(second).toMatchObject({ ok: true, row: { version: 2 } });
  });

  it("guards and references: a changed field is a guard conflict, a cleared reference a version conflict", async () => {
    const t = await world(kind);
    const deal = await t.create("Renewal");
    const guard = await t.db.transaction((trx) =>
      t.write(trx, deal.id, {
        update: { stage: "won" },
        guard: { field: "stage", expected: "lost" },
        loaded: deal,
      }),
    );
    expect(guard).toEqual({ ok: false, reason: "guard" });
    const reference = await t.db.transaction((trx) =>
      t.write(trx, deal.id, {
        update: { amount: 1 },
        expected: { version: 0, references: { ownerUserId: "someone" } },
      }),
    );
    expect(reference).toEqual({ ok: false, reason: "version" });
    const missing = await t.db.transaction((trx) =>
      t.write(trx, "missing-id", { update: { amount: 1 }, loaded: deal }),
    );
    expect(missing).toEqual({ ok: false, reason: "missing" });
    expect(await t.read(deal.id)).toMatchObject({ stage: "open", version: 0 });
  });

  it("a record written before 0.1.4 (version NULL) is matched and becomes version 1", async () => {
    const t = await world(kind);
    const deal = await t.create("Legacy");
    await t.db.update({
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: deal.id }],
      update: { version: null },
    });
    const legacy = await t.read(deal.id);
    expect(legacy.version ?? null).toBeNull();
    const guarded = await t.db.transaction((trx) =>
      t.write(trx, deal.id, {
        update: { amount: 7 },
        expected: { version: null, references: noReferences },
      }),
    );
    expect(guarded).toMatchObject({ ok: true, row: { amount: 7, version: 1 } });
    await t.db.update({
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: deal.id }],
      update: { version: null },
    });
    const unguarded = await t.db.transaction((trx) =>
      t.write(trx, deal.id, { update: { amount: 8 }, loaded: legacy }),
    );
    expect(unguarded).toMatchObject({ ok: true, row: { amount: 8, version: 1 } });
  });

  it.runIf(realTransactions(kind))(
    "of two transactions that expect the same version, exactly one writes",
    async () => {
      const t = await world(kind);
      const deal = await t.create("Renewal");
      const firstWrote = latch();
      const release = latch();
      const first = t.db.transaction(async (trx) => {
        const result = await t.write(trx, deal.id, {
          update: { name: "First" },
          expected: { version: 0, references: noReferences },
        });
        firstWrote.open();
        await release.wait();
        return result;
      });
      await firstWrote.wait();
      const second = t.db
        .transaction((trx) =>
          t.write(trx, deal.id, {
            update: { name: "Second" },
            expected: { version: 0, references: noReferences },
          }),
        )
        .catch((error: unknown) => ({ ok: false as const, error }));
      release.open();
      const [a, b] = await Promise.all([first, second]);
      expect(a).toMatchObject({ ok: true, row: { name: "First", version: 1 } });
      expect(b.ok).toBe(false);
      expect(await t.read(deal.id)).toMatchObject({ name: "First", version: 1 });
    },
  );

  it.runIf(realTransactions(kind))(
    "concurrent writes without an expected version all apply and each increments the version",
    async () => {
      const t = await world(kind);
      const deal = await t.create("Renewal");
      const writes = 5;
      const results = await Promise.all(
        Array.from({ length: writes }, (_, i) =>
          t.db.transaction((trx) =>
            t.write(trx, deal.id, { update: { amount: i + 1 }, loaded: deal }),
          ),
        ),
      );
      expect(results.every((result) => result.ok)).toBe(true);
      const versions = results.map((result) => (result.ok ? Number(result.row.version) : -1));
      expect([...versions].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5]);
      expect((await t.read(deal.id)).version).toBe(writes);
    },
  );

  it("without transactions, concurrent writes without an expected version all apply and move the version", async () => {
    // Better Auth passes the adapter itself as `trx` when it runs no
    // transaction (D1, Better Auth 1.6 defaults): no statement holds a row
    // lock, so other writes interleave between the write and its increment.
    const t = await world(kind);
    const deal = await t.create("Renewal");
    const writes = 5;
    const results = await Promise.all(
      Array.from({ length: writes }, (_, i) =>
        t.write(t.db, deal.id, { update: { amount: i + 1 }, loaded: deal }),
      ),
    );
    expect(results.map((result) => result.ok)).toEqual(Array(writes).fill(true));
    const stored = await t.read(deal.id);
    expect(Number(stored.amount)).toBeGreaterThanOrEqual(1);
    expect(Number(stored.amount)).toBeLessThanOrEqual(writes);
    // Every write moved the version past what a guarded writer saw before it.
    expect(Number(stored.version)).toBeGreaterThanOrEqual(1);
    expect(
      await t.write(t.db, deal.id, {
        update: { amount: 99 },
        expected: { version: 0, references: noReferences },
      }),
    ).toEqual({ ok: false, reason: "version" });
  });
});
