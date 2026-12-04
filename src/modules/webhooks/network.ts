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

/** IPv4 address as four octets, or `null` if `value` is not a dotted-quad. */
export function parseIPv4(value: string): [number, number, number, number] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((octet) => !(octet >= 0 && octet <= 255))) return null;
  return octets as [number, number, number, number];
}

/** IPv6 address as eight 16-bit groups, or `null`. Accepts `::` and an embedded IPv4 tail. */
export function parseIPv6(value: string): number[] | null {
  let input = value;
  if (input.startsWith("[") && input.endsWith("]")) input = input.slice(1, -1);
  const zone = input.indexOf("%");
  if (zone !== -1) input = input.slice(0, zone);
  if (!input.includes(":")) return null;
  let tail: number[] = [];
  const lastColon = input.lastIndexOf(":");
  const last = input.slice(lastColon + 1);
  if (last.includes(".")) {
    const v4 = parseIPv4(last);
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    // Two placeholder groups keep the count right; they are replaced below.
    input = `${input.slice(0, lastColon + 1)}0:0`;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) =>
    part === ""
      ? []
      : part.split(":").map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : -1));
  const head = parse(halves[0] ?? "");
  const rest = halves.length === 2 ? parse(halves[1] ?? "") : [];
  if ([...head, ...rest].some((group) => group < 0)) return null;
  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null;
    groups = [...head, ...new Array<number>(missing).fill(0), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  if (tail.length === 2) groups.splice(6, 2, tail[0] as number, tail[1] as number);
  return groups;
}

type V4Range = readonly [number, number, number, number, number];

/** IPv4 ranges that are not public unicast destinations (RFC 6890 and friends). */
const BLOCKED_V4: readonly V4Range[] = [
  [0, 0, 0, 0, 8], // "this network"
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

function isBlockedV6(groups: readonly number[]): boolean {
  const [g0 = 0, g1 = 0] = groups;
  const zeroUpTo = (n: number) => groups.slice(0, n).every((group) => group === 0);
  if (zeroUpTo(8)) return true; // ::
  if (zeroUpTo(7) && groups[7] === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d): judge the IPv4 address.
  if (zeroUpTo(5) && groups[5] === 0xffff) return isBlockedV4(embeddedV4(groups));
  if (zeroUpTo(6)) return isBlockedV4(embeddedV4(groups));
  // NAT64 well-known prefix 64:ff9b::/96 and local-use 64:ff9b:1::/48.
  if (g0 === 0x64 && g1 === 0xff9b) return true;
  if (g0 === 0x100 && groups.slice(1, 4).every((group) => group === 0)) return true; // discard 100::/64
  if (g0 === 0x2001 && g1 === 0xdb8) return true; // documentation
  if (g0 === 0x2001 && g1 < 0x200) return true; // 2001::/23 IETF protocol assignments (Teredo, ORCHID…)
  if (g0 === 0x2002) return true; // 6to4: embeds an arbitrary IPv4 address
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((g0 & 0xffc0) === 0xfec0) return true; // site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/**
 * Whether an IP address (v4 or v6, optionally bracketed) is a non-public
 * destination: loopback, private, link-local, carrier-grade NAT, multicast,
 * documentation, reserved, and IPv6 forms that embed such an IPv4 address.
 * Anything unparseable counts as blocked.
 */
export function isBlockedIpAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4) return isBlockedV4(v4);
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
