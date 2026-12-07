import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Auditor probe for RR-33 / Mission 002 closure (2): can two different scope
 * ids read each other's records? On MySQL the question is (a) scope ids over
 * the column width (varchar(191)) and (b) the column collation: MySQL's
 * default utf8mb4 collation compares case- and accent-insensitively.
 * OBSERVED values are logged. Every adapter keeps the scopes apart; on
 * MySQL, case- and accent-different ids reach the plugin's strict scope
 * re-check, which fails the list closed (a 500, no foreign row returned) and
 * hides the record from a get. Length: MySQL's default strict SQL mode
 * rejects the 192-character write; without strict mode MySQL truncates it
 * and the 191-character scope sees the record (AUD-015-D26, reproduced by
 * hand with `SET GLOBAL sql_mode=''`, not run here).
 */
const typed = () => betterAuth({ plugins: [crm({})] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("RR-33 cross-scope isolation on %s", (kind) => {
  async function pair(a: string, b: string) {
    let scope = a;
    const world = await createCrmWorld<Auth>(
      kind,
      crm({ authorize: () => true, scope: { resolve: () => scope } } as never),
    );
    const me = await world.signUp("ops@example.com");
    const api = world.auth.api as unknown as {
      crmCreateContact: (i: unknown) => Promise<{ id: string }>;
      crmListContacts: (
        i: unknown,
      ) => Promise<{ data?: { id: string }[]; items?: { id: string }[] }>;
      crmGetContact: (i: unknown) => Promise<{ id: string }>;
    };
    const created = await api
      .crmCreateContact({ body: { email: "a-only@example.com" }, headers: me.headers })
      .then(
        (r) => ({ ok: true as const, id: r.id }),
        (e: unknown) => ({ ok: false as const, err: String((e as Error).message).slice(0, 100) }),
      );
    scope = b;
    const listed = await api.crmListContacts({ query: {}, headers: me.headers }).then(
      (list) => ((list.data ?? list.items ?? []) as { id: string }[]).length,
      (e: unknown) => `threw: ${String((e as Error).message).slice(0, 60)}`,
    );
    const get = created.ok
      ? await api.crmGetContact({ query: { contactId: created.id }, headers: me.headers }).then(
          () => "visible",
          () => "hidden",
        )
      : "n/a";
    const raw = await world.db.findMany<{ scopeId: string }>({ model: "crmContact", limit: 10 });
    return { created, seenFromB: listed, get, stored: raw.map((r) => r.scopeId.length) };
  }

  const cases: [string, string, string][] = [
    ["case", "Acme", "acme"],
    ["accent", "café", "cafe"],
    ["trailing space", "acme", "acme "],
    ["192 vs its 191 prefix", `${"S".repeat(191)}X`, "S".repeat(191)],
  ];
  for (const [label, a, b] of cases) {
    it(`OBSERVED ${label}: a record of scope A is not visible from scope B`, async () => {
      const r = await pair(a, b);
      console.log(`AUDIT rr33 ${kind} ${label}: ${JSON.stringify(r)}`);
      expect(r.get).not.toBe("visible");
      if (kind === "mysql" && (label === "case" || label === "accent"))
        expect(r.seenFromB).toMatch(/^threw: findCrmScopedPage: adapter returned a row outside/);
      else expect(r.seenFromB).toBe(0);
    });
  }
});
