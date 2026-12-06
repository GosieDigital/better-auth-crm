import { appendFileSync } from "node:fs";
import { betterAuth } from "better-auth";
import type { DBAdapter } from "better-auth/types";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { encodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Where the erasure time goes (IMP-04-A, RR-20): the number and duration of
 * the outbox reads and of the writes, split into "outside the delete
 * transaction" and "inside it", plus the wall time of the transaction.
 * Opt-in like `erasure-latency.test.ts`:
 * `CRM_PERF=1 CRM_TEST_ADAPTERS=<db> pnpm exec vitest run tests/perf/erasure-phases -t <db>`.
 * Results are printed as `[erasure-phases] {json}` lines and, with
 * `CRM_PERF_OUT=<file>`, appended there. A measurement, not an assertion.
 *
 * The plugin's own adapter (`$context.adapter`) is wrapped, and so is every
 * transaction adapter it hands out.
 */

const enabled = process.env.CRM_PERF === "1";
const SIZES = (process.env.CRM_PERF_ROWS ?? "1000,10000")
  .split(",")
  .map((value) => Number.parseInt(value.trim(), 10))
  .filter((value) => Number.isFinite(value) && value >= 0);
const TARGET_ROWS = 20;
const BATCH = 200;

const typed = () => betterAuth({ plugins: [crm({ webhooks: true })] });
type Auth = ReturnType<typeof typed>;

interface Counter {
  outboxReads: number;
  outboxReadMs: number;
  writes: number;
  writeMs: number;
}
const counter = (): Counter => ({ outboxReads: 0, outboxReadMs: 0, writes: 0, writeMs: 0 });

function instrument(adapter: DBAdapter) {
  const outside = counter();
  const inside = counter();
  const transaction = { count: 0, ms: 0 };
  const wrap = (target: DBAdapter, into: Counter) => {
    const findMany = target.findMany.bind(target);
    const updateMany = target.updateMany.bind(target);
    target.findMany = (async (query: Parameters<DBAdapter["findMany"]>[0]) => {
      const started = performance.now();
      try {
        return await findMany(query as never);
      } finally {
        if (query.model === CRM_MODELS.outbox) {
          into.outboxReads += 1;
          into.outboxReadMs += performance.now() - started;
        }
      }
    }) as DBAdapter["findMany"];
    target.updateMany = (async (query: Parameters<DBAdapter["updateMany"]>[0]) => {
      const started = performance.now();
      try {
        return await updateMany(query);
      } finally {
        into.writes += 1;
        into.writeMs += performance.now() - started;
      }
    }) as DBAdapter["updateMany"];
  };
  wrap(adapter, outside);
  const run = adapter.transaction.bind(adapter);
  adapter.transaction = (async (callback: (trx: DBAdapter) => Promise<unknown>) => {
    const started = performance.now();
    try {
      return await run(async (trx) => {
        if ((trx as unknown) !== adapter) wrap(trx as DBAdapter, inside);
        return callback(trx as DBAdapter);
      });
    } finally {
      transaction.count += 1;
      transaction.ms += performance.now() - started;
    }
  }) as DBAdapter["transaction"];
  return { outside, inside, transaction };
}

describe.skipIf(!enabled).each(getTestKinds())("erasure phases on %s", (kind) => {
  for (const mode of ["best-effort", "transactional"] as const) {
    for (const rows of SIZES) {
      it(`${mode}, ${rows} retained rows`, { timeout: 600_000 }, async (ctx) => {
        const w = await createCrmWorld<Auth>(
          kind,
          crm({
            authorize: () => true,
            webhooks: { outbox: mode, transport: async () => ({ status: 200 }) },
          } as never),
        );
        if (
          mode === "transactional" &&
          !(await w.db.transaction(async (trx) => (trx as unknown) !== w.db))
        ) {
          return ctx.skip();
        }
        let n = 0;
        const event = (contactId: string) => {
          n += 1;
          return {
            scopeId: "default",
            eventId: `evt_phase_${n}`,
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
          };
        };
        for (let start = 0; start < rows; start += BATCH) {
          await Promise.all(
            Array.from({ length: Math.min(BATCH, rows - start) }, (_, j) =>
              w.db.create({ model: CRM_MODELS.outbox, data: event(`other_${start + j}`) }),
            ),
          );
        }
        const contact = await w.db.create<Record<string, unknown>, { id: string }>({
          model: CRM_MODELS.contact,
          data: { scopeId: "default", firstName: "Perf", email: null, version: 0 },
        });
        for (let i = 0; i < TARGET_ROWS; i += 1) {
          await w.db.create({ model: CRM_MODELS.outbox, data: event(contact.id) });
        }
        const context = await (w.auth as unknown as { $context: Promise<{ adapter: DBAdapter }> })
          .$context;
        const stats = instrument(context.adapter);
        const started = performance.now();
        const result = await (
          w.auth.api as unknown as {
            crmEraseContact: (input: { body: { contactId: string } }) => Promise<unknown>;
          }
        ).crmEraseContact({ body: { contactId: contact.id } });
        const totalMs = performance.now() - started;
        expect(result).toMatchObject({ contactDeleted: true, eventsErased: TARGET_ROWS });
        const round = (counted: Counter) => ({
          ...counted,
          outboxReadMs: Math.round(counted.outboxReadMs),
          writeMs: Math.round(counted.writeMs),
        });
        const line = {
          adapter: kind,
          mode,
          retainedRows: rows,
          targetRows: TARGET_ROWS,
          totalMs: Math.round(totalMs),
          outsideTransaction: round(stats.outside),
          insideTransaction: round(stats.inside),
          transactions: stats.transaction.count,
          transactionMs: Math.round(stats.transaction.ms),
        };
        console.log(`[erasure-phases] ${JSON.stringify(line)}`);
        if (process.env.CRM_PERF_OUT) {
          appendFileSync(process.env.CRM_PERF_OUT, `${JSON.stringify(line)}\n`);
        }
      });
    }
  }
});
