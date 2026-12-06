/**
 * Tie-group probe (D-122 follow-up): outbox reads of one crmEraseContact on
 * SQLite, 10,000 events in one scope, every createdAt value shared by k
 * events (k = 1, 2, 3, 10, 50, 200), and the tests/perf seed ("setupB":
 * 200 rows built at once with Date.now() - 1 h). Counts adapter calls on
 * crmOutbox. Run: copy to tests/scratch-ties/ (imports are relative to it),
 * `pnpm exec vitest run tests/scratch-ties`; lines go to the path in the
 * appendFileSync call.
 */
import { it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { encodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import { createCrmWorld } from "../helpers/world";

const ROWS = 10_000;
for (const k of [1, 2, 3, 10, 50, 200, "setupB"] as const) {
  it(`ties k=${k}`, { timeout: 600_000 }, async () => {
    const w = await createCrmWorld(
      "sqlite" as never,
      crm({
        authorize: () => true,
        webhooks: { transport: async () => ({ status: 200 }) },
      } as never),
    );
    const base = Date.UTC(2026, 0, 1);
    let n = 0;
    const ev = (contactId: string, i: number) => {
      n += 1;
      return {
        scopeId: "default",
        eventId: `e${n}`,
        event: "contact.updated",
        payload: encodeOutboxPayload({ contact: { id: contactId }, changes: ["email"] }),
        status: "processed",
        attempts: 0,
        availableAt: new Date(),
        lockToken: null,
        lastError: null,
        createdAt:
          k === "setupB"
            ? new Date(Date.now() - 3_600_000)
            : new Date(base + Math.floor(i / k) * 1000),
        updatedAt: new Date(),
      };
    };
    const contact = await w.db.create<Record<string, unknown>, { id: string }>({
      model: CRM_MODELS.contact,
      data: { scopeId: "default", firstName: "P", email: null, version: 0 },
    });
    for (let s = 0; s < ROWS; s += 200) {
      await Promise.all(
        Array.from({ length: 200 }, (_, j) =>
          w.db.create({
            model: CRM_MODELS.outbox,
            data: ev(j % 333 === 0 ? contact.id : `o${s + j}`, s + j),
          }),
        ),
      );
    }
    const rows = await w.db.findMany<{ createdAt: Date }>({
      model: CRM_MODELS.outbox,
      limit: 100_000,
    });
    const distinct = new Set(rows.map((r) => new Date(r.createdAt).getTime())).size;
    const ctx = await (
      w.auth as unknown as { $context: Promise<{ adapter: Record<string, unknown> }> }
    ).$context;
    let reads = 0;
    for (const m of ["findMany", "findOne", "count"]) {
      const orig = ctx.adapter[m] as (...a: unknown[]) => unknown;
      ctx.adapter[m] = (...a: unknown[]) => {
        if ((a[0] as { model?: string })?.model?.toLowerCase().includes("outbox")) reads += 1;
        return orig.apply(ctx.adapter, a);
      };
    }
    const t = performance.now();
    await (
      w.auth.api as never as { crmEraseContact: (x: unknown) => Promise<unknown> }
    ).crmEraseContact({ body: { contactId: contact.id } });
    (await import("node:fs")).appendFileSync(
      "/tmp/claude-0/s/189865285575/scratchpad/ties.txt",
      `TIES k=${k} rows=${rows.length} distinct=${distinct} outboxReads=${reads} ms=${Math.round(performance.now() - t)}` +
        "\n",
    );
  });
}
