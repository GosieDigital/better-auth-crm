import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { CRM_MODELS, crm } from "../../src";
import { guideBlock, runGuideCode } from "../helpers/guide-code";
import { getTestKinds } from "../helpers/test-instance";
import { createCrmWorld } from "../helpers/world";

/**
 * Independent audit probes for IMP-12, docs/guides/privacy.md §10
 * `scrubUserIdFromTimeline` (50-audit-report.md §R25), run from the
 * guide's block. Each asserts the behaviour observed at audit time.
 */

const plugin = () =>
  crm({
    activities: true,
    authorize: () => true,
    scope: { resolve: ({ session }) => tenantOf.get(session.user.id) ?? null },
  });
const tenantOf = new Map<string, string>();
const typed = () => betterAuth({ plugins: [plugin()] });
type Auth = ReturnType<typeof typed>;

describe.each(getTestKinds())("IMP-12 audit probes on %s", (kind) => {
  it("the scrub replaces whole values only, in any scope, and leaves other values alone", async () => {
    const world = await createCrmWorld<Auth>(kind, plugin());
    const me = await world.signUp("ops@example.com");
    tenantOf.set(me.id, "default");
    const gone = await world.signUp("gone@example.com");
    const api = world.auth.api;
    const contact = await api.crmCreateContact({ body: { firstName: "C" }, headers: me.headers });
    const id = gone.id;
    // A whole-value id, nested in objects and arrays, in two scopes.
    for (const scopeId of ["default", "other"]) {
      const user = await world.signUp(`u@${scopeId}.example`);
      tenantOf.set(user.id, scopeId);
      const c = await api.crmCreateContact({ body: { firstName: "C" }, headers: user.headers });
      await api.crmTrackActivity({
        body: {
          scopeId,
          contactId: c.id,
          type: "probe",
          properties: {
            ref: id,
            nested: { list: [1, id, { deep: id }], same: "x" },
            text: `assigned by ${id}`,
            prefixed: `user:${id}`,
            [id]: true,
            number: 42,
            flag: false,
            empty: null,
          },
        },
      });
    }
    // An entry that does not hold the id is not rewritten.
    await api.crmTrackActivity({
      body: {
        scopeId: "default",
        contactId: contact.id,
        type: "other",
        properties: { ref: me.id, text: "plain" },
      },
    });
    const rows = async () =>
      (
        await world.db.findMany<{ id: string; type: string; scopeId: string; properties: unknown }>(
          {
            model: CRM_MODELS.activity,
            limit: 10_000,
          },
        )
      ).map((r) => ({
        ...r,
        properties: typeof r.properties === "string" ? JSON.parse(r.properties) : r.properties,
      }));
    const before = await rows();
    const { scrubUserIdFromTimeline } = runGuideCode(
      guideBlock("docs/guides/privacy.md", "function scrubUserIdFromTimeline"),
      { auth: world.auth, CRM_MODELS },
      ["scrubUserIdFromTimeline"],
    ) as { scrubUserIdFromTimeline: (userId: string) => Promise<number> };
    expect(await scrubUserIdFromTimeline(id)).toBe(2);
    const after = await rows();

    for (const scopeId of ["default", "other"]) {
      const p = after.find((r) => r.type === "probe" && r.scopeId === scopeId)
        ?.properties as Record<string, unknown>;
      // Whole values, at any depth, are replaced; the other values keep
      // their type and value.
      expect(p.ref).toBe("[deleted user]");
      expect(p.nested).toEqual({
        list: [1, "[deleted user]", { deep: "[deleted user]" }],
        same: "x",
      });
      expect(p.number).toBe(42);
      expect(p.flag).toBe(false);
      expect(p.empty).toBe(null);
      // OBSERVED: the id inside a longer string, and as a key, is kept.
      expect(p.text).toBe(`assigned by ${id}`);
      expect(p.prefixed).toBe(`user:${id}`);
      expect(p[id]).toBe(true);
    }
    const other = (list: typeof before) => list.find((r) => r.type === "other");
    expect(other(after)).toEqual(other(before));
    // A second run finds no whole value left, although the id remains in
    // the strings and keys above: the pre-check matches the quoted id,
    // which a key or a whole value both are.
    const second = await scrubUserIdFromTimeline(id);
    console.log(`R25-OBSERVED ${kind}: second run changed=${second}`);
    // Inverted after IMP-12-R1 (AUD-015-D13): only entries that really
    // change are counted, so the second run reports 0.
    expect(second).toBe(0);
  });
});
