import { crm } from "../../src";
import type { TestKind } from "./test-instance";
import { createCrmWorld } from "./world";

const probes = new Map<TestKind, Promise<boolean>>();

/**
 * Whether the database of `kind` runs `adapter.transaction()` in a real
 * transaction (cached per kind). Better Auth ≥ 1.7 test instances do; 1.6
 * ones do not (a raw SQLite database or Kysely instance without
 * `transaction: true`), and `crm()` then refuses the default transactional
 * outbox. Suites use `"best-effort"` there, and skip only the tests that
 * need atomic semantics.
 */
export function runsTransactions(kind: TestKind): Promise<boolean> {
  let probe = probes.get(kind);
  if (!probe) {
    probe = createCrmWorld<unknown>(kind, crm({ authorize: () => true })).then((world) =>
      world.db.transaction(async (trx) => (trx as unknown) !== world.db),
    );
    probes.set(kind, probe);
  }
  return probe;
}

/** The outbox mode a suite can run on `kind`: the default where possible. */
export async function outboxFor(kind: TestKind): Promise<"transactional" | "best-effort"> {
  return (await runsTransactions(kind)) ? "transactional" : "best-effort";
}
