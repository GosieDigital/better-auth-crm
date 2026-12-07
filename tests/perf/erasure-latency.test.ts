import { appendFileSync } from "node:fs";
import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { encodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Erasure latency (IMP-04, TGAP-28; 30 §3.4): how the cost of erasing a
 * contact grows with the scope's retained outbox. Opt-in, because it seeds
 * large outboxes: `CRM_PERF=1 pnpm exec vitest run tests/perf`, with
 * `CRM_PERF_ROWS=1000,10000` (default) and `CRM_TEST_ADAPTERS` as for the
 * suite. Results are printed as `[erasure-latency] {json}` lines and, with
 * `CRM_PERF_OUT=<file>`, appended there as JSON lines.
 *
 * Measured through the server-only `crmEraseContact`:
 * - `delete`: the contact exists (the `crmDeleteContact` path: discovery
 *   scan, in-transaction re-scan, redaction, final pass in best-effort);
 * - `recovery`: the contact is gone (discovery scan, redaction, lookup of
 *   `contact.deleted`).
 *
 * The retained rows are `contact.updated` events of other contacts, so every
 * row is read and decoded (the worst case for the structural match). Each
 * erased contact has `TARGET_ROWS` events of its own. This is a measurement,
 * not a performance assertion: the only checks are that the erasure ran.
 */

const enabled = process.env.CRM_PERF === "1";
const SIZES = (process.env.CRM_PERF_ROWS ?? "1000,10000")
  .split(",")
  .map((value) => Number.parseInt(value.trim(), 10))
  .filter((value) => Number.isFinite(value) && value >= 0);
const TARGET_ROWS = 20;
const RUNS = 3;
const BATCH = 200;

const typed = () => betterAuth({ plugins: [crm({ webhooks: true })] });
type Auth = ReturnType<typeof typed>;
type Mode = "transactional" | "best-effort";
type Kind = Parameters<typeof createCrmWorld>[0];

interface EraseApi {
  crmEraseContact: (input: {
    body: { contactId: string };
  }) => Promise<{ contactDeleted: boolean; eventsErased: number }>;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
};

async function world(kind: Kind, mode: Mode) {
  const w = await createCrmWorld<Auth>(
    kind,
    crm({
      authorize: () => true,
      webhooks: { outbox: mode, transport: async () => ({ status: 200 }) },
    } as never),
  );
  let n = 0;
  const nextEventId = () => {
    n += 1;
    return `evt_perf_${n}`;
  };
  const event = (contactId: string) => ({
    scopeId: "default",
    eventId: nextEventId(),
    event: "contact.updated",
    payload: encodeOutboxPayload({
      contact: { id: contactId, firstName: "Perf", email: `${contactId}@example.com` },
      changes: ["email"],
    }),
    status: "processed",
    attempts: 0,
    availableAt: new Date(),
    lockToken: null,
    lastError: null,
    createdAt: new Date(Date.now() - 60 * 60_000),
    updatedAt: new Date(),
  });
  const seed = async (rows: number, contactId: (i: number) => string) => {
    for (let start = 0; start < rows; start += BATCH) {
      await Promise.all(
        Array.from({ length: Math.min(BATCH, rows - start) }, (_, j) =>
          w.db.create({ model: CRM_MODELS.outbox, data: event(contactId(start + j)) }),
        ),
      );
    }
  };
  const contact = async () => {
    const row = await w.db.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.contact,
      data: { scopeId: "default", firstName: "Perf", email: null, version: 0 },
    });
    await seed(TARGET_ROWS, () => row.id);
    return row.id;
  };
  const erase = (contactId: string) =>
    (w.auth.api as unknown as EraseApi).crmEraseContact({ body: { contactId } });
  return { db: w.db, seed, contact, erase };
}

describe.skipIf(!enabled).each(getTestKinds())("erasure latency on %s", (kind) => {
  for (const mode of ["best-effort", "transactional"] as const) {
    for (const rows of SIZES) {
      it(`${mode}, ${rows} retained rows`, { timeout: 600_000 }, async (ctx) => {
        const t = await world(kind, mode);
        if (
          mode === "transactional" &&
          !(await t.db.transaction(async (trx) => (trx as unknown) !== t.db))
        ) {
          return ctx.skip();
        }
        await t.seed(rows, (i) => `other_${i}`);
        const timings = { delete: [] as number[], recovery: [] as number[] };
        for (let run = 0; run < RUNS; run += 1) {
          const id = await t.contact();
          let started = performance.now();
          const deleted = await t.erase(id);
          timings.delete.push(performance.now() - started);
          expect(deleted).toMatchObject({ contactDeleted: true, eventsErased: TARGET_ROWS });
          started = performance.now();
          const recovered = await t.erase(id);
          timings.recovery.push(performance.now() - started);
          expect(recovered).toMatchObject({ contactDeleted: false, eventsErased: TARGET_ROWS });
        }
        const result = {
          adapter: kind,
          mode,
          retainedRows: rows,
          targetRows: TARGET_ROWS,
          runs: RUNS,
          deleteMsMedian: Math.round(median(timings.delete)),
          recoveryMsMedian: Math.round(median(timings.recovery)),
          deleteMs: timings.delete.map(Math.round),
          recoveryMs: timings.recovery.map(Math.round),
        };
        const line = `[erasure-latency] ${JSON.stringify(result)}`;
        console.log(line);
        if (process.env.CRM_PERF_OUT) {
          appendFileSync(process.env.CRM_PERF_OUT, `${JSON.stringify(result)}\n`);
        }
      });
    }
  }
});
