import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { guideBlock, runGuideCode } from "../helpers/guide-code";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Auditor probe (Mission 002 closure (2), RR-33 question "cross-scope
 * mixing on MySQL"): scope ids that differ only in letter case. MySQL's
 * default collation compares them as equal; every other adapter does not.
 * Write paths that filter by `scopeId` in the database only, without the
 * plugin's own strict re-check, are probed here. OBSERVED values are logged
 * and pinned per adapter (AUD-015-D25).
 */
const plugin = (tenantOf: Map<string, string>) =>
  crm({
    tags: true,
    authorize: () => true,
    scope: { resolve: ({ session }) => tenantOf.get(session.user.id) ?? null },
  });
const typed = () => betterAuth({ plugins: [plugin(new Map())] });
type Auth = ReturnType<typeof typed>;
const A = "Tenant-A";
const B = "tenant-a";

describe.each(getTestKinds())("RR-33 collation, write paths, on %s", (kind) => {
  async function setup() {
    const tenantOf = new Map<string, string>();
    const world = await createCrmWorld<Auth>(kind, plugin(tenantOf));
    const as = async (email: string, scope: string) => {
      const u = await world.signUp(email);
      tenantOf.set(u.id, scope);
      return u.headers;
    };
    return { world, a: await as("a@example.com", A), b: await as("b@example.com", B) };
  }
  const strictCount = async (
    world: Awaited<ReturnType<typeof setup>>["world"],
    model: string,
    scope: string,
  ) =>
    (await world.db.findMany<{ scopeId: string }>({ model, limit: 1000 })).filter(
      (r) => r.scopeId === scope,
    ).length;

  it("OBSERVED unique tag slug: the same tag name in two scopes", async () => {
    const { world, a, b } = await setup();
    await world.auth.api.crmCreateTag({ body: { name: "vip" }, headers: a });
    const second = await world.auth.api.crmCreateTag({ body: { name: "vip" }, headers: b }).then(
      () => "created",
      (e: { status?: string; body?: { code?: string } }) => `rejected ${e.status} ${e.body?.code}`,
    );
    console.log(`AUDIT rr33w ${kind} tag-in-second-scope: ${second}`);
    // MySQL: the unique (scopeId, slug) index compares case-insensitively.
    if (kind === "mysql") expect(second).toBe("rejected CONFLICT DUPLICATE_TAG");
    else expect(second).toBe("created");
  });

  it("scope-purge guide: purging one scope never reads or deletes the other scope's rows (D25, R46)", async () => {
    const { world, a, b } = await setup();
    await world.auth.api.crmCreateContact({ body: { email: "keep@a.example" }, headers: a });
    await world.auth.api.crmCreateContact({ body: { email: "drop@b.example" }, headers: b });
    const guide = runGuideCode(
      guideBlock("docs/guides/scope-purge.md", "async function purgeScope"),
      { auth: world.auth, CRM_MODELS },
      ["scopeRows", "purgeScope"],
    ) as {
      scopeRows: (s: string) => Promise<Record<string, { scopeId?: string }[]>>;
      purgeScope: (s: string) => Promise<void>;
    };
    const outcome = (p: Promise<unknown>) =>
      p.then(
        () => "ok",
        (e: Error) => `threw: ${e.message}`,
      );
    const rowsOutcome = await outcome(guide.scopeRows(B));
    const purgeOutcome = await outcome(guide.purgeScope(B));
    const aLeft = await strictCount(world, CRM_MODELS.contact, A);
    const bLeft = await strictCount(world, CRM_MODELS.contact, B);
    console.log(
      `AUDIT rr33w ${kind} purge: scopeRows(B)=${rowsOutcome.slice(0, 80)} purgeScope(B)=${purgeOutcome.slice(0, 80)} A=${aLeft} B=${bLeft}`,
    );
    // Scope A's row is never deleted, on any adapter.
    expect(aLeft).toBe(1);
    if (kind === "mysql") {
      // MySQL's default collation returns A's row for B: the guide stops
      // before any export or delete, so B's row is still there.
      const stop =
        /^threw: Scope purge stopped: the database returned a row of another scope \(crmContact\)\. This run deleted nothing/;
      expect(rowsOutcome).toMatch(stop);
      expect(purgeOutcome).toMatch(stop);
      expect(bLeft).toBe(1);
    } else {
      expect(rowsOutcome).toBe("ok");
      expect(purgeOutcome).toBe("ok");
      expect(bLeft).toBe(0);
    }
  });
});
