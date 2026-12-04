import {
  assertCrmWebhookAddress,
  assertCrmWebhookUrl,
  CrmWebhookUrlError,
  isBlockedIpAddress,
} from "./network";
import type { CrmWebhookNetworkPolicy, CrmWebhookRequest, CrmWebhookTransport } from "./types";

/**
 * Webhook HTTP transports. Every transport:
 * - re-validates the URL (`assertCrmWebhookUrl`) before connecting;
 * - sends one `POST` and never follows a redirect — a `3xx` is a failed
 *   attempt, so neither the request nor its signature ever reaches a
 *   destination other than the configured URL;
 * - enforces the request timeout;
 * - reads only the status line and headers, never the response body.
 */

/** Thrown when an attempt exceeded its timeout. */
export class CrmWebhookTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`timed out after ${timeoutMs} ms`);
    this.name = "CrmWebhookTimeoutError";
  }
}

type LookupAddress = { address: string; family: number };
type LookupCallback = (
  error: Error | null,
  address?: string | LookupAddress[],
  family?: number,
) => void;

interface NodeModules {
  http: typeof import("node:http");
  https: typeof import("node:https");
  dns: typeof import("node:dns");
}

let nodeModules: Promise<NodeModules> | undefined;

/**
 * Imported at first use, through a variable specifier: bundlers targeting
 * edge runtimes must not try to resolve (and fail on) `node:*` modules the
 * application never loads there.
 */
function importBuiltin<T>(name: string): Promise<T> {
  const specifier = `node:${name}`;
  return import(/* @vite-ignore */ /* webpackIgnore: true */ specifier) as Promise<T>;
}

function loadNodeModules(): Promise<NodeModules> {
  nodeModules ??= Promise.all([
    importBuiltin<NodeModules["http"]>("http"),
    importBuiltin<NodeModules["https"]>("https"),
    importBuiltin<NodeModules["dns"]>("dns"),
  ]).then(
    ([http, https, dns]) => ({ http, https, dns }),
    (error: unknown) => {
      nodeModules = undefined;
      throw new Error(
        "crm webhooks: the default transport needs node:http, node:https and node:dns; " +
          "on other runtimes set webhooks.transport (e.g. crmFetchWebhookTransport())",
        { cause: error },
      );
    },
  );
  return nodeModules;
}

type DnsLookup = (
  hostname: string,
  options: { all: true; family?: number },
  callback: (error: Error | null, addresses: LookupAddress[]) => void,
) => void;

/**
 * A `net.connect`-compatible `lookup` that resolves every address of the
 * host and fails the connection if any of them is non-public under
 * `policy`. Exported for tests.
 */
export function createGuardedLookup(dnsLookup: DnsLookup, policy: CrmWebhookNetworkPolicy) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number },
    callback: LookupCallback,
  ) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error);
      if (addresses.length === 0) return callback(new CrmWebhookUrlError("host has no address"));
      try {
        for (const entry of addresses) assertCrmWebhookAddress(entry.address, policy);
      } catch (refused) {
        return callback(refused as Error);
      }
      if (options.all) return callback(null, addresses);
      const [first] = addresses as [LookupAddress];
      return callback(null, first.address, first.family);
    });
  };
}

/** The parts of a `net.Socket` that `guardConnectedSocket` uses. */
interface ConnectingSocket {
  readonly remoteAddress?: string | undefined;
  readonly connecting?: boolean;
  once(event: "connect", listener: () => void): unknown;
  destroy(error?: Error): unknown;
}

/**
 * Second line of defense: once the socket is connected, the peer address the
 * kernel reports (`socket.remoteAddress`) is classified as well, and the
 * socket is destroyed if it is non-public. This covers every path that does
 * not go through the guarded `lookup` — an IP-literal host (Node skips
 * `lookup` for those), a runtime whose `lookup` handling differs, or a
 * proxy — and is what ties the check to the address actually connected to.
 * It runs on the socket's `connect` event, before any byte of the HTTP
 * request — headers, signature or payload — is written (for `https:` only
 * the TLS ClientHello, which carries the host name, has been sent).
 * Exported for tests.
 */
export function guardConnectedSocket(socket: ConnectingSocket, policy: CrmWebhookNetworkPolicy) {
  const check = () => {
    if (policy.allowPrivateNetworks) return;
    if (isBlockedIpAddress(socket.remoteAddress ?? "")) {
      socket.destroy(new CrmWebhookUrlError("connected to a private or reserved IP address"));
    }
  };
  if (socket.connecting === false) check();
  else socket.once("connect", check);
}

/**
 * The default transport (Node, Bun, Deno with Node compatibility). DNS is
 * resolved by a custom `lookup` that rejects the connection if **any**
 * address of the host is non-public, at the moment the socket connects —
 * the address that was validated is the one connected to, which defeats DNS
 * rebinding. The connected peer address is then checked again
 * (`guardConnectedSocket`). A fresh connection is used per request
 * (`agent: false`), so a pooled socket opened by other code can never be
 * reused for a webhook.
 */
export const crmNodeWebhookTransport: CrmWebhookTransport = async (request, policy) => {
  const url = assertCrmWebhookUrl(request.url, policy);
  const { http, https, dns } = await loadNodeModules();
  const lookup = createGuardedLookup(dns.lookup as unknown as DnsLookup, policy);
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    let settled = false;
    const finish = (error: unknown, status?: number, retryAfter?: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ status: status ?? 0, retryAfter: retryAfter ?? null });
    };
    const req = client.request(
      url,
      {
        method: "POST",
        headers: {
          ...request.headers,
          "content-length": String(new TextEncoder().encode(request.body).byteLength),
        },
        lookup: lookup as never,
        agent: false,
      },
      (res) => {
        const retryAfter = res.headers["retry-after"];
        finish(null, res.statusCode ?? 0, typeof retryAfter === "string" ? retryAfter : null);
        // The body is never read: discard it and close the connection.
        res.destroy();
      },
    );
    const timer = setTimeout(() => {
      const error = new CrmWebhookTimeoutError(request.timeoutMs);
      finish(error);
      req.destroy(error);
    }, request.timeoutMs);
    req.on("socket", (socket) => guardConnectedSocket(socket, policy));
    req.on("error", (error) => finish(error));
    req.end(request.body);
  });
};

/**
 * A transport built on `fetch`, for runtimes without `node:http`
 * (Cloudflare Workers, Vercel Edge, …):
 *
 * ```ts
 * crm({ webhooks: { transport: crmFetchWebhookTransport() } })
 * ```
 *
 * It validates the URL (scheme, IP literals, internal host names) and never
 * follows redirects (`redirect: "manual"`; a `3xx` or an opaque redirect is
 * a failed attempt), but it **cannot** give the guarantees of the default
 * transport: `fetch` resolves DNS and opens the connection itself, so
 * neither the addresses a host name resolves to nor the address finally
 * connected to can be checked, and DNS rebinding is not prevented by this
 * library. Use it only where the platform does not route requests to
 * private networks (Cloudflare Workers do not), or behind an egress proxy
 * that enforces it. On Node, keep the default transport.
 */
export function crmFetchWebhookTransport(
  options: { fetch?: typeof globalThis.fetch } = {},
): CrmWebhookTransport {
  return async (request: CrmWebhookRequest, policy: CrmWebhookNetworkPolicy) => {
    assertCrmWebhookUrl(request.url, policy);
    const fetchImpl = options.fetch ?? globalThis.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await fetchImpl(request.url, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        redirect: "manual",
        signal: controller.signal,
      });
      await response.body?.cancel().catch(() => {});
      return { status: response.status, retryAfter: response.headers.get("retry-after") };
    } catch (error) {
      if (controller.signal.aborted) throw new CrmWebhookTimeoutError(request.timeoutMs);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}
