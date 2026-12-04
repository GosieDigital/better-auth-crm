import { describe, expect, it } from "vitest";
import { isBlockedIpAddress } from "../../src";
import {
  assertCrmWebhookAddress,
  assertCrmWebhookUrl,
  CrmWebhookUrlError,
  parseIPv6,
} from "../../src/modules/webhooks/network";
import { createGuardedLookup } from "../../src/modules/webhooks/transport";

const strict = { allowHttp: false, allowPrivateNetworks: false };
const open = { allowHttp: true, allowPrivateNetworks: true };

describe("isBlockedIpAddress", () => {
  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::127.0.0.1",
    "64:ff9b::a00:1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "[::1]",
    "not-an-ip",
    "1.2.3",
    "1.2.3.256",
  ])("blocks %s", (address) => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it.each([
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "172.15.255.255",
    "172.32.0.1",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
    "::ffff:8.8.8.8",
  ])("allows %s", (address) => {
    expect(isBlockedIpAddress(address)).toBe(false);
  });

  it("parses IPv6 forms", () => {
    expect(parseIPv6("::")).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseIPv6("1::")).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseIPv6("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(parseIPv6("1:2:3:4:5:6:7:8")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(parseIPv6("1::2::3")).toBeNull();
    expect(parseIPv6("1:2:3:4:5:6:7:8:9")).toBeNull();
    expect(parseIPv6("12345::")).toBeNull();
  });
});

describe("assertCrmWebhookUrl", () => {
  it("accepts public HTTPS URLs and normalizes them", () => {
    expect(assertCrmWebhookUrl("https://Hooks.Example.com/a?b=1", strict).href).toBe(
      "https://hooks.example.com/a?b=1",
    );
    expect(assertCrmWebhookUrl("https://8.8.8.8:8443/x", strict).port).toBe("8443");
  });

  it.each([
    ["http://hooks.example.com", /https/],
    ["ftp://hooks.example.com", /https/],
    ["https://user:pw@hooks.example.com", /credentials/],
    ["https://hooks.example.com/#frag", /fragment/],
    ["https://127.0.0.1", /private or reserved/],
    ["https://0x7f.1", /private or reserved/],
    ["https://2130706433", /private or reserved/],
    ["https://[::ffff:169.254.169.254]", /private or reserved/],
    ["https://localhost", /internal/],
    ["https://api.localhost", /internal/],
    ["https://printer.local", /internal/],
    ["https://db.internal", /internal/],
    ["https://router.home.arpa", /internal/],
    ["https://intranet", /internal/],
    ["not a url", /valid/],
    [`https://example.com/${"x".repeat(2100)}`, /long/],
  ])("rejects %s", (url, reason) => {
    expect(() => assertCrmWebhookUrl(url, strict)).toThrow(CrmWebhookUrlError);
    expect(() => assertCrmWebhookUrl(url, strict)).toThrow(reason);
  });

  it("allows HTTP and private destinations only when configured", () => {
    expect(assertCrmWebhookUrl("http://localhost:3000/hook", open).host).toBe("localhost:3000");
    expect(() =>
      assertCrmWebhookUrl("http://localhost:3000/hook", { ...open, allowHttp: false }),
    ).toThrow(/https/);
    expect(() =>
      assertCrmWebhookUrl("http://localhost:3000/hook", { ...open, allowPrivateNetworks: false }),
    ).toThrow(/internal/);
    // Credentials are refused whatever the policy.
    expect(() => assertCrmWebhookUrl("http://a:b@localhost/x", open)).toThrow(/credentials/);
  });

  it("checks resolved addresses", () => {
    expect(() => assertCrmWebhookAddress("10.0.0.1", strict)).toThrow(CrmWebhookUrlError);
    expect(() => assertCrmWebhookAddress("8.8.8.8", strict)).not.toThrow();
    expect(() => assertCrmWebhookAddress("10.0.0.1", open)).not.toThrow();
  });
});

describe("createGuardedLookup (DNS rebinding)", () => {
  type Addresses = { address: string; family: number }[];
  const fakeDns =
    (addresses: Addresses) =>
    (
      _host: string,
      _options: { all: true },
      callback: (error: Error | null, addresses: Addresses) => void,
    ) =>
      callback(null, addresses);
  const run = (addresses: Addresses, all: boolean, policy = strict) =>
    new Promise<{ error: Error | null; address?: unknown; family?: number }>((resolve) => {
      createGuardedLookup(fakeDns(addresses), policy)("hooks.example.com", { all }, (e, a, f) =>
        resolve({ error: e, address: a, family: f }),
      );
    });

  it("passes public addresses through", async () => {
    expect(await run([{ address: "93.184.216.34", family: 4 }], false)).toEqual({
      error: null,
      address: "93.184.216.34",
      family: 4,
    });
    const all = [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1::1", family: 6 },
    ];
    expect((await run(all, true)).address).toEqual(all);
  });

  it("fails when any resolved address is private", async () => {
    const result = await run(
      [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
      false,
    );
    expect(result.error).toBeInstanceOf(CrmWebhookUrlError);
    expect((await run([{ address: "::ffff:10.0.0.1", family: 6 }], true)).error).toBeInstanceOf(
      CrmWebhookUrlError,
    );
    expect((await run([], false)).error).toBeInstanceOf(CrmWebhookUrlError);
  });

  it("allows private addresses when configured", async () => {
    expect((await run([{ address: "127.0.0.1", family: 4 }], false, open)).error).toBeNull();
  });

  it("passes DNS errors on", async () => {
    const failing = (_h: string, _o: { all: true }, cb: (e: Error | null, a: Addresses) => void) =>
      cb(Object.assign(new Error("not found"), { code: "ENOTFOUND" }), []);
    const error = await new Promise<Error | null>((resolve) =>
      createGuardedLookup(failing, strict)("x.example.com", {}, (e) => resolve(e)),
    );
    expect((error as { code?: string }).code).toBe("ENOTFOUND");
  });
});
