import type { CrmWebhookNetworkPolicy } from "./types";

/**
 * Server-side request forgery (SSRF) protection for webhook destinations
 * (docs/architecture/webhooks.md › Security). Webhook URLs are untrusted
 * input: without these checks anyone allowed to create a webhook could make
 * the server send requests into its own network (cloud metadata endpoints,
 * databases, admin panels).
 *
 * Checked when a webhook is created or updated, again before every request,
 * and — by the default Node transport — against every address the host name
 * resolves to, at connection time (so a DNS answer that changes between the
 * check and the request, "DNS rebinding", is caught as well).
 */

/** Maximum length of a webhook URL. */
export const CRM_WEBHOOK_URL_MAX_LENGTH = 2048;

/** Why a URL or address was refused. Safe to show to the webhook's owner. */
export class CrmWebhookUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrmWebhookUrlError";
  }
}

/**
 * IPv4 address as four octets, or `null` unless `value` is a canonical
 * dotted-quad: four decimal octets 0–255 without leading zeros. Other
 * notations (`0x7f.1`, `2130706433`, `010.0.0.1`) are not accepted here:
 * URL host names are already normalized by the WHATWG URL parser, resolver
 * answers are canonical, and an ambiguous form (is `010` octal?) must not be
 * classified at all — callers treat `null` as blocked.
 */
export function parseIPv4(value: string): [number, number, number, number] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) =>
    /^(?:0|[1-9]\d{0,2})$/.test(part) ? Number(part) : Number.NaN,
  );
  if (octets.some((octet) => !(octet >= 0 && octet <= 255))) return null;
  return octets as [number, number, number, number];
}

/**
 * Splits an optional IPv6 zone identifier (`fe80::1%eth0`) off an address.
 * `zone` is `null` without one, and `""` for a malformed empty zone.
 */
function splitZone(value: string): { address: string; zone: string | null } {
  const index = value.indexOf("%");
  if (index === -1) return { address: value, zone: null };
  return { address: value.slice(0, index), zone: value.slice(index + 1) };
}

/**
 * IPv6 address as eight 16-bit groups, or `null`. Accepts brackets, `::`,
 * an embedded IPv4 tail and a zone identifier (which is discarded here; see
 * `isBlockedIpAddress`).
 *
 * Validation and normalization are delegated to the WHATWG URL host parser
 * (`new URL("http://[…]")`), which every supported runtime ships and which
 * is the same parser that produced the host of a webhook URL. Its canonical
 * serialization (lower-case hex, `::` compression, never a dotted tail) is
 * then expanded into groups, so every spelling of an address — leading
 * zeros, upper case, `::ffff:127.0.0.1` vs `::ffff:7f00:1` — reaches the
 * classifier as the same eight numbers.
 */
export function parseIPv6(value: string): number[] | null {
  let input = value;
  if (input.startsWith("[") && input.endsWith("]")) input = input.slice(1, -1);
  input = splitZone(input).address;
  if (!input.includes(":") || /[^0-9a-f:.]/i.test(input)) return null;
  let canonical: string;
  try {
    canonical = new URL(`http://[${input}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const halves = canonical.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) =>
    part === "" ? [] : part.split(":").map((group) => Number.parseInt(group, 16));
  const head = parse(halves[0] ?? "");
  const tail = halves.length === 2 ? parse(halves[1] ?? "") : [];
  const groups =
    halves.length === 2
      ? [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail]
      : head;
  if (groups.length !== 8 || groups.some((group) => !(group >= 0 && group <= 0xffff))) {
    return null;
  }
  return groups;
}

type V4Range = readonly [number, number, number, number, number];

/**
 * IPv4 ranges that are not public unicast destinations (IANA IPv4
 * Special-Purpose Address Registry, RFC 6890, plus multicast and class E).
 */
const BLOCKED_V4: readonly V4Range[] = [
  [0, 0, 0, 0, 8], // "this network" (0.0.0.0 reaches the local host on Linux)
  [10, 0, 0, 0, 8], // private
  [100, 64, 0, 0, 10], // carrier-grade NAT
  [127, 0, 0, 0, 8], // loopback
  [169, 254, 0, 0, 16], // link-local (cloud metadata: 169.254.169.254)
  [172, 16, 0, 0, 12], // private
  [192, 0, 0, 0, 24], // IETF protocol assignments
  [192, 0, 2, 0, 24], // documentation
  [192, 88, 99, 0, 24], // 6to4 relay anycast
  [192, 168, 0, 0, 16], // private
  [198, 18, 0, 0, 15], // benchmarking
  [198, 51, 100, 0, 24], // documentation
  [203, 0, 113, 0, 24], // documentation
  [224, 0, 0, 0, 4], // multicast
  [240, 0, 0, 0, 4], // reserved, broadcast
];

function v4ToInt(octets: readonly number[]): number {
  return (
    (((octets[0] ?? 0) << 24) |
      ((octets[1] ?? 0) << 16) |
      ((octets[2] ?? 0) << 8) |
      (octets[3] ?? 0)) >>>
    0
  );
}

function isBlockedV4(octets: readonly number[]): boolean {
  const address = v4ToInt(octets);
  return BLOCKED_V4.some(([a, b, c, d, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (address & mask) >>> 0 === (v4ToInt([a, b, c, d]) & mask) >>> 0;
  });
}

function embeddedV4(groups: readonly number[]): number[] {
  const high = groups[6] ?? 0;
  const low = groups[7] ?? 0;
  return [high >> 8, high & 0xff, low >> 8, low & 0xff];
}

/**
 * IPv6 is classified by **allowlist**: only global unicast `2000::/3` can be
 * public, so everything outside it is refused — `::`, `::1`, IPv4-compatible
 * `::a.b.c.d`, IPv4-translated `::ffff:0:a.b.c.d` (RFC 2765/6145 SIIT),
 * NAT64 `64:ff9b::/96` and `64:ff9b:1::/48`, discard `100::/64`, SRv6
 * `5f00::/16`, ULA `fc00::/7`, link-local `fe80::/10`, site-local, multicast
 * and all unallocated space — without a rule per range that a new notation
 * could slip past. The one exception is IPv4-mapped `::ffff:a.b.c.d`, which
 * operating systems route as the IPv4 address itself: it is judged as that
 * IPv4 address. Inside `2000::/3`, ranges that are not ordinary public
 * destinations, or that tunnel to an arbitrary IPv4 address, are refused.
 */
function isBlockedV6(groups: readonly number[]): boolean {
  const [g0 = 0, g1 = 0] = groups;
  const zeroUpTo = (n: number) => groups.slice(0, n).every((group) => group === 0);
  // IPv4-mapped ::ffff:0:0/96 — the socket connects to the IPv4 address.
  if (zeroUpTo(5) && groups[5] === 0xffff) return isBlockedV4(embeddedV4(groups));
  // Outside global unicast 2000::/3: never a public destination.
  if ((g0 & 0xe000) !== 0x2000) return true;
  if (g0 === 0x2001 && g1 < 0x200) return true; // 2001::/23 IETF protocol assignments (Teredo 2001::/32, ORCHID…)
  if (g0 === 0x2001 && g1 === 0xdb8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x2002) return true; // 6to4 2002::/16: embeds an arbitrary IPv4 address
  if (g0 === 0x3fff && g1 < 0x1000) return true; // 3fff::/20 documentation (RFC 9637)
  return false;
}

/**
 * Whether an IP address (v4 or v6, optionally bracketed) is a non-public
 * destination: loopback, unspecified, private, link-local, carrier-grade
 * NAT, multicast, documentation, reserved, anything outside IPv6 global
 * unicast, and IPv6 forms that embed or translate to an IPv4 address.
 *
 * Fails closed: anything that is not an unambiguous IP address is blocked,
 * and so is any address with an IPv6 zone identifier (`fe80::1%eth0`) — a
 * zone only has meaning for a scoped, non-global address.
 */
export function isBlockedIpAddress(address: string): boolean {
  if (typeof address !== "string") return true;
  const v4 = parseIPv4(address);
  if (v4) return isBlockedV4(v4);
  if (splitZone(address).zone !== null) return true;
  const v6 = parseIPv6(address);
  if (v6) return isBlockedV6(v6);
  return true;
}

/** Whether `hostname` is an IP address literal (v4, or v6 with or without brackets). */
export function isIpLiteral(hostname: string): boolean {
  return parseIPv4(hostname) !== null || parseIPv6(hostname) !== null;
}

/** Host names that resolve to internal destinations by convention. */
const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home.arpa"];

/**
 * Validates a webhook URL against the network policy and returns it parsed.
 * Throws `CrmWebhookUrlError` with a reason that can be shown to the user.
 *
 * - `https:` only (`http:` with `allowHttp`); no credentials, no fragment;
 *   at most `CRM_WEBHOOK_URL_MAX_LENGTH` characters.
 * - Unless `allowPrivateNetworks`: no non-public IP literal (in any of the
 *   notations URL parsing normalizes, e.g. `http://2130706433`), no
 *   `localhost`, no single-label host and no internal-only suffix.
 *
 * Host names are only resolved by the transport, at connection time.
 */
export function assertCrmWebhookUrl(raw: string, policy: CrmWebhookNetworkPolicy): URL {
  if (raw.length > CRM_WEBHOOK_URL_MAX_LENGTH) {
    throw new CrmWebhookUrlError(`URL is longer than ${CRM_WEBHOOK_URL_MAX_LENGTH} characters`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CrmWebhookUrlError("URL is not valid");
  }
  if (url.protocol !== "https:" && !(policy.allowHttp && url.protocol === "http:")) {
    throw new CrmWebhookUrlError(
      policy.allowHttp ? "URL must use http or https" : "URL must use https",
    );
  }
  if (url.username || url.password) {
    throw new CrmWebhookUrlError("URL must not contain credentials");
  }
  if (url.hash) throw new CrmWebhookUrlError("URL must not contain a fragment");
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) throw new CrmWebhookUrlError("URL has no host");
  if (policy.allowPrivateNetworks) return url;
  if (isIpLiteral(hostname)) {
    if (isBlockedIpAddress(hostname)) {
      throw new CrmWebhookUrlError("URL points to a private or reserved IP address");
    }
    return url;
  }
  if (
    hostname === "localhost" ||
    !hostname.includes(".") ||
    INTERNAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new CrmWebhookUrlError("URL points to an internal host name");
  }
  return url;
}

/**
 * The check the default transport applies to each resolved address of a
 * host. Throws `CrmWebhookUrlError` for a non-public one (unless allowed).
 */
export function assertCrmWebhookAddress(address: string, policy: CrmWebhookNetworkPolicy): void {
  if (!policy.allowPrivateNetworks && isBlockedIpAddress(address)) {
    throw new CrmWebhookUrlError("host resolves to a private or reserved IP address");
  }
}
