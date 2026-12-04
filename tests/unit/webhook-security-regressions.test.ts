import { createHmac } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { describe, expect, it } from "vitest";
import { isBlockedIpAddress, signCrmWebhookPayload, verifyCrmWebhookSignature } from "../../src";
import {
  assertCrmWebhookAddress,
  assertCrmWebhookUrl,
  CrmWebhookUrlError,
  parseIPv4,
  parseIPv6,
} from "../../src/modules/webhooks/network";
import {
  createGuardedLookup,
  crmFetchWebhookTransport,
  guardConnectedSocket,
} from "../../src/modules/webhooks/transport";

/**
 * Security regressions for 0.1.4: one test per SSRF bypass class and per
 * signature-verification failure mode found in the 0.1.3 review.
 */

const strict = { allowHttp: false, allowPrivateNetworks: false };

describe("SSRF: IPv6 forms that embed or translate to an IPv4 address", () => {
  it.each([
    // IPv4-translated (SIIT, RFC 2765/6145): ::ffff:0:a.b.c.d — the 0.1.3 bypass.
    "::ffff:0:127.0.0.1",
    "::ffff:0:7f00:1",
    "::ffff:0:a9fe:a9fe", // 169.254.169.254
    "::ffff:0:a00:1", // 10.0.0.1
    "::ffff:0:8.8.8.8", // even a public IPv4: not a routable IPv6 destination
    "0:0:0:0:ffff:0:7f00:1",
    // IPv4-mapped, in every spelling.
    "::ffff:127.0.0.1",
    "::FFFF:7F00:1",
    "0:0:0:0:0:ffff:7f00:0001",
    "0000:0000:0000:0000:0000:ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:0.0.0.0",
    // IPv4-compatible (deprecated, RFC 4291): refused even for a public IPv4.
    "::127.0.0.1",
    "::7f00:1",
    "::8.8.8.8",
    // NAT64 well-known and local-use prefixes.
    "64:ff9b::7f00:1",
    "64:ff9b::8.8.8.8",
    "64:ff9b:1::a00:1",
    // Tunnels that embed an IPv4 address: 6to4, Teredo.
    "2002:7f00:1::",
    "2002:a9fe:a9fe::1",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
  ])("blocks %s", (address) => {
    expect(isBlockedIpAddress(address)).toBe(true);
    expect(isBlockedIpAddress(`[${address}]`)).toBe(true);
  });

  it("still allows an IPv4-mapped public address (the OS connects to the IPv4 address)", () => {
    expect(isBlockedIpAddress("::ffff:8.8.8.8")).toBe(false);
    expect(isBlockedIpAddress("::ffff:808:808")).toBe(false);
  });
});

describe("SSRF: IPv6 outside global unicast and special ranges inside it", () => {
  it.each([
    "::", // unspecified
    "::1", // loopback
    "0:0:0:0:0:0:0:1",
    "::0.0.0.1",
    "100::1", // discard-only
    "5f00::1", // SRv6 SIDs
    "4000::1", // unallocated
    "e000::1", // unallocated
    "fc00::1", // ULA
    "fdff:ffff::1",
    "fe80::1", // link-local
    "febf::1",
    "fec0::1", // site-local
    "ff02::1", // multicast
    "ff0e::1",
    "2001:db8::1", // documentation
    "2001:db8:ffff::1",
    "3fff::1", // documentation (RFC 9637)
    "3fff:fff::1",
    "2001::1", // IETF protocol assignments
    "2001:1ff::1",
  ])("blocks %s", (address) => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it.each([
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
    "2001:4860:4860::8888",
    "2001:200::1", // first block after 2001::/23
    "3ffe::1", // outside 3fff::/20
    "3fff:1000::1",
    "2400:cb00::1",
  ])("allows public %s", (address) => {
    expect(isBlockedIpAddress(address)).toBe(false);
  });
});

describe("SSRF: zone identifiers and unusual representations", () => {
  it.each([
    "fe80::1%eth0",
    "fe80::1%25eth0",
    "fe80::1%",
    "2606:4700:4700::1111%eth0", // a zone on a global address is never legitimate
    "[2606:4700:4700::1111%1]",
    "::1%lo",
    "1.1.1.1%eth0",
  ])("blocks the zoned address %s", (address) => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it.each([
    "", // empty
    " 8.8.8.8", // whitespace
    "8.8.8.8 ",
    "010.0.0.1", // ambiguous: octal or decimal
    "08.8.8.8",
    "0x7f.0.0.1",
    "2130706433",
    "127.1",
    "1.2.3.4.5",
    "::ffff:1.2.3",
    "::ffff:1.2.3.04",
    ":::1",
    "1::2::3",
    "12345::",
    "[::1",
    "::1]",
    "[[::1]]",
    "[::1]@evil.example",
    "::1/128",
    "localhost",
  ])("treats the non-canonical or unparseable %j as blocked", (address) => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it("refuses non-string input instead of throwing", () => {
    expect(isBlockedIpAddress(undefined as never)).toBe(true);
    expect(isBlockedIpAddress(null as never)).toBe(true);
    expect(isBlockedIpAddress(2130706433 as never)).toBe(true);
  });

  it("normalizes every spelling of an IPv6 address to the same groups", () => {
    const loopbackMapped = [0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001];
    for (const spelling of [
      "::ffff:127.0.0.1",
      "::FFFF:7F00:1",
      "0:0:0:0:0:ffff:7f00:1",
      "0000:0000:0000:0000:0000:FFFF:7F00:0001",
      "[::ffff:127.0.0.1]",
      "::ffff:127.0.0.1%eth0",
    ]) {
      expect(parseIPv6(spelling)).toEqual(loopbackMapped);
    }
  });

  it("agrees with Node's own IP parser about what is an address", () => {
    const candidates = [
      "::",
      "::1",
      "1::",
      "1:2:3:4:5:6:7:8",
      "1:2:3:4:5:6:7::",
      "::2:3:4:5:6:7:8",
      "1:2:3:4:5:6:1.2.3.4",
      "::ffff:1.2.3.4",
      "1:2:3:4:5:6:7:8:9",
      "1::2::3",
      "12345::",
      "g::1",
      "::1.2.3",
      "1:2:3:4:5:6:7:1.2.3.4",
      ":1:2:3:4:5:6:7",
      "1:2:3:4:5:6:7:",
    ];
    for (const candidate of candidates) {
      expect(parseIPv6(candidate) !== null, candidate).toBe(net.isIPv6(candidate));
    }
    for (const candidate of ["1.2.3.4", "0.0.0.0", "255.255.255.255", "256.0.0.1", "1.2.3"]) {
      expect(parseIPv4(candidate) !== null, candidate).toBe(net.isIPv4(candidate));
    }
  });
});

describe("SSRF: webhook URLs", () => {
  it.each([
    "https://[::ffff:0:7f00:1]/hook",
    "https://[::ffff:0:a9fe:a9fe]/latest/meta-data",
    "https://[0:0:0:0:ffff:0:127.0.0.1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://[::127.0.0.1]/",
    "https://[::8.8.8.8]/",
    "https://[64:ff9b::a9fe:a9fe]/",
    "https://[3fff::1]/",
    "https://[5f00::1]/",
    "https://[4000::1]/",
    "https://[fe80::1]/",
    "https://[::]/",
    "https://0x7f.1/",
    "https://2130706433/",
    "https://017700000001/",
    "https://127.000.000.001/",
    "https://0/",
    "https://0.0.0.0/",
    "https://169.254.169.254./",
  ])("rejects %s", (url) => {
    expect(() => assertCrmWebhookUrl(url, strict)).toThrow(CrmWebhookUrlError);
  });

  it("rejects a zone identifier in a URL host (the URL parser refuses it)", () => {
    expect(() => assertCrmWebhookUrl("https://[fe80::1%25eth0]/", strict)).toThrow(
      CrmWebhookUrlError,
    );
  });

  it("accepts public IPv6 and IPv4-mapped public literals", () => {
    expect(assertCrmWebhookUrl("https://[2606:4700:4700::1111]/h", strict).hostname).toBe(
      "[2606:4700:4700::1111]",
    );
    expect(assertCrmWebhookUrl("https://[::ffff:8.8.8.8]/h", strict).hostname).toBe(
      "[::ffff:808:808]",
    );
  });
});

describe("SSRF: DNS answers checked at connection time", () => {
  const lookupWith = (addresses: { address: string; family: number }[]) =>
    createGuardedLookup((_host, _options, callback) => callback(null, addresses), strict);

  it.each([
    "::ffff:0:7f00:1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "fe80::1%2",
    "2606:4700:4700::1111%eth0",
    "3fff::1",
    "",
  ])("refuses a host whose resolution includes %j", async (bad) => {
    const error = await new Promise<Error | null>((resolve) =>
      lookupWith([
        { address: "93.184.216.34", family: 4 },
        { address: bad, family: 6 },
      ])("hooks.example.com", { all: true }, (e) => resolve(e)),
    );
    expect(error).toBeInstanceOf(CrmWebhookUrlError);
  });

  it("refuses a rebinding answer on the second resolution", async () => {
    const answers = [
      [{ address: "93.184.216.34", family: 4 }],
      [{ address: "127.0.0.1", family: 4 }],
    ];
    const lookup = createGuardedLookup(
      (_host, _options, callback) => callback(null, answers.shift() ?? []),
      strict,
    );
    const resolveOnce = () =>
      new Promise<Error | null>((resolve) =>
        lookup("rebind.example.com", {}, (e) => resolve(e ?? null)),
      );
    expect(await resolveOnce()).toBeNull();
    expect(await resolveOnce()).toBeInstanceOf(CrmWebhookUrlError);
  });

  it("checks addresses with the same classifier as the URL check", () => {
    expect(() => assertCrmWebhookAddress("::ffff:0:7f00:1", strict)).toThrow(CrmWebhookUrlError);
    expect(() =>
      assertCrmWebhookAddress("::ffff:0:7f00:1", { ...strict, allowPrivateNetworks: true }),
    ).not.toThrow();
  });
});

describe("SSRF: the address actually connected to", () => {
  async function requestThroughGuard(policy: typeof strict) {
    let received = 0;
    const server = net.createServer((socket) => {
      socket.on("data", (chunk) => {
        received += chunk.length;
      });
      socket.on("error", () => {});
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as net.AddressInfo;
    try {
      const outcome = await new Promise<unknown>((resolve) => {
        const req = http.request(
          `http://127.0.0.1:${port}/`,
          { method: "POST", agent: false, headers: { "x-crm-signature": "v1=secret-derived" } },
          () => resolve("response"),
        );
        req.on("socket", (socket) => guardConnectedSocket(socket, policy));
        req.on("error", resolve);
        req.setTimeout(500, () => req.destroy(new Error("sent")));
        req.end("payload");
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { outcome, received };
    } finally {
      server.close();
    }
  }

  it("destroys a connection to a non-public peer before the request is written", async () => {
    const { outcome, received } = await requestThroughGuard({ ...strict, allowHttp: true });
    expect(outcome).toBeInstanceOf(CrmWebhookUrlError);
    expect((outcome as Error).message).toMatch(/private or reserved/);
    expect(received).toBe(0);
  });

  it("lets the connection through when private networks are allowed", async () => {
    const { received } = await requestThroughGuard({ allowHttp: true, allowPrivateNetworks: true });
    expect(received).toBeGreaterThan(0);
  });

  it("checks an already-connected socket immediately", () => {
    const destroyed: Error[] = [];
    guardConnectedSocket(
      {
        remoteAddress: "::ffff:0:7f00:1",
        connecting: false,
        once: () => undefined,
        destroy: (error?: Error) => {
          if (error) destroyed.push(error);
        },
      },
      strict,
    );
    expect(destroyed[0]).toBeInstanceOf(CrmWebhookUrlError);
  });
});

describe("SSRF: redirects and the fetch transport", () => {
  it("never follows redirects and treats a 3xx as the result", async () => {
    const calls: RequestInit[] = [];
    const transport = crmFetchWebhookTransport({
      fetch: (async (_url: string, init: RequestInit) => {
        calls.push(init);
        return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } });
      }) as typeof fetch,
    });
    const result = await transport(
      { url: "https://hooks.example.com/x", headers: {}, body: "{}", timeoutMs: 1000 },
      strict,
    );
    expect(result.status).toBe(302);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.redirect).toBe("manual");
  });

  it("refuses the IPv4-translated literal before calling fetch", async () => {
    let called = false;
    const transport = crmFetchWebhookTransport({
      fetch: (async () => {
        called = true;
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    });
    await expect(
      transport(
        { url: "https://[::ffff:0:7f00:1]/x", headers: {}, body: "{}", timeoutMs: 1000 },
        strict,
      ),
    ).rejects.toBeInstanceOf(CrmWebhookUrlError);
    expect(called).toBe(false);
  });
});

describe("verifyCrmWebhookSignature: defined results for every input", () => {
  const SECRET = "whsec_regression-secret";
  const BODY = '{"id":"evt_1","type":"contact.created"}';
  const NOW = new Date(1_700_000_000_000);
  const TIMESTAMP = "1700000000";
  const sign = (secret: string, timestamp: string, body: string) =>
    `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
  const SIGNATURE = sign(SECRET, TIMESTAMP, BODY);
  type Input = Parameters<typeof verifyCrmWebhookSignature>[0];
  const verify = (overrides: Record<string, unknown> = {}) =>
    verifyCrmWebhookSignature({
      secret: SECRET,
      body: BODY,
      timestamp: TIMESTAMP,
      signature: SIGNATURE,
      now: NOW,
      ...overrides,
    } as Input);

  it("accepts a valid signature, alone or next to other entries", async () => {
    expect(await verify()).toBe(true);
    expect(await verify({ signature: `v1=${"0".repeat(64)}, ${SIGNATURE}` })).toBe(true);
    expect(await verify({ signature: `garbage,${SIGNATURE}` })).toBe(true);
    expect(await verify({ signature: ` ${SIGNATURE} ` })).toBe(true);
  });

  it.each([
    ["an empty secret", { secret: "" }],
    ["a missing secret", { secret: undefined }],
    ["a null secret", { secret: null }],
    ["a non-string secret", { secret: 42 }],
    ["a Buffer secret", { secret: Buffer.from(SECRET) }],
  ])("returns false, without throwing, for %s", async (_label, overrides) => {
    await expect(verify(overrides)).resolves.toBe(false);
  });

  it("does not put the secret in any error, even for an empty secret", async () => {
    const outcomes = await Promise.allSettled([verify({ secret: "" }), verify({ secret: SECRET })]);
    expect(outcomes.every((outcome) => outcome.status === "fulfilled")).toBe(true);
  });

  it.each([
    ["no signature", { signature: undefined }],
    ["a null signature", { signature: null }],
    ["an empty signature", { signature: "" }],
    ["a header array (Node's IncomingHttpHeaders)", { signature: [SIGNATURE] }],
    ["a bare digest without v1=", { signature: SIGNATURE.slice(3) }],
    ["another scheme version", { signature: `v2=${SIGNATURE.slice(3)}` }],
    ["upper-case hex", { signature: `v1=${SIGNATURE.slice(3).toUpperCase()}` }],
    ["a truncated digest", { signature: SIGNATURE.slice(0, -2) }],
    ["an extended digest", { signature: `${SIGNATURE}00` }],
    ["non-hex characters", { signature: `v1=${"z".repeat(64)}` }],
    ["only separators", { signature: ", , ," }],
    ["an oversized header", { signature: `${"v1=00,".repeat(1000)}${SIGNATURE}` }],
  ])("returns false for %s", async (_label, overrides) => {
    await expect(verify(overrides)).resolves.toBe(false);
  });

  it.each([
    ["no timestamp", { timestamp: undefined }],
    ["an empty timestamp", { timestamp: "" }],
    ["a numeric (non-string) timestamp", { timestamp: 1_700_000_000 }],
    ["an exponent", { timestamp: "17e8" }],
    ["a negative timestamp", { timestamp: "-1700000000" }],
    ["a fractional timestamp", { timestamp: "1700000000.5" }],
    ["whitespace", { timestamp: " 1700000000" }],
    ["milliseconds", { timestamp: "1700000000000" }],
  ])("returns false for %s", async (_label, overrides) => {
    await expect(verify(overrides)).resolves.toBe(false);
  });

  it("rejects replays outside the tolerance window, in both directions", async () => {
    const at = (seconds: number) => new Date((1_700_000_000 + seconds) * 1000);
    expect(await verify({ now: at(300) })).toBe(true);
    expect(await verify({ now: at(-300) })).toBe(true);
    expect(await verify({ now: at(301) })).toBe(false);
    expect(await verify({ now: at(-301) })).toBe(false);
    expect(await verify({ now: at(86_400) })).toBe(false);
    expect(await verify({ now: at(10), toleranceSeconds: 0 })).toBe(false);
    expect(await verify({ toleranceSeconds: 0 })).toBe(true);
  });

  it("rejects a re-signed old timestamp: the signature covers the timestamp", async () => {
    const replayed = sign(SECRET, "1699990000", BODY);
    expect(await verify({ timestamp: TIMESTAMP, signature: replayed })).toBe(false);
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a negative number", -1],
    ["a string", "600"],
  ])(
    "fails closed for toleranceSeconds = %s instead of disabling the replay check",
    async (_label, toleranceSeconds) => {
      // A valid signature from a day ago: accepting it would be a replay.
      const old = "1699913600";
      await expect(
        verify({ timestamp: old, signature: sign(SECRET, old, BODY), toleranceSeconds }),
      ).resolves.toBe(false);
    },
  );

  it.each([
    ["an invalid Date", new Date(Number.NaN)],
    ["a non-Date", 1_700_000_000_000],
  ])("fails closed for now = %s", async (_label, now) => {
    await expect(verify({ now })).resolves.toBe(false);
  });

  it("returns false for a non-string body and for a missing input object", async () => {
    await expect(verify({ body: undefined })).resolves.toBe(false);
    await expect(verify({ body: JSON.parse(BODY) })).resolves.toBe(false);
    await expect(verifyCrmWebhookSignature(undefined as never)).resolves.toBe(false);
  });

  it("signs with a defined error for an empty secret, without echoing it", async () => {
    await expect(signCrmWebhookPayload("", 1, BODY)).rejects.toThrow(TypeError);
    await expect(signCrmWebhookPayload("", 1, BODY)).rejects.toThrow(/non-empty string/);
    const error = await signCrmWebhookPayload(undefined as never, 1, BODY).catch((e) => e);
    expect(String(error)).not.toContain("whsec_");
  });

  it("stays compatible with the documented scheme", async () => {
    expect(await signCrmWebhookPayload(SECRET, TIMESTAMP, BODY)).toBe(SIGNATURE);
  });
});
