import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crmFetchWebhookTransport, crmNodeWebhookTransport } from "../../src";
import { CrmWebhookUrlError } from "../../src/modules/webhooks/network";
import { CrmWebhookTimeoutError } from "../../src/modules/webhooks/transport";

/**
 * The built-in transports against a real HTTP server on loopback. Loopback
 * is a private destination, so most tests opt in with `allowPrivateNetworks`
 * and `allowHttp`; the strict policy must refuse to connect at all.
 */

const open = { allowHttp: true, allowPrivateNetworks: true };
const strict = { allowHttp: true, allowPrivateNetworks: false };

let server: Server;
let base: string;
const received: { url: string | undefined; headers: IncomingMessage["headers"]; body: string }[] =
  [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      received.push({ url: req.url, headers: req.headers, body });
      switch (req.url) {
        case "/ok":
          res.writeHead(204).end();
          break;
        case "/redirect":
          res.writeHead(307, { location: `${base}/ok` }).end();
          break;
        case "/slow":
          setTimeout(() => res.writeHead(200).end(), 2_000);
          break;
        case "/busy":
          res.writeHead(429, { "retry-after": "17" }).end();
          break;
        case "/big":
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("x".repeat(5_000_000));
          break;
        default:
          res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const request = (path: string, timeoutMs = 1000) => ({
  url: `${base}${path}`,
  headers: { "content-type": "application/json", "x-crm-event": "tag.created" },
  body: '{"name":"Zoë"}',
  timeoutMs,
});

describe.each([
  ["node", crmNodeWebhookTransport],
  ["fetch", crmFetchWebhookTransport()],
])("%s transport", (_name, transport) => {
  it("posts the body and headers and reports the status", async () => {
    received.length = 0;
    expect(await transport(request("/ok"), open)).toMatchObject({ status: 204 });
    expect(received[0]).toMatchObject({
      url: "/ok",
      body: '{"name":"Zoë"}',
      headers: expect.objectContaining({
        "x-crm-event": "tag.created",
        "content-length": String(Buffer.byteLength('{"name":"Zoë"}')),
      }),
    });
  });

  it("does not follow redirects", async () => {
    received.length = 0;
    expect((await transport(request("/redirect"), open)).status).toBe(307);
    expect(received.map((r) => r.url)).toEqual(["/redirect"]);
  });

  it("reports Retry-After", async () => {
    expect(await transport(request("/busy"), open)).toEqual({ status: 429, retryAfter: "17" });
  });

  it("times out", async () => {
    await expect(transport(request("/slow", 200), open)).rejects.toBeInstanceOf(
      CrmWebhookTimeoutError,
    );
  });

  it("does not read large response bodies", async () => {
    const started = Date.now();
    expect((await transport(request("/big"), open)).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("refuses loopback destinations under the strict policy without connecting", async () => {
    received.length = 0;
    await expect(transport(request("/ok"), strict)).rejects.toBeInstanceOf(CrmWebhookUrlError);
    await expect(
      transport(
        { ...request("/ok"), url: `https://127.0.0.1/ok` },
        { ...strict, allowHttp: false },
      ),
    ).rejects.toBeInstanceOf(CrmWebhookUrlError);
    expect(received).toEqual([]);
  });
});

describe("node transport DNS validation", () => {
  /** Makes `dns.lookup` answer `addresses` for every host name, for one call of `fn`. */
  async function withDns<T>(addresses: string[], fn: () => Promise<T>): Promise<T> {
    const dns = (await import("node:dns")).default;
    const { syncBuiltinESMExports } = await import("node:module");
    const original = dns.lookup;
    (dns as { lookup: unknown }).lookup = (
      _host: string,
      _options: unknown,
      callback: (e: Error | null, a: { address: string; family: number }[]) => void,
    ) =>
      callback(
        null,
        addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
      );
    syncBuiltinESMExports();
    try {
      return await fn();
    } finally {
      dns.lookup = original;
      syncBuiltinESMExports();
    }
  }
  const port = () => (server.address() as AddressInfo).port;

  it("refuses a public-looking name that resolves to a private address, without connecting", async () => {
    received.length = 0;
    const url = `http://hooks.example.com:${port()}/ok`;
    for (const addresses of [["127.0.0.1"], ["93.184.216.34", "10.0.0.1"], ["::1"]]) {
      await expect(
        withDns(addresses, () => crmNodeWebhookTransport({ ...request("/ok"), url }, strict)),
      ).rejects.toThrow(/resolves to a private or reserved/);
    }
    expect(received).toEqual([]);
  });

  it("connects to the address that was validated", async () => {
    received.length = 0;
    const url = `http://hooks.example.com:${port()}/ok`;
    const response = await withDns(["127.0.0.1"], () =>
      crmNodeWebhookTransport({ ...request("/ok"), url }, open),
    );
    expect(response.status).toBe(204);
    expect(received[0]?.headers.host).toBe(`hooks.example.com:${port()}`);
  });
});
