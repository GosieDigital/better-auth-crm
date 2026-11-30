import type { BetterAuthOptions } from "better-auth";
import { describe, expect, it } from "vitest";
import { crm } from "../../src";
import { createCrmTestInstance, getDefaultTestAdapter } from "../helpers/test-instance";

/**
 * Rate limiting of CRM endpoints (docs/architecture/security.md › Rate
 * limiting). The CRM declares no rules of its own: every `/crm/*` request
 * that goes through `auth.handler` passes Better Auth's limiter, keyed by
 * client IP and path, and applications tune CRM routes with
 * `rateLimit.customRules`. These tests pin that contract, so a Better Auth
 * change or a CRM-declared rule cannot silently alter it.
 *
 * Better Auth's default `memory` store is shared by every instance in the
 * process, so each test uses its own client IP.
 */

const BASE = "http://localhost:3000/api/auth";

async function setup(rateLimit: BetterAuthOptions["rateLimit"]) {
  const instance = await createCrmTestInstance(getDefaultTestAdapter(), {
    plugins: [crm({ authorize: () => true })],
    rateLimit,
  });
  // Signed in through `auth.api`, not the handler: Better Auth's own sign-in
  // rule (3 per 10 s per IP) would otherwise throttle the setup of later tests.
  const signIn = await instance.auth.api.signInEmail({
    body: { email: instance.testUser.email, password: instance.testUser.password },
    asResponse: true,
  });
  const headers = new Headers({
    cookie: signIn.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; "),
  });
  /** One HTTP request from `ip`, through the full Better Auth handler. */
  const request = (ip: string, path: string, init: RequestInit = {}) => {
    const all = new Headers(headers);
    all.set("x-forwarded-for", ip);
    for (const [key, value] of new Headers(init.headers)) all.set(key, value);
    return instance.auth.handler(new Request(`${BASE}${path}`, { ...init, headers: all }));
  };
  return { ...instance, headers, request };
}

/**
 * Sends the requests one after another, each after the previous response:
 * Better Auth 1.6 counts a request when its response is sent, so requests in
 * flight together are not limited by each other there (1.7 decides
 * atomically when the request arrives).
 */
async function statuses(requests: (() => Promise<Response>)[]): Promise<number[]> {
  const settled: number[] = [];
  for (const request of requests) settled.push((await request()).status);
  return settled;
}

describe("rate limiting of CRM endpoints", () => {
  it("applies Better Auth's limiter to /crm/* routes, per client IP and path", async () => {
    const t = await setup({ enabled: true, window: 60, max: 3 });
    const list = (ip: string) => t.request(ip, "/crm/contact/list");

    const ip = "203.0.113.10";
    expect(await statuses([0, 1, 2].map(() => () => list(ip)))).toEqual([200, 200, 200]);
    const limited = await list(ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("X-Retry-After"))).toBeGreaterThan(0);

    // Another path has its own bucket; another client has its own budget.
    const create = await t.request(ip, "/crm/contact/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ firstName: "Ada" }),
    });
    expect(create.status).toBe(200);
    expect((await list("203.0.113.11")).status).toBe(200);
  });

  it("is tuned for CRM routes with customRules, including disabling a path", async () => {
    const t = await setup({
      enabled: true,
      window: 60,
      max: 100,
      // The first matching key wins (object order): specific paths first.
      // `**` crosses path segments; `*` would match `/crm/<one segment>` only.
      customRules: {
        "/crm/contact/get": false,
        "/crm/**": { window: 60, max: 1 },
      },
    });
    const ip = "203.0.113.20";
    expect(await statuses([0, 1].map(() => () => t.request(ip, "/crm/contact/list")))).toEqual([
      200, 429,
    ]);
    // `false` exempts the path: 404 (no such contact), never 429.
    const gets = [0, 1, 2].map(() => () => t.request(ip, "/crm/contact/get?contactId=missing"));
    expect(await statuses(gets)).toEqual([404, 404, 404]);
  });

  it("matches nested CRM paths only with `**`, not `*`", async () => {
    const t = await setup({
      enabled: true,
      window: 60,
      max: 100,
      customRules: { "/crm/*": { window: 60, max: 1 } },
    });
    const ip = "203.0.113.25";
    // `/crm/*` does not cover `/crm/contact/list`: the default (max 100) applies.
    expect(await statuses([0, 1].map(() => () => t.request(ip, "/crm/contact/list")))).toEqual([
      200, 200,
    ]);
  });

  it("does not limit server-side auth.api calls (they bypass the HTTP handler)", async () => {
    const t = await setup({ enabled: true, window: 60, max: 1 });
    for (let i = 0; i < 5; i += 1) {
      await expect(
        t.auth.api.crmListContacts({ query: {}, headers: t.headers }),
      ).resolves.toMatchObject({ items: [] });
    }
  });

  it("is off unless enabled: Better Auth enables it by default in production only", async () => {
    const t = await setup({ window: 60, max: 1 });
    const ip = "203.0.113.30";
    expect(await statuses([0, 1, 2].map(() => () => t.request(ip, "/crm/contact/list")))).toEqual([
      200, 200, 200,
    ]);
  });
});
